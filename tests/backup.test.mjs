import {ASSETS} from '../scripts/local-assets.mjs'
import {loadCatalog,legacy} from '../scripts/catalog/load.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {localDB} from '../scripts/local-db.mjs'
import worker from '../dist/server/index.js'
const src=f=>fs.readFileSync(f,'utf8')
const html=src('app/index.html')
const papers=loadCatalog().collections.find(c=>c.collectionId===legacy).papers
const byId=new Map(papers.map(p=>[p.d,{...p,collections:[legacy]}]))
const helpers=src('app/library.js')
const entry=helpers.slice(helpers.indexOf('function recordEntry'),helpers.indexOf('function exportDesk'))
const parser=helpers.slice(helpers.indexOf('function parseBackup'))
const pure=src('app/sync.js').split('// End pure')[0]
const {plain,backupPayload,saveDay,backupName}=new Function(entry+src('app/sync.js').split('// End pure')[0]+src('app/backup.js').split('// End backup primitives')[0]+';return {plain,backupPayload,saveDay,backupName}')()
function fixture(){
 const db=localDB()
 function add(user,code,time,m){
  return db.prepare('INSERT INTO desk_history(owner,doi,saved,body) VALUES(?,?,?,?) RETURNING rev').bind(user,papers[code].d,Date.parse(time),JSON.stringify(plain({time:Date.parse(time),...m}))).all().results[0].rev
 }
 const request=async data=>{
  const result=await worker.fetch(new Request('https://site.invalid/api/desk',{method:'POST',headers:{'x-desk':'3','content-type':'application/json','oai-authenticated-user-id':'A'},body:JSON.stringify(data)}),{ASSETS,DB:db})
  assert.equal(result.status,200);return result.json()
 }
 const payload=(day,rev)=>backupPayload(day,rev,request,byId)
 const files=new Map()
 const folder={getFileHandle:async (name,opt)=>{
  if(!files.has(name)){if(!opt?.create)throw new DOMException('missing','NotFoundError');files.set(name,'')}
  return {getFile:async()=>new Blob([files.get(name)]),createWritable:async()=>{
   let staged;return {write:async text=>{staged=text},close:async()=>files.set(name,staged),abort:async()=>{}}
  }}
 }}
 const save=({day,rev},allowed=()=>true)=>saveDay(folder,day,rev,payload,allowed)
 return {add,request,files,save,folder,days:after=>request({act:'backupDays',after})}
}
test('one daily file, no read-only days, Shanghai midnight, other device catch-up and owner isolation',async()=>{
 const {add,save,days,files}=fixture()
 add('A',0,'2026-12-20T01:00Z',{read:true})
 add('B',0,'2026-12-20T01:00Z',{note:'private'})
 assert.deepEqual((await days(0)).days,[])
 const v1=add('A',0,'2026-12-21T01:00Z',{read:true,score:6});await save((await days(0)).days[0])
 const v2=add('A',0,'2026-12-21T15:59:59Z',{score:9,note:'关注数据',why:'鲁棒性'})
 add('A',1,'2026-12-21T16:00:00Z',{score:10})
 add('A',0,'2026-12-22T17:00Z',{score:9,note:'关注数据',why:'鲁棒性',star:true})
 const v3=add('A',1,'2026-12-24T02:00Z',{score:null})
 const log=await days(v1)
 assert.deepEqual(log.days.map(x=>x.day),['2026-12-21','2026-12-22','2026-12-24'])
 for(const d of log.days)await save(d)
 assert.equal(files.size,3)
 const dec21=JSON.parse(files.get(backupName('2026-12-21')))
 assert.equal(dec21.daily.rev,v2);assert.equal(dec21.entries.length,1);assert.equal(dec21.entries[0].score,9)
 assert.equal(JSON.parse(files.get(backupName('2026-12-24'))).entries.find(m=>m.doi===papers[1].d).score,null)
 assert.ok(![...files.values()].join('').includes('private'))
 assert.deepEqual((await days(v3)).days,[])
 await save({day:'2026-12-21',rev:v1});assert.equal(JSON.parse(files.get(backupName('2026-12-21'))).daily.rev,v2)
})
test('protect edited files, handle interrupted writes and permission loss',async()=>{
 const {add,save,days,files}=fixture()
 add('A',0,'2026-12-24T00:00Z',{note:'A'})
 const [snap]=(await days(0)).days
 await assert.rejects(save(snap,()=>false),/paused/);assert.equal(files.size,0)
 await save(snap)
 const name=backupName(snap.day),manual=files.get(name).replace('"note": "A"','"note": "manual"')
 files.set(name,manual)
 add('A',0,'2026-12-24T01:00Z',{note:'B'})
 await assert.rejects(save((await days(0)).days[0]),/foreign/)
 assert.equal(files.get(name),manual)
})
test('rebuild 1,407 entries and validate using current import UI handler',async()=>{
 const {add,save,days,files}=fixture()
 for(let i=0;i<1407;i++)add('A',i,'2026-12-24T01:00Z',{note:'备注 #'+i,why:'中文与换行\n',score:i%10+1,tag:'例子',read:true,star:i%2===0})
 await save((await days(0)).days[0])
 const json=files.get(backupName('2026-12-24'))
 const restore=pure+parser+";const M={},legacy='kdd-2026';"+html.slice(html.indexOf("$('file').onchange=async"),html.indexOf('let lang='))
 const els={file:{files:[new Blob([json])]},before:{},go:{},dialog:{close(){}}},cache=new Map()
 const noop=()=>{}
 new Function('$','byId','state','modal','put','resolveIds','dump','refresh','plan','say','storage','current',restore)(k=>els[k],byId,()=>({}),t=>assert.equal(t,'确认合并备份'),(d,m)=>cache.set(d,m),(_,m)=>m,noop,noop,noop,noop,true,null)
 await els.file.onchange();els.go.onclick()
 assert.equal(cache.size,1407)
 assert.equal(cache.get(papers[1406].d).note,'备注 #1406');assert.equal(cache.get(papers[1406].d).score,7)
})
test('automatic backup loop catches up after folder permission is restored and skips unchanged data',async()=>{
 const {add,request,files,folder}=fixture()
 const code=src('app/backup.js')
 const logic=code.slice(code.indexOf('function onSyncBackup()'),code.indexOf('if(backupSupported){'))
 const errors=code.slice(code.indexOf('const backupErrorText='),code.indexOf('function showBackup()'))
 let status='prompt',record={id:'xyz',folder,after:0}
 folder.queryPermission=async()=>status
 const prefs=async v=>v?(record={...v}):{...record}
 const fake=new Function('requestDesk','saveDay','backupPayload','byId','prefs',`
  const connected=true,problem='',conflicts=()=>[],showBackup=()=>{},navigator={},setTimeout=()=>1,clearTimeout=()=>{},backupMode={mode:'readwrite'};
  let backupHint='',backupError='',backupBusy=false,backupConfig={id:'xyz'},backupTimer,backupRepeat=false,backupNext=0;
  `+errors+logic+`
  return {runBackups,err:()=>backupError}
 `)(request,saveDay,backupPayload,byId,prefs)
 add('A',0,'2026-12-19T00:30Z',{score:3})
 const rev=add('A',0,'2026-12-21T01:00Z',{score:8})
 await fake.runBackups();assert.equal(files.size,0);assert.equal(record.after,0);assert.match(fake.err(),/授权/)
 status='granted';await fake.runBackups();assert.equal(files.size,2);assert.equal(record.after,rev)
 const when=record.written;await fake.runBackups();assert.equal(record.written,when)
})
