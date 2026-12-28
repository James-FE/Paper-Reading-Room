import {digest} from '../scripts/catalog/load.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync,readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { publish } from '../scripts/deploy/publish.mjs'

const workflow = readFileSync('.github/workflows/ci.yml','utf8')

test('M1.7 uses one protected release for the tested main commit',()=>{
  assert.match(workflow,/needs: \[check, e2e\]/)
  assert.match(workflow,/release:\n    needs: \[check, e2e\]\n    if:/)
  assert.match(workflow,/versions upload .*--dry-run/)
  assert.doesNotMatch(workflow,/deploy-history|deploy-wrangler|secrets: inherit/)
  assert.doesNotMatch(workflow,/workflow_call:|uses: \.\/\.github\/workflows/)
  assert.equal(workflow.match(/environment: production/g)?.length,1)
  for(const rule of ["github.repository == 'James-FE/Paper-Reading-Room'",'github.triggering_actor == github.actor',
    "github.ref == 'refs/heads/main'",'github.actor == github.repository_owner',
    'github.run_attempt == 1','ref: $'+'{{ github.sha }}','persist-credentials: false',
    'git/ref/heads/main','cancel-in-progress: false']) assert.ok(workflow.includes(rule),rule)
  for(const [,action] of workflow.matchAll(/uses: (\S+)/g)) assert.match(action,/@[a-f0-9]{40}$/)
  assert.doesNotMatch(workflow,/DEPLOY_BASELINE|CF_D1|CF_SITE_READ|dispatch\.mjs|: write|upload-artifact|\/zones|\/access\/apps|d1 execute|migrations apply/)
  const parts = workflow.split('      - name: Publish only')
  assert.equal(parts.length,2)
  assert.doesNotMatch(parts[0],/secrets\./)
  assert.deepEqual([...parts[1].matchAll(/secrets\.(\w+)/g)].map(m=>m[1]),['CF_CHECK_CONFIG','CF_WORKER_DEPLOY_TOKEN'])
})

test('only automatic releases require a non-Markdown change in the full push',()=>{
  const [checks,release] = workflow.split('\n  release:\n')
  assert.doesNotMatch(checks,/paths-ignore:/)
  assert.ok(checks.includes('BEFORE: $'+'{{ github.event.before }}'))
  assert.ok(checks.includes(`git diff --no-renames --name-only "$BEFORE" HEAD -- . ':(exclude,glob,icase)**/*.md'`))
  assert.ok(checks.includes('publish: $'+'{{ steps.changes.outputs.publish }}'))
  assert.ok(checks.includes(`if [[ -n "$files" ]]; then echo 'publish=true'`))
  assert.ok(release.replace(/\s+/g,' ').includes(
    "(github.event_name == 'workflow_dispatch' || (github.event_name == 'push' && needs.e2e.outputs.publish == 'true'))"))
})

test('CI calls the standalone publisher once after checking the approved SHA',()=>{
  const release = workflow.split('\n  release:\n')[1]
  assert.doesNotMatch(release,/<<['"]?NODE|versions (upload|deploy)|api\.cloudflare\.com/)
  assert.equal(release.match(/run: node scripts\/deploy\/publish\.mjs$/gm)?.length,1)
  assert.match(release,/group: deploy-production\n      cancel-in-progress: false/)
  assert.match(release,/test "\$\(gh api "repos\/\$GITHUB_REPOSITORY\/git\/ref\/heads\/main" --jq \.object\.sha\)" = "\$GITHUB_SHA"/)
  assert.ok(release.indexOf('git/ref/heads/main')<release.indexOf('SITE_SETTINGS:'))
  assert.match(release,/SITE_SETTINGS: \$\{\{ secrets\.CF_CHECK_CONFIG \}\}/)
  assert.match(release,/CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CF_WORKER_DEPLOY_TOKEN \}\}/)
  assert.match(release,/WRANGLER_SEND_METRICS: 'false'/)
  assert.deepEqual(workflow.match(/wrangler@\S+/g),['wrangler@4.177.0','wrangler@4.177.0'])
  assert.match(workflow,/versions upload --config wrangler\.json --keep-vars --message "\$GITHUB_SHA" --dry-run --outdir/)
})

test('the retired reusable production workflow is absent',()=>{
  assert.equal(existsSync('.github/workflows/deploy-production.yml'),false)
})

