// Offline capacity check. No writes to the tracked catalog, D1, or generated site.
import assert from 'node:assert/strict'
import {compile} from '../compile.mjs'
import {loadCatalog,legacy} from './load.mjs'
const {collections}=loadCatalog()
const sample=collections.find(c=>c.collectionId===legacy).papers
const total=100000
for(let year=2000;year<2025;year++){
 const collectionId='demo-'+year
 const ids=Array.from({length:total/25},(_,i)=>'synthetic:'+year+'-'+i)
 const papers=ids.map((id,i)=>{
  const {t,a,z,zh,b,q,g,ev,top}=sample[i%sample.length]
  return {paperId:id,t,a,z,zh,b,q,g,ev,top,url:'https://example.invalid/'+id}
 })
 collections.push({collectionId,venue:'Demo',year,version:'test',ids,papers,count:ids.length})
}
let files=0,bytes=0,largest=0,detailRows=0,firstLoad=0,details=0
const source=compile({collections},(key,text)=>{
 const n=Buffer.byteLength(text)
 files++;bytes+=n;largest=Math.max(largest,n)
 if(key.includes('/detail/'))detailRows+=JSON.parse(text).length
 if(key.includes('/directory/')||key.includes('/demo-2000/')&&(
   key.includes('/info/')||key.includes('/index/')||key.includes('/detail/')&&details++===0
 ))firstLoad+=n
})
const count=collections.reduce((sum,c)=>sum+c.count,0)
assert.equal(detailRows,count)
assert(!source.includes('synthetic:')&&Buffer.byteLength(source)<512*1024)
console.log({count,files,bytes,largest,workerBytes:Buffer.byteLength(source),firstLoad})
