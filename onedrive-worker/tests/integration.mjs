import {createRequire} from 'node:module'
const {Miniflare,Response,convertV4MiniflareOptions}=createRequire(import.meta.url)('miniflare')
import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import fs from 'node:fs'
import assert from 'node:assert/strict'

const fixture=fs.readdirSync('../drizzle').filter(f=>f.endsWith('.sql')).sort()
 .map(f=>fs.readFileSync('../drizzle/'+f,'utf8')).join('\n')+`
 INSERT INTO desk_history VALUES(3,'test','example','it''s 你好',42);
 INSERT INTO desk_position VALUES('test',42,'{}');
 INSERT INTO desk_collection_position VALUES('test','demo',42,'{}');
 UPDATE sqlite_sequence SET seq=9 WHERE name='desk_history';`
const base=new DatabaseSync(':memory:')
base.exec(fixture)
let n=0,uploads=0,reads=0,body,filename
const fake=async req=>{
 const path=new URL(req.url)
 const json=v=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}})
 if(path.host==='login.microsoftonline.com'){
  const f=new URLSearchParams(await req.text())
  if(f.get('refresh_token')!=='test-'+n++)throw Error('token not rotated')
  return json({access_token:'mock',refresh_token:'test-'+n,scope:'Files.ReadWrite.AppFolder'})
 }
 if(path.host==='example.invalid'&&!req.headers.has('authorization')){reads++;return new Response(body)}
 if(path.host!=='graph.microsoft.com'||req.headers.get('authorization')!=='Bearer mock')throw Error('invalid target')
 if(path.pathname.endsWith('/special/approot'))return json({id:'fid',folder:{}})
 if(path.pathname.endsWith('/items/aid/content'))return new Response(null,{status:302,headers:{Location:'https://example.invalid/return'}})
 if(req.method!=='PUT'||!path.pathname.includes('/items/fid:/'))throw Error('invalid request')
 body=Buffer.from(await req.arrayBuffer())
 filename=path.pathname.split('/').at(-2).slice(0,-1)
 uploads++
 return json({id:'aid',size:body.length,name:filename})
}
const options=convertV4MiniflareOptions({workers:[{name:'vault',modules:true,scriptPath:'dist/worker.js',compatibilityDate:'2026-11-01',d1Databases:['SOURCE'],durableObjects:{VAULT:{className:'Vault',useSQLite:true}},bindings:{
 STATE_KEY:randomBytes(32).toString('base64'),CLIENT_ID:'test',GRANT_VERSION:process.env.WAITING?'':'1',REFRESH_SEED:'test-0',FOLDER_ID:'fid'
},outboundService:fake}],verbose:false})
const mf=new Miniflare(options)
try {
 const db=await mf.getD1Database('SOURCE')
 const def=base.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' ORDER BY type DESC").all()
 for(const r of def)await db.prepare(r.sql).run()
 const tables=['desk_history','desk_position','desk_collection_position','sqlite_sequence']
 for(const t of tables){
  if(t==='sqlite_sequence')await db.prepare("DELETE FROM sqlite_sequence WHERE name='desk_history'").run()
  for(const r of base.prepare('SELECT * FROM '+t).all())await db.prepare('INSERT INTO '+t+' VALUES ('+Object.keys(r).map(()=>'?').join()+')').bind(...Object.values(r)).run()
 }
 const worker=await mf.getWorker()
 if(process.env.WAITING){
  for(const day of [25,25,26]){
    const res=await worker.scheduled({scheduledTime:Date.UTC(2026,11,day,19),cron:'0 19 * * SAT'})
    assert.equal(res.outcome,'ok')
  }
  assert.equal(uploads,0);assert.equal(n,0);console.log('PASS pending authorization, no network calls')
  const args=options.workers[0]
  if(!args.config)throw Error('missing config')
  const grant=args.config.env.GRANT_VERSION
  if(!grant)throw Error('missing grant binding')
  grant.value='1'
  await mf.setOptions({...options,workers:[{...args,config:{...args.config}}]})
  const linked=await mf.getWorker()
  const release=await linked.scheduled({scheduledTime:Date.UTC(2026,11,33,19),cron:'0 19 * * SAT'})
  assert.equal(release.outcome,'ok');assert.equal(uploads,3);assert.equal(reads,3)
  console.log('PASS upload of 2 queued days with the new week, 3 confirmations')
 } else {
 for(const day of [26,26,33]){
  const res=await worker.scheduled({scheduledTime:Date.UTC(2026,11,day,19),cron:'0 19 * * SAT'})
  assert.equal(res.outcome,'ok')
 }
 assert.equal(n,2);assert.equal(uploads,2);assert.equal(reads,2);assert(filename.includes('2027-01-03'))
 assert(filename.endsWith('.sql'))
 const copy=new DatabaseSync(':memory:')
 copy.exec(body.toString('utf8'))
 assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
 for(const t of [...tables,'sqlite_schema']){
  const q=t==='sqlite_schema'?'SELECT name,sql,type FROM sqlite_schema ORDER BY name':'SELECT * FROM '+t+' ORDER BY 1,2'
  if(JSON.stringify(copy.prepare(q).all())!==JSON.stringify(base.prepare(q).all()))throw Error('mismatch '+t)
 }
 console.log('PASS synthetic fixture vs restored SQL, full contents, schema, sequence, integrity_check, simulated cron x3, dedup, token rotation and mocked OneDrive download')
}}finally{await mf.dispose()}
