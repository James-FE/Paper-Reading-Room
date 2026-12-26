import test from 'node:test'
import assert from 'node:assert/strict'
import { d1Reader } from '../scripts/deploy/d1-reader.mjs'
import { readRecords } from '../scripts/deploy/read-records.mjs'
import { compareRecords } from '../scripts/deploy/records.mjs'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readSite } from '../scripts/deploy/site-reader.mjs'
import { inspect } from '../scripts/deploy/preflight.mjs'
import { checkProduction } from '../scripts/deploy/production-check.mjs'
import { fixture } from './deploy-trial-fixture.mjs'

const account = 'a'.repeat(32), database = '22222222-2222-4222-8222-222222222222'
const root = 'https://api.cloudflare.com/client/v4/accounts/'+account
const db = {database_id:database,database_name:'fixture-db',binding:'DB'}
const marker = 'private-marker'
const bookmark = '00000001-00000002-00004e2f-'+'a'.repeat(32)
const response = result => Response.json({success:true,errors:[],result})

function dataFixture(change = () => {}) {
  const calls = []
  const rows = Array.from({length:51},(_,i)=>({rev:i+1,owner:marker,doi:'sample',saved:10,
    body:JSON.stringify({note:marker,star:false,read:false,time:1,score:null,why:'',tag:''})}))
  let marks = 0
  const request = async (url,init) => {
    const path = url.slice((root+'/d1/database/'+database).length)
    const {sql='',params=[]} = JSON.parse(init.body ?? '{}')
    calls.push({url,init,sql,params})
    let result
    if (!path) result = {uuid:database,name:db.database_name,version:'production'}
    else if (path === '/time_travel/bookmark') { marks++; result = {bookmark} }
    else if (path === '/query') {
      const results = sql.includes('COUNT(*)') ? [{desk_history:51,desk_position:0,desk_collection_position:0}]
        : sql.includes('FROM desk_history') ? rows.slice(+params[0],+params[0]+50) : []
      result = [{success:true,meta:{served_by_primary:true,changed_db:false,rows_written:0,changes:0},results}]
    } else throw Error(marker)
    return change({path,sql,params,result,marks}) ?? response(result)
  }
  return {calls,request,reader:d1Reader({account,db,token:'fixture-read',request})}
}

test('D1 REST reads fixed SELECTs in primary-key order with independently observed Time Travel windows', async () => {
  const {reader,calls} = dataFixture()
  const data = await readRecords(reader,database)
  assert.equal(compareRecords(data,data).status,'MATCH')
  assert.equal(data.desk_history.length,51)
  assert.deepEqual(calls.filter(c=>c.sql.includes('ORDER BY rev')).map(c=>c.params),[['0'],['50']])
  assert.equal(calls.filter(c=>c.sql.includes('COUNT(*)')).length,2)
  for (const [i,{url,init,sql}] of calls.entries()) {
    assert.equal(init.headers.Authorization,'Bearer fixture-read')
    assert.equal(init.redirect,'error')
    assert.ok(url.startsWith(root+'/d1/database/'+database))
    if (!sql) { assert.equal(init.method,'GET'); continue }
    assert.equal(init.method,'POST')
    assert.match(sql,/^SELECT /)
    assert.doesNotMatch(sql,/;|INSERT|UPDATE|DELETE|PRAGMA/i)
    assert.ok(calls[i-1].url.endsWith('/time_travel/bookmark'))
    assert.ok(calls[i+1].url.endsWith('/time_travel/bookmark'))
  }
  const n = calls.length
  await assert.rejects(reader.page(database,'desk_history; DROP TABLE x',0,51))
  await assert.rejects(reader.mark('other'))
  assert.equal(calls.length,n)
})

