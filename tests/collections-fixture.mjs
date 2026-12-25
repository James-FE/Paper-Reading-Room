// Synthetic memberships are never loaded by either production build.
import { loadCatalog,digest,encode } from '../scripts/catalog/load.mjs'
import { readFileSync } from 'node:fs'
import { compile } from '../scripts/compile.mjs'
import { localDB } from '../scripts/local-db.mjs'
export const ids=Array.from({length:80},(_,i)=>'openreview:fixture'+i)
export const old='10.1145/3770855.3817610'
export function fixture(){
  const files=new Map(), read=path=>files.get(path)??readFileSync('catalog/'+path,'utf8')
  const manifest=JSON.parse(read('manifest.json')).slice(0,1)
  const shared=JSON.parse(read(manifest[0].shards[0].path))[0]
  function add(collectionId,venue,year,papers){
    const path=collectionId+'/papers-001.json',text=encode(papers)
    files.set(path,text)
    manifest.push({collectionId,venue,year,source:'https://example.invalid',version:'test',asOf:'2026-12-24',scope:'测试',count:papers.length,shards:[{path,count:papers.length,sha256:digest(text)}]})
  }
  const rows=ids.map((paperId,i)=>({paperId,t:i<2?'Same Title':'Synthetic '+i,url:'https://example.invalid/'+i,a:'Test',z:'测试 '+i}))
  add('kdd-2025','KDD',2025,[{...shared,k:'',c:''},rows[0]])
  add('fixture-2026','Fixture',2026,rows)
  files.set('manifest.json',JSON.stringify(manifest))
  return loadCatalog(read)
}
export async function server(){
  const assets=new Map()
  const source=compile(fixture(),(path,data)=>assets.set(path,data))
  const worker=(await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))).default
  const ASSETS={fetch(req){
    const data=assets.get(new URL(req.url).pathname)
    return new Response(data,{status:data?200:404})
  }}
  return {fetch:(req,env)=>worker.fetch(req,{...env,ASSETS})}
}
export function api(worker,DB=localDB()){
  return async (body,version='4',owner='sample',expected=200)=>{
    const res=await worker.fetch(new Request('https://example.invalid/api/desk',{method:'POST',headers:{'Content-Type':'application/json','X-Desk':version,'oai-authenticated-user-id':owner},body:JSON.stringify(body)}),{DB})
    if(res.status!==expected)throw Error('unexpected status '+res.status)
    return res.json()
  }
}
export async function seed(call){
  const row=(doi,i)=>({doi,rev:0,m:{time:i+1,why:'test',note:'sample '+i,tag:'tag',score:6,read:false,star:false}})
  for(const n of [0,40])await call({act:'push',rows:ids.slice(n,n+40).map((id,i)=>row(id,i+n))})
  await call({act:'push',rows:[row(old,80)]})
}
