// Local operator only. A sync is a receipt for an already uploaded directory.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
import {access,reader,deployments} from './catalog-access.mjs'
import {checkTranslation} from '../catalog/reading/edition.mjs'
import {compile} from '../compile.mjs'
import {digest,loadCatalog} from '../catalog/load.mjs'

const key='CATALOG_DIRECTORY_SHA256'
const api='https://api.github.com/repos/James-FE/Paper-Reading-Room/environments/production/variables'
const isHash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const pathFor=sha=>'/catalog/directory/'+sha+'.json'

export function checkSection(part,id,kind){
 assert(part.paperId===id&&part.id===id+'/'+kind)
 assert(Array.isArray(part.paragraphs)&&part.paragraphs.every(p=>typeof p==='string'&&p.trim()))
 assert(part.paragraphs.length&&digest(part.paragraphs.join('\n\n'))===part.fingerprint)
}

export function inventory(root=join(process.env.CATALOG_DIST||'dist','assets')){
 const expected=new Map()
 const worker=compile(loadCatalog(),(k,v)=>expected.set(k,v))
 assert.equal(worker===fs.readFileSync(join(root,'..','server/index.js'),'utf8'),true,'Stale build')
 const directory=[...expected.keys()].find(k=>k.startsWith('/catalog/directory/')).split('/').pop().slice(0,64)
 const paths=new Set(),directories=[],reading=new Set(),translations=new Set()
 let size=0
 assert(!fs.lstatSync(root).isSymbolicLink())
 for(const file of fs.readdirSync(root,{recursive:true})){
  const name=join(root,file),stat=fs.lstatSync(name)
  assert(!stat.isSymbolicLink())
  if(stat.isDirectory())continue
  const path='/'+file.replaceAll('\\','/')
  assert(/^\/catalog\/(?:[a-z0-9-]+\/)+[a-f0-9]{64}\.json$/.test(path))
  const bytes=fs.readFileSync(name)
  assert(path.endsWith('/'+digest(bytes)+'.json'))
  size+=bytes.length
  paths.add(path)
  if(path.startsWith('/catalog/directory/'))directories.push(path)
  if(!path.includes('/detail/'))continue
  for(const row of JSON.parse(bytes))for(const s of row.sections||[]){
   if(!s.hash)continue
   assert(isHash(s.hash))
   const part=JSON.parse(fs.readFileSync(join(root,'catalog/reading',s.hash+'.json')))
   checkSection(part,row.id,s.kind)
   reading.add(s.hash)
   if(s.translation){
    assert(isHash(s.translation))
    const key='/catalog/reading/'+s.translation+'.json'
    checkTranslation(part,s.hash,JSON.parse(fs.readFileSync(join(root,key))))
    translations.add(s.translation)
    expected.set(key,null)
   }
   expected.set('/catalog/reading/'+s.hash+'.json',null)
  }
 }
 for(const path of expected.keys())assert(paths.has(path),'Missing catalog resource')
 // Follow retained editions too. members and legacy are Worker references
 // covered by compile above, not links from a directory JSON.
 const read=path=>{
  assert(paths.has(path),'Missing retained resource')
  return JSON.parse(fs.readFileSync(join(root,path)))
 }
 for(const index of directories){
  const {manifest,lookup,legacy}=read(index)
  assert(manifest.some(m=>m.collectionId===legacy))
  for(const path of lookup)assert(paths.has(path))
  for(const item of manifest){
   const info=read(item.path)
   const ids=info.pages.flatMap(read).map(p=>p.paperId??p.d)
   assert(ids.length===item.count&&new Set(ids).size===ids.length&&ids.every(Boolean))
   for(const rows of [info.details.flatMap(read).map(p=>p.id),info.search.flatMap(read).map(p=>p[0])])
    assert(rows.length===ids.length&&rows.every((id,i)=>id===ids[i]),'Paper index mismatch')
  }
 }
 assert([...paths].filter(p=>p.startsWith('/catalog/reading/')).length===reading.size+translations.size)
 return {directory,paths,size,reading:reading.size,translations:translations.size,directories:directories.sort().map(p=>p.slice(-69,-5))}
}