test('D1 refuses replica reads, writes, truncation, inconsistent counts, changing or invalid bookmarks and API errors', async () => {
  for (const change of [
    () => new Response(marker,{status:403}),
    () => Response.json({success:false,errors:[{message:marker}]}),
    () => { throw Error(marker) },
    ({path,result}) => { if (!path) result.uuid = 'other' },
    ({path,result}) => { if (path.includes('bookmark')) result.bookmark = '' },
    ({path,result}) => { if (path.includes('bookmark')) result.bookmark = 'not-a-bookmark' },
    ({marks,result}) => { if (marks === 4 && result.bookmark) result.bookmark = bookmark.replace('01-','02-') },
    ({sql,result}) => { if (sql) result[0].success = false },
    ({sql,result}) => { if (sql) result[0].meta.served_by_primary = false },
    ({sql,result}) => { if (sql) delete result[0].meta.rows_written },
    ({sql,result}) => { if (sql) result[0].meta.changes = 1 },
    ({sql,result}) => { if (sql) result.push(result[0]) },
    ({sql,result}) => { if (sql.includes('ORDER BY rev')) result[0].results.pop() },
    ({sql,result}) => { if (sql.includes('COUNT(*)')) result[0].results[0].desk_history++ },
    ({sql,result,marks}) => { if (marks>5 && sql.includes('COUNT(*)')) result[0].results[0].desk_position++ }
  ]) await assert.rejects(readRecords(dataFixture(change).reader,database),{message:'INCOMPLETE_READ'})
})

const version = '11111111-1111-4111-8111-111111111111'
const catalogVersion = '33333333-3333-4333-8333-333333333333'
const app = '44444444-4444-4444-8444-444444444444'
const target = 'b'.repeat(40), stable = 'c'.repeat(40), directory = '1'.repeat(64)
const zone = 'd'.repeat(32), domain = 'reader.fixture.workers.dev'
const email = 'sample@example.invalid'
const config = {name:'reader',main:'cloudflare/entry.mjs',compatibility_date:'2026-12-01',
  workers_dev:true,preview_urls:false,d1_databases:[db],services:[{binding:'ASSETS',service:'catalog'}]}
const registration = {account,domain,version,catalogVersion,stable,directory,config,accessApp:app,
  zones:[zone],ownerHash:createHash('sha256').update(email).digest('hex')}
const plan = {level:'L1',status:'CHECK',stable,target,comparisonBase:stable,entryHash:'2'.repeat(64),
  workerHash:'3'.repeat(64),assets:[['catalog/directory/'+directory+'.json',directory]]}
const bundle = {sha:target,kind:'portable',config,entryHash:plan.entryHash,workerHash:plan.workerHash}
const contentPath = '/workers/scripts/reader/content/v2'
const worker = readFileSync('dist/server/index.js','utf8')

function siteFixture() {
  const calls = [], routes = {}
  function list(path,result) {
    routes[path] = {result,result_info:{count:result.length,total_count:result.length,page:1,total_pages:1}}
  }
  list('/zones?account.id='+account,[{id:zone,account:{id:account}}])
  routes['/zones/'+zone+'/workers/routes'] = {result:[]}
  list('/workers/domains',[])
  list('/access/apps',[{type:'self_hosted',id:app,domain,destinations:[{type:'public',uri:domain}]}])
  list('/access/apps/'+app+'/policies',[{decision:'allow',include:[{email:{email}}],exclude:[],require:[]}])
  routes['/workers/subdomain'] = {result:{subdomain:'fixture'}}
  const bindings = [{name:'ASSETS',type:'service',service:'catalog',environment:'production'},
    {name:'DB',type:'d1',id:database},{name:'OWNER_EMAIL',type:'secret_text'}]
  for (const [name,id] of [['reader',version],['catalog',catalogVersion]]) {
    const base = '/workers/scripts/'+name
    routes[base+'/deployments'] = {result:{deployments:[{strategy:'percentage',
      versions:[{version_id:id,percentage:100}]}]}}
    routes[base+'/versions/'+id] = {result:{id,resources:{
      bindings:name==='reader'?bindings:[{type:'assets',name:'FILES'}],
      script_runtime:{compatibility_date:'2026-12-01'}}}}
    routes[base+'/subdomain'] = {result:{enabled:name==='reader',previews_enabled:false}}
    routes[base+'/schedules'] = {result:{schedules:[]}}
  }
  routes[contentPath] = worker.replace(/\/catalog\/directory\/[a-f0-9]{64}\.json/,'/catalog/directory/'+directory+'.json')
  const request = async (url,init) => {
    calls.push({url,init})
    const path = url.startsWith(root+'/') ? url.slice(root.length) : url.slice('https://api.cloudflare.com/client/v4'.length)
    const value = routes[path]
    if (!value) throw Error(marker)
    return typeof value === 'string' ? new Response(value,{headers:{'content-type':'application/javascript'}})
      : Response.json({errors:[],success:true,...value})
  }
  return {routes,bindings,request,calls,read:()=>readSite(registration,'fixture-site',request)}
}

