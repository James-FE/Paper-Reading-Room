// Optional for a human-maintained clone. No background process or stored credentials.
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const git = (...args) => execFileSync('git',args,{encoding:'utf8'}).trim()
const show = (...args) => execFileSync('git',args,{stdio:'inherit'})
const assert = (ok,msg) => { if (!ok) throw Error(msg) }
export function allowedRemote(url) {
  return /^(?:https:\/\/github\.com\/|git@github\.com:)James-FE\/Paper-Reading-Room(?:\.git)?$/.test(url)
}
function sync() {
  const message = process.argv.slice(2).join(' ').trim()
  const dry = message === '--dry-run'
  assert(message,'Provide a commit message, or --dry-run')
  assert(git('branch','--show-current')==='main','Use the main branch of the public clone')
  const remote = git('remote','get-url','--push','--all','origin')
  assert(allowedRemote(remote) && allowedRemote(git('remote','get-url','origin')),'Check origin and its push URL')
  const base = git('rev-parse','HEAD')
  const tree = git('write-tree')
  assert(tree !== git('rev-parse','HEAD^{tree}'),'Stage the intended changes first')
  const unchanged = () => {
    assert(!git('diff','--name-only') && !git('ls-files','--others','--exclude-standard'),'Review unstaged or untracked files first')
    assert(git('write-tree')===tree && git('rev-parse','HEAD')===base,'Source changed during checks')
  }
  unchanged()
  show('diff','--cached','--stat')
  const npm = (...args) => execFileSync(process.execPath,[process.env.npm_execpath,...args],{stdio:'inherit'})
  npm('run','check:public')
  npm('run','check')
  unchanged()
  if (dry) return console.log('Dry run passed. Nothing committed or pushed.')
  const head = () => git('ls-remote','--exit-code',remote,'refs/heads/main').split(/\s/)[0]
  assert(head()===base,'Local and remote main differ. Reconcile before syncing.')
  unchanged()
  show('commit','-m',message)
  const sha = git('rev-parse','HEAD')
  assert(git('rev-parse',sha+'^{tree}')===tree && git('show','-s','--format=%P',sha)===base,'Commit differs from checked source. Not pushed.')
  show('push',remote,sha+':refs/heads/main')
  assert(head()===sha,'Inspect remote main before retrying.')
  console.log('Check CI at https://github.com/James-FE/Paper-Reading-Room/commit/'+sha+'/checks')
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) sync()
