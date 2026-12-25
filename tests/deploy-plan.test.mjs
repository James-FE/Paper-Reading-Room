import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { plan } from '../scripts/deploy/plan.mjs'
import { dispatch } from '../scripts/deploy/dispatch.mjs'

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

test('A01–A05 compare committed trees including deletes and both sides of renames', async t => {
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
  await t.test('G02–G03 dispatch locks the actual Git tree and routes only L1 through simulated preflight', async dispatchTest => {
    const env = { GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:'James-FE/Paper-Reading-Room',
      GITHUB_REF:'refs/heads/main',GITHUB_ACTOR:'James-FE',GITHUB_TRIGGERING_ACTOR:'James-FE',
      GITHUB_SHA:style,GITHUB_RUN_ATTEMPT:'1',DEPLOY_MODE:'check',
      DEPLOY_BASELINE:JSON.stringify({stable:base,version:'11111111-1111-4111-8111-111111111111'}) }
    const reads = []
    const get = path => { reads.push(path); return {object:{sha:style}} }
    const run = (stage,patch={},read=get) => dispatch(stage,{...env,...patch},read,cwd)
    assert.equal((await run('plan',{GITHUB_SHA:docs})).status,'BLOCKED')
    assert.equal((await run('plan',{DEPLOY_BASELINE:JSON.stringify({stable:style,version:'11111111-1111-4111-8111-111111111111'})})).status,'SKIPPED')
    const prepared = await run('plan')
    assert.equal(prepared.status,'CHECK')
    assert.match(prepared.pin,/^[a-f0-9]{64}$/)
    const gate = {DEPLOY_PIN:prepared.pin,CI_GATE:'PASS',CI_SHA:style}
    await dispatchTest.test('M1.6-B offline production planning cannot reuse simulation or read without credentials',async()=>{
      let calls = 0
      const offline = ()=>{calls++;throw Error('unexpected request')}
      const prod = (stage,patch={})=>dispatch(stage,{...env,GITHUB_ACTIONS:'true',DEPLOY_TARGET:'production',...patch},get,cwd,offline)
      const planned = await prod('plan')
      assert.equal(planned.status,'CHECK')
      assert.notEqual(planned.pin,prepared.pin)
      assert.equal((await prod('run',gate)).status,'BLOCKED')
      for (const patch of [{},{CF_CHECK_CONFIG:'{'},{DEPLOY_MODE:'publish'}])
        assert.equal((await prod('run',{...gate,DEPLOY_PIN:planned.pin,...patch})).status,'BLOCKED')
      assert.equal(calls,0)
    })
    assert.equal((await run('run',{...gate,CI_SHA:docs})).status,'BLOCKED')
    assert.equal((await run('run',{...gate,CI_SHA:undefined})).status,'BLOCKED')
    assert.equal((await run('run',{...gate,CI_GATE:'BLOCKED'})).status,'BLOCKED')
    assert.equal((await run('run',{...gate,DEPLOY_PIN:'bad'})).status,'BLOCKED')
    assert.deepEqual(reads,[])
    assert.equal((await run('run',gate)).status,'CHECKED')
    assert.deepEqual(reads,['/git/ref/heads/main','/git/ref/heads/main'])
    env.DEPLOY_MODE = 'publish'
    assert.equal((await run('run',gate)).status,'BLOCKED')
    gate.DEPLOY_PIN = (await run('plan')).pin
    let n = 0
    const drift = await run('run',gate,()=>({object:{sha:++n === 1 ? style : docs}}))
    assert.equal(drift.status,'BLOCKED')
    assert.equal(n,2)
    const published = await run('run',gate)
    assert.equal(published.status,'VERIFIED')
    assert.equal(published.data,'MATCH')
    assert.equal(published.access,'PROTECTED')
    await dispatchTest.test('G02 a failed required job in an unfinished run cannot be replaced by a successful fallback', async () => {
      const jobs = ['Node 24 / ubuntu-latest','Node 24 / windows-latest','Chromium / browser E2E']
        .map(name=>({name,head_sha:style,run_id:456,status:'completed',conclusion:'success'}))
      jobs[0].conclusion = 'failure'
      const source = {id:456,run_attempt:1,path:'.github/workflows/ci.yml',event:'push',head_branch:'main',
        head_sha:style,head_repository:{full_name:env.GITHUB_REPOSITORY},repository:{full_name:env.GITHUB_REPOSITORY},
        status:'in_progress',conclusion:null}
      const lookup = path => path.includes('/jobs') ? {jobs,total_count:3} : {workflow_runs:[source]}
      let decision = await run('ci',{},lookup)
      if (decision.status === 'RUN_CI') {
        const fallback = jobs.map(job=>({...job,name:'Fallback / '+job.name,run_id:123,conclusion:'success'}))
        decision = await run('ci',{GITHUB_RUN_ID:'123',CI_FALLBACK:'success'},()=>({jobs:fallback,total_count:3}))
      }
      const outcome = decision.status === 'PASS' ? await run('run',gate) : decision
      assert.equal(outcome.status,'BLOCKED')
    })
  })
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