test('Worker REST metadata proves both live versions, private catalog, single owner and directory pointer', async () => {
  const s = siteFixture()
  const live = {...await s.read(),main:target}
  assert.equal(inspect({plan,registration,live,bundle}).status,'READY')
  assert.doesNotMatch(JSON.stringify(live),/sample@|fixture-site|<meta/)
  assert.ok(s.calls.every(c=>c.init.method==='GET' && c.init.redirect==='error'
    && c.init.headers.Authorization==='Bearer fixture-site'))
  for (const name of ['reader','catalog'])
    assert.equal(s.calls.filter(c=>c.url.endsWith(name+'/deployments')).length,2)
  s.bindings[1] = {type:'d1',name:'DB',database_id:database}
  assert.equal((await s.read()).directory,directory)
})

test('Worker requires an actual catalog meta pointer and unambiguous routing inventory', async () => {
  const path = '/workers/scripts/reader/content/v2'
  const s = siteFixture()
  assert.ok(s.routes[path].includes('name=\\"catalog\\"'))
  assert.equal((await s.read()).directory,directory)
  for (const mutate of [
    r => { r[path] = '// /catalog/directory/'+directory+'.json' },
    r => { r['/workers/domains'].result_info.total_pages = null },
    r => { r['/zones/'+zone+'/workers/routes'].result.push({}) },
    r => { r['/access/apps'].result[0].self_hosted_domains = ['wrong.invalid'] },
    r => { r['/access/apps'].result[0].destinations[0].overrides = {} },
    r => { r['/workers/scripts/reader/versions/'+version].result.resources.script_runtime.compatibility_flags = {} }
  ]) {
    const fixture = siteFixture()
    mutate(fixture.routes)
    await assert.rejects(fixture.read(),{message:'SITE_UNVERIFIED'},String(mutate))
  }
})

test('Worker checks reject missing evidence, ambiguous bindings, public routes and Access bypasses', async () => {
  for (const mutate of [
    r => { r['/workers/subdomain'].result.subdomain = 'other' },
    r => { r['/workers/scripts/catalog/subdomain'].result.enabled = true },
    r => { r['/workers/scripts/reader/subdomain'].result.previews_enabled = true },
    r => { r['/workers/scripts/reader/schedules'].result.schedules.push({cron:'* * * * *'}) },
    r => { r['/workers/scripts/reader/deployments'].result.deployments[0].versions[0].percentage = 90 },
    r => { r['/workers/scripts/catalog/deployments'].result.deployments[0].versions[0].version_id = version },
    r => { r['/workers/scripts/reader/versions/'+version].result.resources.script_runtime.compatibility_date = '2025-01-01' },
    r => { r['/workers/scripts/reader/content/v2'] = marker },
    r => { r['/workers/domains'].result_info.total_count = 2 },
    r => { r['/zones/'+zone+'/workers/routes'].result.push({script:'catalog'}) },
    r => { r['/access/apps'].result[0].destinations[0].overrides = [{behavior:'public',path_pattern:'/*'}] },
    r => { r['/access/apps/'+app+'/policies'].result[0].decision = 'bypass' },
    r => { r['/access/apps/'+app+'/policies'].result[0].include[0].email.email = 'other@example.invalid' },
    r => { r['/access/apps/'+app+'/policies'].result[0].include.push({everyone:{}}) },
    (_,b) => { b[1].id = version }, (_,b) => { b[2].type = 'plain_text' },
    (_,b) => { b[0].environment = 'staging' }, (_,b) => { b.push(b[1]) }
  ]) {
    const s = siteFixture()
    mutate(s.routes,s.bindings)
    await assert.rejects(s.read(),{message:'SITE_UNVERIFIED'},String(mutate))
  }
})

