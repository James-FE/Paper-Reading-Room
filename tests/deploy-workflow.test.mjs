import test from 'node:test'
import assert from 'node:assert/strict'
import { authorize, quality, summary } from '../scripts/deploy/workflow.mjs'
import { dispatch, actionResult } from '../scripts/deploy/dispatch.mjs'
import { existsSync, readFileSync } from 'node:fs'

const repo = 'James-FE/Paper-Reading-Room'
const target = 'a'.repeat(40), other = 'b'.repeat(40)
const env = { GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:repo,GITHUB_REF:'refs/heads/main',
  GITHUB_ACTOR:'James-FE',GITHUB_TRIGGERING_ACTOR:'James-FE',GITHUB_RUN_ATTEMPT:'1',
  GITHUB_SHA:target,GITHUB_RUN_ID:'123',DEPLOY_MODE:'check' }

test('G01 only an original owner dispatch from main with a fixed SHA and known mode is eligible', () => {
  assert.equal(authorize(env),true)
  assert.equal(authorize({...env,DEPLOY_MODE:'publish'}),true)
  for (const patch of [
    ...['push','pull_request','schedule','workflow_run','workflow_call','release'].map(GITHUB_EVENT_NAME=>({GITHUB_EVENT_NAME})),
    {GITHUB_REPOSITORY:'fork/repo'},{GITHUB_REF:'refs/tags/main'},{GITHUB_REF:'refs/heads/dev'},
    {GITHUB_ACTOR:'stranger'},{GITHUB_TRIGGERING_ACTOR:'stranger'},{GITHUB_RUN_ATTEMPT:'2'},
    {GITHUB_SHA:'main'},{GITHUB_SHA:target.slice(0,7)},{DEPLOY_MODE:'force'},{DEPLOY_MODE:undefined}
  ]) assert.equal(authorize({...env,...patch}),false)
})

function ci() {
  const run = {id:456,run_attempt:1,path:'.github/workflows/ci.yml',event:'push',head_branch:'main',
    head_sha:target,head_repository:{full_name:repo},repository:{full_name:repo},status:'completed',conclusion:'success'}
  const jobs = ['Node 24 / ubuntu-latest','Node 24 / windows-latest','Chromium / browser E2E']
    .map(name=>({name,head_sha:target,run_id:456,status:'completed',conclusion:'success'}))
  const get = async path => path.includes('/jobs') ? {jobs,total_count:jobs.length} : {workflow_runs:[run]}
  return {run,jobs,get}
}

test('G02 bind cached CI to this repository, workflow, event, branch, SHA, attempt and all jobs', async () => {
  const {get} = ci(), calls = []
  assert.equal(await quality(env,path=>{calls.push(path);return get(path)}),'PASS')
  assert.ok(calls[0].includes('/workflows/ci.yml/runs?') && calls[0].includes('head_sha='+target))
  assert.match(calls[1],/runs\/456\/attempts\/1\/jobs/)
  for (const patch of [{path:'other.yml'},{head_branch:'pr'},{event:'pull_request'},{head_sha:other},
    {head_repository:{full_name:'fork/repo'}},{repository:{full_name:'fork/repo'}},
    {conclusion:'failure'},{conclusion:'cancelled'},{conclusion:'skipped'}]) {
    const f = ci()
    Object.assign(f.run,patch)
    assert.equal(await quality(env,f.get),'BLOCKED')
  }
  for (const index of [0,1,2]) for (const patch of [{head_sha:other},{run_id:123},
    {conclusion:'skipped'},{conclusion:'cancelled'},{conclusion:'failure'},{status:'in_progress'}]) {
    const f = ci()
    Object.assign(f.jobs[index],patch)
    assert.equal(await quality(env,f.get),'BLOCKED')
  }
  assert.equal(await quality(env,()=>{throw Error('private-marker')}),'BLOCKED')
})

test('G02 queued or running CI stops dispatch even when a required job already failed', async () => {
  for (const status of ['queued','in_progress','waiting','pending','requested']) {
    for (const conclusion of ['failure','skipped','cancelled',null]) {
      const f = ci()
      Object.assign(f.run,{status,conclusion:null})
      Object.assign(f.jobs[0],{status:conclusion ? 'completed' : 'queued',conclusion})
      let queries = 0
      const result = await dispatch('ci',env,path=>{queries++;return f.get(path)})
      assert.equal(result.status,'BLOCKED',status+' / '+conclusion)
      assert.equal(queries,1)
      const action = actionResult(target,result)
      assert.equal(action.code,1)
      assert.equal(action.output,'status=BLOCKED\n')
      assert.match(action.report,/等待原 CI 完成/)
    }
  }
})

