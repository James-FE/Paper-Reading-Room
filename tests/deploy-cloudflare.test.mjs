import test from 'node:test'
import assert from 'node:assert/strict'
import { d1Reader } from '../scripts/deploy/d1-reader.mjs'
import { readRecords } from '../scripts/deploy/read-records.mjs'
import { compareRecords } from '../scripts/deploy/records.mjs'
import { createHash } from 'node:crypto'
import { readSite } from '../scripts/deploy/site-reader.mjs'
import { inspect } from '../scripts/deploy/preflight.mjs'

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
  return {calls,reader:d1Reader({account,db,token:'fixture-read',request})}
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
  routes['/workers/scripts/reader/content/v2'] = '<meta name="catalog" content="/catalog/directory/'+directory+'.json">'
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