function productionFixture(t) {
  const {dir,p,directory:hash} = fixture(t)
  const data = dataFixture(), site = siteFixture()
  const path = '/workers/scripts/reader/content/v2'
  site.routes[path] = site.routes[path].replace(directory,hash)
  const planned = {...plan,...p,assets:[['catalog/directory/'+hash+'.json',hash]]}
  const env = {GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:'James-FE/Paper-Reading-Room',
    GITHUB_ACTOR:'James-FE',GITHUB_TRIGGERING_ACTOR:'James-FE',GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',
    GITHUB_SHA:p.target,CI_SHA:p.target,CI_GATE:'PASS',DEPLOY_TARGET:'production',DEPLOY_MODE:'check',
    CF_CHECK_CONFIG:JSON.stringify({...registration,directory:hash}),CF_SITE_READ_TOKEN:'fixture-site',CF_D1_READ_TOKEN:'fixture-read'}
  const request = (url,init) => url.includes('/d1/database/') ? data.request(url,init) : site.request(url,init)
  const run = (main=()=>p.target,transport=request) =>
    checkProduction(planned,{stable,version},env,main,transport,dir)
  return {site,data,run,env,request,planned,dir}
}

test('M1.6-B no ambient fetch fallback even with valid simulated configuration',async t=>{
  const {env,planned,dir} = productionFixture(t)
  const network = t.mock.method(globalThis,'fetch',()=>{throw Error('offline')})
  const result = await checkProduction(planned,{stable,version},env,()=>planned.target,undefined,dir)
  assert.equal(result.status,'BLOCKED')
  assert.equal(network.mock.callCount(),0)
})

for (const [name,patch] of [
  ['OPTIONS bypass',{options_preflight_bypass:true}],
  ['malformed bypass flag',{options_preflight_bypass:'false'}],
  ['embedded bypass despite independent allow',{policies:[{decision:'bypass'}]}],
  ['conflicting embedded include',{policies:[{decision:'allow',include:[{everyone:{}}]}]}],
  ['malformed embedded policies',{policies:{}}]
]) test('production blocks Access '+name,async t=>{
  const {site,run} = productionFixture(t)
  Object.assign(site.routes['/access/apps'].result[0],patch)
  assert.equal((await run()).status,'BLOCKED')
})

test('production accepts consistent embedded Access evidence',async t=>{
  const {site,run} = productionFixture(t)
  Object.assign(site.routes['/access/apps'].result[0],{options_preflight_bypass:false,
    policies:structuredClone(site.routes['/access/apps/'+app+'/policies'].result)})
  assert.equal((await run()).status,'CHECKED')
})

