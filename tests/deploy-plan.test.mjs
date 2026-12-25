import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { plan } from '../scripts/deploy/plan.mjs'

const stable = 'cb41eefb18625b76208549f7016e3cbb2a82122d'
const target = '2d578bde65a97e6bf2fb6a9b67324c6a466ddfa1'

test('A05 missing history, short or symbolic revisions never skip', () => {
  const absent = 'f'.repeat(40)
  for (const args of [[absent, absent], [absent, target], [stable, 'HEAD'], [stable.slice(0,7), target], [null,target]]) {
    const result = plan(...args)
    assert.equal(result.status, 'BLOCKED')
    assert.equal(result.level, 'UNKNOWN')
    assert.ok(result.reason)
  }
})

test('A01–A05 compare committed trees including deletes and both sides of renames', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'plan-fixture-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'core.autocrlf', 'false')
  function commit() {
    git('add', '-A')
    git('-c','user.name=Fixture','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','commit','-qm','fixture')
    return git('rev-parse','HEAD')
  }
  for (const path of ['app','catalog','worker','drizzle','.openai/hosting.json','cloudflare/entry.mjs',
    'scripts/build-local.mjs','scripts/compile.mjs','scripts/catalog/load.mjs'])
    cpSync(path, join(cwd,path), { recursive: true })
  const base = commit()
  writeFileSync(join(cwd,'README.md'), 'fixture docs')
  const docs = commit()
  assert.equal(plan(base, base, cwd).status, 'SKIPPED')
  assert.equal(plan(base, docs, cwd).status, 'SKIPPED')
  appendFileSync(join(cwd,'app/sync.css'), '\nbody{color:blue}')
  const style = commit()
  writeFileSync(join(cwd,'app/sync.css'), 'dirty')
  const result = plan(base, style, cwd)
  assert.equal(result.level, 'L1', result.reason)
  assert.equal(result.status, 'CHECK')
  writeFileSync(join(cwd,'cloudflare/entry.mjs'), '')
  const emptyEntry = commit()
  appendFileSync(join(cwd,'README.md'), ' update')
  assert.equal(plan(emptyEntry, commit(), cwd).status, 'BLOCKED')
  cpSync('cloudflare/entry.mjs', join(cwd,'cloudflare/entry.mjs'))
  rmSync(join(cwd,'README.md'))
  renameSync(join(cwd,'catalog/manifest.json'), join(cwd,'README.md'))
  const moved = commit()
  assert.equal(plan(base, moved, cwd).level, 'L2')
  rmSync(join(cwd,'app/sync.js'))
  assert.equal(plan(base, commit(), cwd).level, 'L3')
  rmSync(join(cwd,'app/backup.css'))
  const broken = commit()
  writeFileSync(join(cwd,'README.md'), 'docs')
  assert.equal(plan(broken, commit(), cwd).status, 'BLOCKED')

  const branch = (...parents) => git('-c','user.name=Fixture','-c','user.email=test@example.invalid',
    'commit-tree',docs+'^{tree}',...parents,'-m','side')
  const side = branch('-p',base), unrelated = branch()
  const outcomes = [base,side,unrelated].map(other => plan(style,other,cwd).status)
  assert.deepEqual(outcomes, ['BLOCKED','BLOCKED','BLOCKED'], 'P01 reverse, divergent and unrelated')

  const version = '11111111-1111-4111-8111-111111111111'
  const review = { version, from:base, to:docs, approved:true }
  const registered = plan(base,docs,cwd,{ version,review })
  assert.equal(registered.stable,base)
  assert.equal(registered.comparisonBase,docs)
  assert.equal(registered.status,'SKIPPED')
  for (const patch of [{version:'wrong'},{from:docs},{approved:false},{to:style},{to:side.slice(0,7)}])
    assert.equal(plan(base,docs,cwd,{version,review:{...review,...patch}}).status,'BLOCKED')
  writeFileSync(join(cwd,'.git','shallow'),style+'\n')
  assert.equal(plan(base,style,cwd).status,'BLOCKED')
})