test('G02 missing results use ci.yml, fallback requires this run and all three successful jobs', async () => {
  assert.equal(await quality(env,()=>({workflow_runs:[]})),'RUN_CI')
  const f = ci()
  f.jobs.pop()
  assert.equal(await quality(env,f.get),'RUN_CI')
  assert.equal(await quality(env,f.get,'success'),'BLOCKED')
  const called = ci()
  for (const job of called.jobs) { job.run_id = 123; job.name = 'Fallback / '+job.name }
  for (const state of ['skipped','cancelled','failure'])
    assert.equal(await quality(env,called.get,state),'BLOCKED')
  assert.equal(await quality(env,called.get,'success'),'PASS')
  called.jobs[2].conclusion = 'skipped'
  assert.equal(await quality(env,called.get,'success'),'BLOCKED')
})

test('G02 fallback accepts only the named caller and its exact direct jobs', async () => {
  assert.match(workflow,/^  fallback:\n    name: Fallback\n/m)
  for (const prefix of ['Other / ','Outer / Fallback / ','Fallback / Nested / ','fallback / ','']) {
    const f = ci()
    for (const job of f.jobs) { job.run_id = 123; job.name = 'Fallback / '+job.name }
    f.jobs[1].name = prefix+'Node 24 / windows-latest'
    assert.equal(await quality(env,f.get,'success'),'BLOCKED',prefix)
  }
})

test('G01–G03 dispatch refuses unauthorized reads and only propagates a verified gate', async () => {
  let reads = 0
  const get = path => { reads++; return ci().get(path) }
  for (const stage of ['plan','ci','run']) {
    const result = await dispatch(stage,{...env,GITHUB_RUN_ATTEMPT:'2'},get)
    assert.equal(result.status,'BLOCKED')
  }
  assert.equal(reads,0)
  assert.equal((await dispatch('ci',env,get)).status,'PASS')
  assert.equal((await dispatch('ci',env,()=>({workflow_runs:[]}))).status,'RUN_CI')
  assert.equal((await dispatch('ci',{...env,CI_FALLBACK:'skipped'},get)).status,'BLOCKED')
  assert.equal((await dispatch('run',{...env,CI_GATE:'PASS',DEPLOY_BASELINE:'private-marker'},get)).status,'BLOCKED')
  assert.equal(reads,2)
})

test('M1.6-A production is check-only even before CI lookup and has no simulation fallback',async () => {
  let calls = 0
  for (const mode of ['publish','force']) {
    const result = await dispatch('ci',{...env,DEPLOY_TARGET:'production',DEPLOY_MODE:mode},
      path=>{calls++;return ci().get(path)})
    assert.equal(result.status,'BLOCKED')
  }
  assert.equal(calls,0)
  const report = actionResult(target,{status:'CHECKED'},'production').report
  assert.match(report,/只读检查/)
  assert.doesNotMatch(report,/离线模拟|已部署/)
  assert.equal(actionResult(target,{status:'VERIFIED'},'production').code,1)
})

test('G04 allowlisted short summaries separate all outcomes and omit private evidence', () => {
  const marker = 'private-marker SELECT * FROM desk_history'
  const version = '11111111-1111-4111-8111-111111111111'
  for (const [status,label] of Object.entries({SKIPPED:'跳过',CHECKED:'检查通过',BLOCKED:'阻止',
    FAILED:'确认失败',VERIFIED:'已部署',REVIEW:'待核对'})) {
    const result = {status,rollbackVersion:version,currentVersion:marker,advice:marker,reason:marker,
      access:marker,body:marker,bookmark:marker,token:marker,data:marker,counts:{notes:123456}}
    const text = summary(target,result)
    assert.ok(text.includes(label) && text.includes('模拟') && text.includes(target))
    assert.ok(text.includes(version) && text.includes('未验证') && text.includes('下一步'))
    assert.doesNotMatch(text,/private-marker|SELECT|123456|desk_history/)
    assert.ok(text.length < 400)
  }
  assert.match(summary(target,{status:'REVIEW',data:'APPENDED'}),/新增.*暂停/s)
  assert.match(summary(target,{status:'VERIFIED',data:'MATCH',access:'PROTECTED'}),/100%.*绑定.*一致.*保护/s)
  assert.doesNotMatch(summary(marker,{status:marker}),/private-marker|已部署/)
  assert.doesNotMatch(summary(target,{status:'UPDATE_REQUESTED'}),/已部署/)
})