for (const [name,change] of [
  ['line comment',(source,tag)=>source.replace(tag,'')+'\n// '+tag.replaceAll('\\"','"')],
  ['block comment',(source,tag)=>source.replace(tag,'')+'\n/* '+tag+' */'],
  ['HTML comment',(source,tag)=>source.replace(tag,'<!-- '+tag+' -->')],
  ['unused page',source=>source.replace('new Response(page,','new Response("other",')],
  ['unused tag',source=>source.replace('meta[name=catalog]','meta[name=other]')],
  ['ambiguous tags',(source,tag)=>source.replace(tag,tag+tag)]
]) test('production blocks catalog evidence in '+name,async t=>{
  const {site,run} = productionFixture(t)
  const source = site.routes[contentPath]
  const [tag] = source.match(/<meta name=\\"catalog\\" content=\\"[^>]+>/)
  site.routes[contentPath] = change(source,tag)
  assert.notEqual(site.routes[contentPath],source)
  assert.equal((await run()).status,'BLOCKED')
})

test('production verifies the Wrangler multiline page without accepting ambiguous source',async t=>{
  const {site,run} = productionFixture(t)
  const html = JSON.parse(worker.split('\n').find(line=>line.startsWith('const page = ')).slice(13,-1))
  const route = '    if (u.pathname === "/" || u.pathname === "/index.html") return new Response(page, {});'
  const source = 'var page = `'+html.replaceAll('${','\\${')+'`;\nvar indexCache = /* @__PURE__ */ new Map();\n'+route
  site.routes[contentPath] = source
  assert.equal((await run()).status,'CHECKED')
  for (const invalid of [
    '/*\n'+source+'\n*/',source+'\n'+source,source.replace(route,'// '+route),
    source.replace('<meta name="catalog"','${other}<meta name="catalog"'),
    source.replace(/<meta name="catalog"[^>]+>/,'')+'\n// '+html.match(/<meta name="catalog"[^>]+>/)[0],
    source.replace('meta[name=catalog]','meta[name=other]')
  ]) {
    site.routes[contentPath] = invalid
    assert.equal((await run()).status,'BLOCKED')
  }
})

test('production check composes site, D1, local trial and final reads with separate tokens',async t=>{
  const {run,data,site} = productionFixture(t)
  const result = await run()
  assert.deepEqual(result,{status:'CHECKED',rollbackVersion:version})
  assert.equal(data.calls.filter(c=>c.sql.includes('COUNT(*)')).length,6)
  assert.ok(data.calls.every(c=>c.init.headers.Authorization==='Bearer fixture-read'))
  assert.ok(site.calls.length>0 && site.calls.every(c=>c.init.headers.Authorization==='Bearer fixture-site'))
  assert.doesNotMatch(JSON.stringify(result),/private-marker|fixture-|sample@|bookmark/)
})

test('production rejects publish, missing or shared credentials and wrong CI before I/O',async t=>{
  const {env,run,data,site} = productionFixture(t)
  for (const [key,value] of Object.entries({DEPLOY_MODE:'publish',DEPLOY_TARGET:'simulation',GITHUB_ACTIONS:'false',
    CF_D1_READ_TOKEN:'',CF_SITE_READ_TOKEN:'fixture-read',GITHUB_RUN_ATTEMPT:'2',CI_SHA:stable,
    CF_CHECK_CONFIG:JSON.stringify({...registration,version:catalogVersion})})) {
    const original = env[key]
    env[key] = value
    assert.equal((await run()).status,'BLOCKED')
    env[key] = original
  }
  assert.equal(data.calls.length+site.calls.length,0)
})

test('production blocks API denial and active version drift without printing the response',async t=>{
  const {run,request} = productionFixture(t)
  const denied = await run(()=>stable,()=>new Response(marker,{status:403}))
  assert.equal(denied.status,'BLOCKED')
  let reads = 0
  const drift = await run(undefined,(url,init)=>{
    if (url.endsWith('/reader/deployments') && ++reads === 3)
      return response({deployments:[{strategy:'percentage',versions:[{version_id:catalogVersion,percentage:100}]}]})
    return request(url,init)
  })
  assert.equal(reads,3)
  assert.equal(drift.status,'BLOCKED')
  assert.doesNotMatch(JSON.stringify([drift,denied]),/private-marker|fixture-|sample@|bookmark/)
})

test('E02 unpaged domains require empty account, both service queries and complete empty zones',async()=>{
  const base = '/workers/domains', site = base+'?service=reader', catalog = base+'?service=catalog'
  const zones = '/zones?account.id='+account
  function sample() {
    const s = siteFixture(), r = s.routes
    r[base] = {result:[]}
    r[site] = {result:[],result_info:{count:0}}
    r[catalog] = {result:[]}
    r[zones] = {result:[],result_info:{page:1,count:0,total_count:0,total_pages:0}}
    return {...s,check:()=>readSite({...registration,zones:[]},'fixture-site',s.request)}
  }
  const valid = sample()
  assert.equal((await valid.check()).directory,directory)
  for(const path of [base,site,catalog]) assert.equal(valid.calls.filter(c=>c.url===root+path).length,1)
  const zero = sample()
  zero.routes[base].result_info = {page:0,per_page:0,count:0,total_count:0,total_pages:0}
  assert.equal((await zero.check()).directory,directory)
  delete zero.routes[catalog]
  await assert.rejects(zero.check())
  await assert.rejects(sample().read())
  for (const change of [
    r=>{r[base].result_info={page:0,per_page:0,count:0,total_count:1,total_pages:0}},
    r=>{r[base].result_info={page:0,total_pages:1}},
    r=>{r[base].result_info={per_page:0}},
    r=>{delete r[site]}, r=>{delete r[catalog]}, r=>{delete r[zones].result_info},
    r=>{r[base].result=[{service:'other'}]}, r=>{r[site].result=[{service:'reader'}]},
    r=>{r[catalog].result=[{service:'catalog'}]}, r=>{r[site].result_info.total_count=1},
    r=>{r[base].result_info={total_pages:null}}, r=>{r[base].result_info={cursor:'more'}},
    r=>{r[zones].result_info.total_pages=2}, r=>{r[zones].result_info.total_count=1},
    r=>{r[zones]={result:[{id:zone}],result_info:{page:1,count:1,total_count:1,total_pages:1}}},
    r=>{delete r['/access/apps'].result_info}
  ]) {
    const s = sample()
    change(s.routes)
    await assert.rejects(s.check())
  }
})