export function variableStore(token,request=fetch){
 assert(token,'Missing GitHub authorization')
 async function call(method,create=false,value){
  const response=await request(create?api:api+'/'+key,{
   method,redirect:'error',signal:AbortSignal.timeout(15000),
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/vnd.github+json'},
   body:value===undefined?undefined:JSON.stringify({name:key,value})
  })
  if(method==='GET'){
   if(response.status===404)return null
   assert(response.status===200,'Variable lookup refused')
   const item=await response.json()
   assert(item.name===key && isHash(item.value),'Invalid existing variable')
   return item.value
  }
  assert(response.status===(create?201:204),'Variable update not confirmed')
 }
 return {read:()=>call('GET'),write:(old,value)=>call(old===null?'POST':'PATCH',old===null,value)}
}

export async function verifyAndSync({directory,paths},store,live,get,apply=false){
 assert(isHash(directory)&&paths.has(pathFor(directory)))
 const old=await store.read()
 const active=await live()
 assert(isHash(active)&&paths.has(pathFor(active)),'Active directory not retained')
 assert(old===null||old===active||old===directory,'Another catalog transition is pending')
 const queue=paths.values()
 let failure
 async function worker(){
  while(!failure){
   const {value:path,done}=queue.next()
   if(done)return
   try{
    const bytes=await get(path)
    assert(path.endsWith('/'+digest(bytes)+'.json'),'Remote content mismatch')
   }catch{failure??=Error('Remote asset rejected '+path)}
  }
 }
 await Promise.all(Array.from({length:4},worker))
 if(failure)throw failure
 assert(await live()===active && await store.read()===old,'Concurrent change')
 if(old===directory)return 'Already synchronized'
 if(!apply)return 'Verified; sync required'
 await store.write(old,directory)
 assert(await store.read()===directory,'Readback failed')
 return 'Synchronized'
}

let phase='Local integrity'
async function main(){
 const start=Date.now()
 const {values:v}=parseArgs({options:{
  origin:{type:'string'},'dry-run':{type:'boolean'},verify:{type:'boolean'},sync:{type:'boolean'}
 }})
 assert([v.sync,v.verify,v['dry-run']].filter(Boolean).length<=1)
 const plan=inventory()
 const {paths,...summary}=plan
 console.log('Local integrity PASS',JSON.stringify({...summary,files:paths.size}))
 if(v['dry-run'])return

 const origin=v.origin??process.env.CATALOG_ORIGIN
 const stats={logins:0,requests:0,githubReads:0,writes:0}
 phase='GitHub authorization'
 const store=variableStore(process.env.GITHUB_TOKEN,(url,options)=>{
  if(options.method==='GET')stats.githubReads++
  else{
   assert(v.sync)
   stats.writes++
  }
  return fetch(url,options)
 })
 phase='Access login'
 const get=reader(origin,await access(origin,stats),stats)
 let baseline,active
 const live=async()=>{
  phase='Worker deployments'
  const snapshot=await deployments()
  if(baseline)assert.deepEqual(snapshot,baseline)
  baseline=snapshot
  phase='Active catalog'
  const html=(await get('/')).toString()
  const tags=[...html.matchAll(/<meta name="catalog" content="\/catalog\/directory\/([a-f0-9]{64})\.json">/g)]
  assert(tags.length===1)
  active=tags[0][1]
  phase='Catalog compatibility or GitHub variable'
  return active
 }
 phase='GitHub variable lookup'
 const result=await verifyAndSync(plan,store,live,async path=>{
  phase='Remote assets'
  return get(path)
 },v.sync)
 console.log(JSON.stringify({active,versions:baseline.map(([,id])=>id.slice(0,8)),
  verified:paths.size,reading:plan.reading,translations:plan.translations,variable:result,...stats,elapsedMs:Date.now()-start}))
}
if(import.meta.main)main().catch(error=>{
 if(/^Remote asset rejected \/catalog\/[a-z0-9\/-]+\.json$/.test(error.message))phase=error.message
 console.error(phase+' failed. Check login, versions, assets and variable readback before retrying.')
 process.exitCode=1
})