test('G04 abnormal summaries retain only valid ordered UTC times', () => {
  const started = Date.UTC(2026,0,1), ended = started+2500
  for (const status of ['BLOCKED','FAILED','REVIEW']) {
    const result = actionResult(target,{status,started,ended})
    assert.match(result.report,/2026-01-01T00:00:00\.000Z.*2026-01-01T00:00:02\.500Z/)
    assert.doesNotMatch(result.output,/2026|started|ended/)
  }
  for (const bad of ['private-marker',undefined,started-1,Infinity,Number.MAX_SAFE_INTEGER]) {
    const text = summary(target,{status:'REVIEW',started,ended:bad})
    assert.doesNotMatch(text,/private-marker|2026-01-01|Invalid Date/)
  }
})

test('G03–G04 only control decisions and a validated pin enter job outputs', () => {
  const pin = 'f'.repeat(64)
  const ready = actionResult(target,{status:'CHECK',pin,body:'private-marker'})
  assert.equal(ready.code,0)
  assert.equal(ready.output,'status=CHECK\npin='+pin+'\n')
  assert.equal(ready.report,'')
  assert.equal(actionResult(target,{status:'PASS'}).output,'status=PASS\nsha='+target+'\n')
  assert.equal(actionResult('bad',{status:'PASS'}).code,1)
  for (const status of ['FAILED','REVIEW'])
    assert.equal(actionResult(target,{status}).output,'status='+status+'\n')
  for (const status of ['BLOCKED','REVIEW','FAILED','SKIPPED','CHECKED','VERIFIED','UPDATE_REQUESTED','PASS','RUN_CI']) {
    const result = actionResult(target,{status,reason:'private-marker',pin:'bad\nextra=private-marker'})
    assert.equal(result.code,['BLOCKED','REVIEW','FAILED','UPDATE_REQUESTED'].includes(status) ? 1 : 0)
    assert.doesNotMatch(result.output+result.report,/private-marker|extra=/)
    if (!['PASS','RUN_CI'].includes(status)) assert.match(result.report,/模拟/)
  }
  assert.equal(actionResult(target,{status:'PASS\nextra=1'}).output,'status=BLOCKED\n')
})

const path = '.github/workflows/deploy-production.yml'
const workflow = existsSync(path) ? readFileSync(path,'utf8') : ''

test('M1.6-B production cannot be enabled by environment or credentials alone',async()=>{
  const production = {...env,GITHUB_ACTIONS:'true',DEPLOY_TARGET:'production'}
  let lookups = 0
  const get = path=>{lookups++;return ci().get(path)}
  for (const patch of [{},{CF_SITE_READ_TOKEN:'fake',CF_D1_READ_TOKEN:'other',CF_CHECK_CONFIG:'{}'}]) {
    const result = await dispatch('ci',{...production,...patch},get)
    assert.equal(result.status,'BLOCKED')
  }
  assert.equal(lookups,0)
  const offline = ()=>{throw Error('unexpected Cloudflare request')}
  for (const patch of [{GITHUB_ACTOR:'other'},{DEPLOY_MODE:'publish'},{GITHUB_RUN_ATTEMPT:'2'}])
    assert.equal((await dispatch('ci',{...production,...patch},get,undefined,offline)).status,'BLOCKED')
  assert.equal(lookups,0)
  assert.equal((await dispatch('ci',production,get,undefined,offline)).status,'PASS')
})

test('M1.6-B handoff keeps simulation separate from the unconnected check-only steps',()=>{
  assert.doesNotMatch(workflow,/environment:|inputs\.target|CF_.*TOKEN/)
  const steps = workflow.split(/\n      - /)
  const runs = steps.filter(s=>s.includes('dispatch.mjs run'))
  assert.equal(runs.length,2)
  assert.match(runs[0],/if: env.DEPLOY_TARGET == 'simulation'/)
  const guard = "if: env.DEPLOY_TARGET == 'production' && inputs.mode == 'check'"
  const build = steps.find(s=>s.includes('node scripts/build-local.mjs'))
  assert.ok(build.includes(guard) && steps.indexOf(build)<steps.indexOf(runs[1]))
  assert.ok(runs[1].includes(guard))
  assert.doesNotMatch(runs[1],/SIMULATION|inputs\.mode \}\}/)
  for (const key of ['DEPLOY_PIN','CI_GATE','CI_SHA']) assert.ok(runs[1].includes(key+':'))
  assert.match(runs[1],/DEPLOY_MODE: check/)
})

