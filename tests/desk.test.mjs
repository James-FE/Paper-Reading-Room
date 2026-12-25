import {ASSETS} from '../scripts/local-assets.mjs'
import {loadCatalog,legacy} from '../scripts/catalog/load.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {localDB} from '../scripts/local-db.mjs'
import worker from '../dist/server/index.js'
const source=fs.readFileSync('./app/sync.js','utf8');
const {reconcile,editedRecord,commitAck,plain,pending}=new Function(source.split('// End pure record functions')[0]+';return {reconcile,editedRecord,commitAck,plain,pending}')()
const records=loadCatalog().collections.find(c=>c.collectionId===legacy).papers
const doi=records[0].d,env={ASSETS,DB:localDB()}
async function call(o,user='A',status=200,origin='same-origin'){
 let r=await worker.fetch(new Request('https://test.invalid/api/desk',{method:'POST',headers:{'x-desk':'3','content-type':'application/json','sec-fetch-site':origin,'oai-authenticated-user-id':user},body:JSON.stringify(o)}),env)
 assert.equal(r.status,status)
 return r.json()
}
const pull=(after=0,user='A')=>call({act:'pull',after},user)
const send=m=>({doi,rev:m._rev||0,m:plain(m)})
const push=(m,pos)=>call({act:'push',rows:[send(m)],pos})
test('reject anonymous, cross-origin, unknown paper and invalid rating',async()=>{
 await call({act:'pull',after:0},'',401)
 await call({act:'push'},'A',403,'cross-site')
 await call({act:'push',rows:[send({score:11})]},'A',400)
 await call({act:'push',rows:[{...send({}),doi:'not-in-list'}]},'A',400)
})
test('legacy import, account isolation, resume, offline merge, conflicting drafts and version recovery',async()=>{
 const legacy={why:'动机',time:1,score:8,read:true}
 const pos={doi,stamp:500,order:'rnd',seed:223,view:'unread'}
 const r1=await push(legacy,pos)
 assert.ok(r1.ack[0])
 const boot=await pull()
 assert.deepEqual(boot.pos,pos)
 assert.equal(boot.rows[0].m.why,'动机')
 assert.equal((await pull(0,'B')).rows.length,0)
 assert.equal((await pull(0,'B')).pos,null)
 assert.equal((await call({act:'history',doi},'B')).rows.length,0)
 const a=commitAck(legacy,send(legacy),r1.ack[0]), b=reconcile({},boot.rows[0])
 assert.deepEqual(a,b);assert.ok(!pending(b))
 const c=editedRecord(a,{note:'电脑 A',star:true}),d=editedRecord(b,{score:3})
 await push(c)
 assert.equal((await push(d)).ack[0],0)
 const dirty=reconcile(d,(await pull(a._rev)).rows[0])
 assert.ok(pending(dirty));assert.equal(dirty.note,'电脑 A');assert.ok(!dirty._conf)
 await push(dirty,{doi:records[1].d,stamp:200})
 const merged=await pull()
 assert.equal(merged.rows[0].m.score,3);assert.equal(merged.rows[0].m.star,true);assert.equal(merged.pos.doi,doi)
 const both=reconcile({},merged.rows[0])
 const left=editedRecord(both,{note:'新笔记甲'}),right=editedRecord(both,{note:'新笔记乙',why:'原因 B'})
 await push(left)
 assert.equal((await push(right)).ack[0],0)
 const conflict=reconcile(right,(await pull()).rows[0])
 assert.deepEqual(conflict._conf,['note']);assert.equal(conflict._base.note,'新笔记甲');assert.equal(conflict.note,'新笔记乙')
 assert.equal(conflict.why,'原因 B')
 const past=(await call({act:'history',doi})).rows
 assert.equal(past[0].m.note,'新笔记甲');assert.equal(past[1].m.note,'电脑 A')
 const imported=reconcile({why:'老电脑的不同理由',time:20,tag:'研究'},past[0])
 assert.equal(imported._conf[0],'why');assert.equal(imported.tag,'研究');assert.equal(imported.score,3)
})
test('editing during a save and explicit clearing',()=>{
 const m=editedRecord({}, {note:'a',score:8,star:true})
 const next=editedRecord(m,{note:'b'})
 const ack=commitAck(next,send(m),5)
 assert.ok(pending(ack));assert.equal(ack._base.note,'a')
 const out=editedRecord(ack,{note:'',score:null,star:false})
 const newer=reconcile(out,{rev:6,m:{...plain(m),read:true}})
 assert.equal(newer.score,null);assert.equal(newer.note,'');assert.equal(newer.star,false);assert.equal(newer.read,true)
 assert.ok(!newer._conf)
})
test('1,407 records paged with unique DOI and full unicode',async()=>{
 for(let i=0;i<records.length;i+=40){
  const rows=records.slice(i,i+40).map(p=>({...send({why:'中文，换行\n✓',score:1,read:true,time:1}),doi:p.d}))
  assert.ok((await call({act:'push',rows},'C')).ack.every(Boolean))
 }
 let n=0,seen=new Set()
 while(true){
  const d=await pull(n,'C');for(let row of d.rows){assert.equal(row.m.why,'中文，换行\n✓');seen.add(row.doi);n=row.rev}
  if(!d.more)break
 }
 assert.equal(seen.size,1407);assert.equal((await pull(n,'C')).rows.length,0)
})
test('two offline client queues: restart, reconnect, resume, merge and conflict',async()=>{
 const instance=store=>{
  const net={onLine:true},byId=new Map(records.map(p=>[p.d,p])),M={};
  for(const p of records)M[p.d]=JSON.parse(store.get(p.d)||'{}')
  const client=new Function('papers','byId','M','saveMap','navigator','fetch',`
   const legacy="kdd-2026",activeSet={collectionId:legacy},visibleIds=byId,collections=new Map([[legacy,{lookup:byId,ids:byId}]]),ensureCollection=async()=>{},activate=()=>{};
   const prefix='',localStorage={getItem:k=>saveMap.get(k)||null},store=(k,v)=>saveMap.set(k,JSON.stringify(v));
   const state=p=>M[p.d],storage=true,last=null,onSyncBackup=()=>{};
   const fake={selectedIndex:0,value:'',dataset:{},setAttribute(){},querySelector(){},classList:{contains(){return false}}};
   const $=()=>fake,keys=()=>{},saved=()=>{},mql={matches:false},clearAll=()=>{},views={lib:''},track={},side=()=>{},controls=()=>{},drawList=()=>{},rateUI=()=>{},chips=()=>{},filterChanged=false;
   let current=papers[0],kind='',tag='',view='lib',topic=null;
   function refresh(p){if(p)current=p}
   const setTimeout=()=>0,clearTimeout=()=>{};
   `+source.split("$('cloud').onclick")[0]+`
   restoring=false;
   return {state:()=>state(current),syncDesk,change:f=>changed(current,f),jump:i=>{current=papers[i];position(current)},status:()=>[current.d,problem,queued().length,conflicts().length]}
  `)
  return {net,...client(records,byId,M,store,net,(_url,init)=>worker.fetch(new Request('https://test.invalid/api/desk',{...init,headers:{...init.headers,'oai-authenticated-user-id':'D'}}),env))}
 }
 const l=new Map(),r=new Map()
 let a=instance(l),b=instance(r)
 await a.syncDesk();a.jump(80);a.change({note:'笔记',score:5});await a.syncDesk()
 await b.syncDesk();assert.deepEqual(b.status(),[records[80].d,'',0,0]);assert.equal(b.state().score,5)
 b.net.onLine=false;b.change({score:9});await b.syncDesk();assert.equal(b.status()[1],'离线')
 a.change({note:'笔记 II'});await a.syncDesk()
 b=instance(r);await b.syncDesk();await a.syncDesk()
 assert.equal(a.state().score,9);assert.equal(b.state().note,'笔记 II')
 a.change({why:'理由 1'});b.change({why:'理由 2'})
 await a.syncDesk();await b.syncDesk()
 assert.equal(b.status()[3],1);assert.equal(b.state().why,'理由 2');assert.equal(b.state()._base.why,'理由 1')
})
