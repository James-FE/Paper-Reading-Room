import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { blocked, classify, skip, sourceRisk } from './classify.mjs'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')

export function buildEnv() {
  return Object.fromEntries(['PATH','SystemRoot','TEMP','TMP','TMPDIR']
    .filter(key=>process.env[key] !== undefined).map(key=>[key,process.env[key]]))
}

const trusted = ['scripts/build-local.mjs','scripts/compile.mjs','scripts/catalog/load.mjs','app/bucket.js','cloudflare/entry.mjs']

function build(git, sha) {
  const cwd = mkdtempSync(join(tmpdir(), 'room-build-'))
  try {
    // Materialize regular build inputs only. Never run a checkout's hooks or changed compiler.
    const files = git('ls-tree','-rz',sha,'--','app','catalog','worker','drizzle',
      '.openai/hosting.json',...trusted).toString().split('\0').filter(Boolean)
    for (const file of files) {
      const match = /^100644 blob ([a-f0-9]{40})\t([\w.-]+(?:\/[\w.-]+)*)$/.exec(file)
      if (!match || match[2].split('/').some(p => p === '.' || p === '..')) throw Error()
      const [,oid,path] = match
      const data = git('cat-file','blob',oid)
      if (trusted.includes(path) && (!data.length || !data.equals(readFileSync(new URL('../../'+path,import.meta.url))))) throw Error()
      const dest = join(cwd,path)
      mkdirSync(dirname(dest), { recursive:true })
      writeFileSync(dest,data,{flag:'wx'})
    }
    const read = path => readFileSync(join(cwd,path))
    const entry = read('cloudflare/entry.mjs')
    execFileSync(process.execPath,['scripts/build-local.mjs'],{ cwd, env:buildEnv(), stdio:'pipe' })
    const worker = read('dist/server/index.js').toString()
    const assets = readdirSync(join(cwd,'dist/assets'),{recursive:true,withFileTypes:true})
      .filter(f => f.isFile()).map(f => {
        const path = join(f.parentPath,f.name)
        return [path.slice(join(cwd,'dist/assets').length+1).replaceAll('\\','/'), digest(readFileSync(path))]
      }).sort()
    return { worker, assets, entryHash:digest(entry) }
  } finally {
    rmSync(cwd,{recursive:true,force:true})
  }
}

export const versionId = value => typeof value === 'string' &&
  /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)

// Only the protected registration may supply a reviewed operations range.
function equivalent(git, stable, registration, diff) {
  const { version,review } = registration
  if (!versionId(version) || review.version !== version || review.from !== stable || review.approved !== true
    || !/^[a-f0-9]{40}$/.test(review.to) || git('cat-file','-t',review.to).toString().trim() !== 'commit') throw Error()
  git('merge-base','--is-ancestor',stable,review.to)
  const paths = diff(stable,review.to)
  if (paths.some(p => !/^(scripts\/deploy\/.+\.mjs|tests\/deploy-[^/]+\.mjs|\.github\/workflows\/(ci|deploy-production)\.yml|docs\/.+\.md|README\.md)$/.test(p))) throw Error()
  const a = build(git,stable), b = build(git,review.to)
  if (classify([],a,b).level !== 'L0' || a.entryHash !== b.entryHash) throw Error()
  return review.to
}

export function plan(stable, target, cwd = process.cwd(), registration = {}) {
  const git = (...args) => execFileSync('git',['--no-replace-objects','--no-lazy-fetch',...args],
    { cwd, env:buildEnv(), stdio:'pipe', maxBuffer:32*1024*1024 })
  try {
    for (const sha of [stable,target]) {
      if (!/^[0-9a-f]{40}$/.test(sha) || git('cat-file','-t',sha).toString().trim() !== 'commit')
        return blocked('Expected full commit IDs')
    }
    if (stable === target) return { stable,target,...skip('Same stable commit') }
    const diff = (from,to) => git('diff','--no-ext-diff','--no-renames','--name-only','-z',from,to,'--')
      .toString().split('\0').filter(Boolean)
    const comparisonBase = registration.review === undefined ? stable : equivalent(git,stable,registration,diff)
    git('merge-base','--is-ancestor',comparisonBase,target)
    const ids = { stable,target,comparisonBase }
    if (comparisonBase === target) return { ...ids,...skip('Reviewed equivalent commit') }
    const paths = diff(comparisonBase,target)
    const risk = sourceRisk(paths)
    if (risk) return { stable,target,...risk }
    const before = build(git,comparisonBase)
    const after = build(git,target)
    return { ...ids,...classify(paths,before,after),workerHash:digest(after.worker),
      entryHash:after.entryHash,assets:after.assets }
  } catch {
    return blocked('Commit history unavailable or clean build could not be reproduced')
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { assets, ...summary } = plan(process.argv[2],process.argv[3])
  console.log(JSON.stringify({ ...summary, staticFiles:assets?.length }))
  if (summary.status === 'BLOCKED') process.exitCode = 1
}