test('M1.6-A simulation is explicit and refuses accidental injection of protected inputs',async()=>{
  for (const key of ['CF_SITE_READ_TOKEN','CF_D1_READ_TOKEN','CF_CHECK_CONFIG']) {
    const result = await dispatch('ci',{...env,[key]:'private-marker'},ci().get)
    assert.equal(result.status,'BLOCKED')
  }
  assert.match(workflow,/^  DEPLOY_TARGET: simulation$/m)
})

test('M1.6-A Git and clean builds cannot inherit private step inputs',async t=>{
  const {default:child} = await import('node:child_process')
  const {syncBuiltinESMExports} = await import('node:module')
  const {plan} = await import('../scripts/deploy/plan.mjs')
  const observed = []
  process.env.ROOM_TEST_MARKER = 'private-marker'
  t.mock.method(child,'execFileSync',(file,args,options)=>{
    observed.push((options.env ?? process.env).ROOM_TEST_MARKER)
    return file === 'git' && args[0] === 'rev-parse' ? target : 'unknown'
  })
  syncBuiltinESMExports()
  try {
    await dispatch('plan',{...env,DEPLOY_BASELINE:JSON.stringify({stable:other,version:'11111111-1111-4111-8111-111111111111'})})
    plan(other,target)
    assert.deepEqual(observed,[undefined,undefined,undefined])
    assert.match(readFileSync('scripts/deploy/plan.mjs','utf8'),/build-local\.mjs'\],\{[^}]*env:/)
  } finally {
    delete process.env.ROOM_TEST_MARKER
    t.mock.restoreAll()
    syncBuiltinESMExports()
  }
})

test('G01 static workflow is manual only, owner only, main only, no reruns or cancellation', () => {
  assert.match(workflow,/^name: Deploy Production$/m)
  assert.match(workflow,/^on:\n  workflow_dispatch:\n/m)
  assert.doesNotMatch(workflow,/^ *(push|pull_request|schedule|workflow_run|workflow_call|repository_dispatch):/m)
  assert.match(workflow,/default: check\n +options: \[check, publish\]/)
  for (const guard of ["github.event_name == 'workflow_dispatch'","github.ref == 'refs/heads/main'",
    "github.repository == 'James-FE/Paper-Reading-Room'",'github.actor == github.repository_owner',
    'github.triggering_actor == github.actor','github.run_attempt == 1']) assert.ok(workflow.includes(guard),guard)
  assert.match(workflow,/group: deploy-production\n  cancel-in-progress: false/)
  assert.doesNotMatch(workflow,/force|override|ignore.failure|continue-on-error/i)
})

test('G02–G03 static workflow pins all checkouts, isolates CI and exposes no production credentials', () => {
  assert.match(workflow,/uses: \.\/\.github\/workflows\/ci\.yml/)
  assert.match(workflow,/needs\.prepare\.outputs\.ci == 'RUN_CI'/)
  assert.match(workflow,/CI_FALLBACK: \$\{\{ needs\.fallback\.result \}\}/)
  assert.match(workflow,/needs\.prepare\.result == 'success'/)
  assert.match(workflow,/DEPLOY_PIN: \$\{\{ needs\.prepare\.outputs\.pin \}\}/)
  assert.match(workflow,/CI_GATE: .*steps\.confirm\.outputs\.status/)
  assert.match(workflow,/CI_SHA: .*steps\.confirm\.outputs\.sha .*needs\.prepare\.outputs\.sha/)
  for (const stage of ['plan','ci','run']) assert.ok(workflow.includes('run: node scripts/deploy/dispatch.mjs '+stage))
  assert.equal((workflow.match(/ref: \$\{\{ github\.sha \}\}/g) ?? []).length,2)
  assert.equal((workflow.match(/persist-credentials: false/g) ?? []).length,2)
  assert.equal((workflow.match(/fetch-depth: 0/g) ?? []).length,2)
  for (const [,action] of workflow.matchAll(/uses: (?!\.\/)(\S+)/g)) assert.match(action,/@[a-f0-9]{40}$/)
  assert.doesNotMatch(workflow,/secrets|: write|upload-artifact|wrangler|npm |pull_request_target|cache: true/i)
  for (const step of workflow.split(/\n      - /).filter(s=>s.includes('github.token')))
    assert.match(step,/run: node scripts\/deploy\/dispatch.mjs ci/)
})