test('the standalone command fails closed without secrets and contains no database operations',()=>{
  const path = 'scripts/deploy/publish.mjs'
  assert.doesNotMatch(readFileSync(path,'utf8'),/\/d1\/|\/query|wrangler deploy|triggers deploy/)
  const result = spawnSync(process.execPath,[path],{env:{},encoding:'utf8'})
  assert.equal(result.status,1)
  assert.match(result.stderr,/Missing production environment secrets/)
})

const previous = '11111111-1111-4111-8111-111111111111'
const next = '22222222-2222-4222-8222-222222222222'
const sha = 'a'.repeat(40)
const login = 'https://fixture.cloudflareaccess.com/login'
const template = readFileSync('cloudflare/wrangler.example.json','utf8')

function fixture({versions=[previous,previous,next],redirects=[login,login],upload=next,fail}={}) {
  const config = JSON.parse(template.replace('REPLACE_WITH_YOUR_D1_DATABASE_ID',previous))
  const settings = {account:'c'.repeat(32),config,domain:config.name+'.fixture.workers.dev',directory:digest('{}')}
  const env = {RELEASE_VARIABLES:'{}',GITHUB_SHA:sha,GITHUB_STEP_SUMMARY:'summary',RUNNER_TEMP:'temp',CLOUDFLARE_API_TOKEN:'fake-token'}
  const calls = [], summaries = []
  const io = {
    fs:{
      readFileSync:path=>path==='dist/server/index.js'?'/catalog/directory/'+digest('{}')+'.json':
        path.startsWith('dist/assets/')?'{}':readFileSync(path,'utf8'),
      existsSync:path=>path==='dist/assets/catalog/directory/'+digest('{}')+'.json',
      appendFileSync:(path,line)=>summaries.push(line),
      writeFileSync:(path,data,opts)=>calls.push(['write',path,JSON.parse(data),opts]),
      rmSync:path=>calls.push(['remove',path])
    },
    async fetch(url,options) {
      if (url==='https://'+settings.domain+'/') {
        calls.push(['login',options.redirect,options.headers])
        return new Response(null,{status:302,headers:{location:redirects.shift() ?? 'https://other.invalid/'}})
      }
      calls.push(['lookup',url,options.redirect,options.headers.Authorization])
      const version_id = versions.shift()
      const entry = {versions:[{version_id,percentage:version_id ? 100 : 50}]}
      return Response.json({result:{deployments:[entry]}})
    },
    execFileSync(file,args,options) {
      assert.equal(options.env.RELEASE_VARIABLES,undefined)
      calls.push([args[1],file,args,options.env.SITE_SETTINGS,options.env.CLOUDFLARE_ACCOUNT_ID])
      if (args[1]===fail) throw Object.assign(Error('private-marker'),{stderr:'private-marker [code: 12345] code: 12345'})
      return 'Worker Version ID: '+upload
    },
    pause:ms=>calls.push(['wait',ms])
  }
  const run = ()=>publish({...env,SITE_SETTINGS:JSON.stringify(settings)},io)
  return {settings,env,run,calls,summaries,io}
}

test('publish preserves the upload, traffic switch and anonymous login checks in order',async()=>{
  const {run,calls,settings,summaries} = fixture({versions:[previous,previous,previous,next]})
  assert.equal(await run(),0)
  const lookup = ['lookup','https://api.cloudflare.com/client/v4/accounts/'+settings.account+
    '/workers/scripts/'+settings.config.name+'/deployments','error','Bearer fake-token']
  const access = ['login','manual',undefined]
  const cli = args=>[args[1],'temp/node_modules/.bin/wrangler',args,undefined,settings.account]
  assert.deepEqual(calls,[
    lookup,access,['write','wrangler.json',settings.config,{flag:'wx',mode:0o600}],
    cli(['versions','upload','--config','wrangler.json','--keep-vars','--message',sha]),
    lookup,cli(['versions','deploy',next+'@100%','--config','wrangler.json','--yes']),
    ['wait',3000],lookup,['wait',3000],lookup,access,['remove','wrangler.json']
  ])
  assert.match(summaries.join(''),/previous version 11111111.*Published 22222222.*Access redirect verified/s)
})

test('invalid bindings, catalog, domain and missing token stop before any request',async()=>{
  for (const change of [s=>{s.config.main='other.js'},s=>{s.directory='f'.repeat(64)},
    s=>{s.domain='other.invalid'},(_,env)=>{delete env.CLOUDFLARE_API_TOKEN}]) {
    const {run,settings,env,calls} = fixture()
    change(settings,env)
    await assert.rejects(run())
    assert.deepEqual(calls,[])
  }
})

test('invalid live evidence, upload failures and failed verification never retry writes',async()=>{
  for (const [options,uploads,switches,waits] of [
    [{versions:[null]},0,0,0], [{redirects:['https://fixture.cloudflareaccess.com.invalid/']},0,0,0],
    [{upload:'bad'},1,0,0], [{upload:previous},1,0,0], [{versions:[previous,next]},1,0,0],
    [{fail:'upload'},1,0,0], [{fail:'deploy'},1,1,0],
    [{versions:[previous,previous,...Array(6).fill(next)],redirects:[login]},1,1,6],
    [{versions:Array(8).fill(previous)},1,1,6]
  ]) {
    const {run,calls,summaries} = fixture(options)
    assert.equal(await run(),1)
    const count = action=>calls.filter(([name])=>name===action).length
    assert.deepEqual(['upload','deploy','wait','remove'].map(count),[uploads,switches,waits,uploads])
    assert.match(summaries.at(-1),/Verification incomplete/)
    if (options.fail) assert.match(summaries.at(-1),/code 12345/)
    assert.doesNotMatch(summaries.join(''),/private-marker|fake-token|Published/)
  }
})

test('production variable overrides only when present and valid',async()=>{
 assert.ok(workflow.includes('RELEASE_VARIABLES: $'+'{{ toJSON(vars) }}'))
 const good=fixture()
 good.settings.directory='f'.repeat(64)
 good.env.RELEASE_VARIABLES=JSON.stringify({CATALOG_DIRECTORY_SHA256:digest('{}')})
 assert.equal(await good.run(),0)
 for(const bad of ['',null,0,'a'.repeat(64),' '+digest('{}')]){
  const {env,run,calls}=fixture()
  env.RELEASE_VARIABLES=JSON.stringify({CATALOG_DIRECTORY_SHA256:bad})
  await assert.rejects(run)
  assert.deepEqual(calls,[])
 }
 for(const file of ['dist/server/index.js','dist/assets/']){
  const {io,run,calls}=fixture()
  const read=io.fs.readFileSync
  io.fs.readFileSync=p=>p.startsWith(file)?'wrong':read(p)
  await assert.rejects(run)
  assert.deepEqual(calls,[])
 }
})

test('local verification gates creation, update and idempotent skips',async()=>{
 const {verifyAndSync,variableStore}=await import('../scripts/deploy/catalog-sync.mjs')
 const next=digest('new'),prior=digest('old')
 const paths=new Set([prior,next].map(h=>'/catalog/directory/'+h+'.json'))
 paths.add('/catalog/reading/'+digest('body')+'.json')
 const plan={directory:next,paths}
 let current=null
 const writes=[]
 const store=variableStore('fake',async(url,options)=>{
  assert.equal(options.redirect,'error')
  assert.match(url,/\/production\/variables(\/CATALOG_DIRECTORY_SHA256)?$/)
  if(options.method==='GET')return current===null?new Response(null,{status:404}):Response.json({name:'CATALOG_DIRECTORY_SHA256',value:current})
  writes.push(options.method)
  current=JSON.parse(options.body).value
  return new Response(null,{status:options.method==='POST'?201:204})
 })
 const live=async()=>prior
 const get=async p=>p.includes(prior)?'old':p.includes(next)?'new':'body'
 await verifyAndSync(plan,store,live,get)
 await assert.rejects(verifyAndSync(plan,store,live,p=>p.includes('reading')?'bad':get(p),true))
 await assert.rejects(verifyAndSync(plan,store,async()=>digest('other'),get,true))
 for(const value of ['invalid',digest('pending')]){
  current=value
  await assert.rejects(verifyAndSync(plan,store,live,get,true))
 }
 assert.deepEqual(writes,[])
 for(const value of [null,prior,next]){
  current=value
  await verifyAndSync(plan,store,live,get,true)
  assert.equal(current,next)
 }
 assert.deepEqual(writes,['POST','PATCH'])
})
