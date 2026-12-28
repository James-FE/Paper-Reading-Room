// Local operator only. A sync is a receipt for an already uploaded directory.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
import {compile} from '../compile.mjs'
import {digest,loadCatalog} from '../catalog/load.mjs'

const key='CATALOG_DIRECTORY_SHA256'
const api='https://api.github.com/repos/James-FE/Paper-Reading-Room/environments/production/variables'
const isHash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const pathFor=sha=>'/catalog/directory/'+sha+'.json'

export function inventory(root='dist/assets'){
 const expected=new Map()
 const worker=compile(loadCatalog(),(k,v)=>expected.set(k,v))
 assert.equal(worker===fs.readFileSync('dist/server/index.js','utf8'),true,'Stale build')
 const directory=[...expected.keys()].find(k=>k.startsWith('/catalog/directory/')).split('/').pop().slice(0,64)
 const paths=new Set()
 for(const file of fs.readdirSync(root,{recursive:true})){
  const name=join(root,file),stat=fs.lstatSync(name)
  assert(!stat.isSymbolicLink())
  if(stat.isDirectory())continue
  const path='/'+file.replaceAll('\\','/')
  assert(/^\/catalog\/(?:[a-z0-9-]+\/)+[a-f0-9]{64}\.json$/.test(path))
  const bytes=fs.readFileSync(name)
  assert(path.endsWith('/'+digest(bytes)+'.json'))
  paths.add(path)
  if(!path.includes('/detail/'))continue
  for(const row of JSON.parse(bytes))for(const s of row.sections||[]){
   if(!s.hash)continue
   assert(isHash(s.hash))
   const part=JSON.parse(fs.readFileSync(join(root,'catalog/reading',s.hash+'.json')))
   assert(part.paperId===row.id && part.id===row.id+'/'+s.kind)
   assert(part.paragraphs.length && digest(part.paragraphs.join('\n\n'))===part.fingerprint)
   expected.set('/catalog/reading/'+s.hash+'.json',null)
  }
 }
 for(const path of expected.keys())assert(paths.has(path),'Missing catalog resource')
 return {directory,paths}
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
 for(const path of paths){
  const bytes=await get(path)
  assert(path.endsWith('/'+digest(bytes)+'.json'),'Remote content mismatch')
 }
 assert(await live()===active && await store.read()===old,'Concurrent change')
 if(old===directory)return 'Already synchronized'
 if(!apply)return 'Verified; sync required'
 await store.write(old,directory)
 assert(await store.read()===directory,'Readback failed')
 return 'Synchronized'
}

async function main(){
 const {values:v}=parseArgs({options:{origin:{type:'string'},'dry-run':{type:'boolean'},sync:{type:'boolean'}}})
 const plan=inventory()
 console.log('Expected',plan.directory,'files',plan.paths.size)
 if(v['dry-run']){assert(!v.sync);return}
 assert(/^https:\/\/kdd2026-paper-desk\.[a-z0-9-]+\.workers\.dev$/.test(v.origin),'Specify the trusted main origin')
 const store=variableStore(process.env.GITHUB_TOKEN)
 const {chromium}=await import('playwright')
 const browser=await chromium.launch({headless:false,env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(TOKEN|SECRET|PASSWORD|API_KEY|SITE_SETTINGS)/i.test(k)))})
 try{
  const context=await browser.newContext()
  const page=await context.newPage()
  // Authenticate on a resource, never open the reader or sync personal records.
  const login=v.origin+pathFor(plan.directory)
  await page.goto(login)
  await page.waitForURL(login,{timeout:180000})
  const get=async path=>{
   const res=await context.request.get(v.origin+path,{maxRedirects:0,timeout:20000})
   try{assert(res.status()===200,'Access or resource check failed');return await res.body()}
   finally{await res.dispose()}
  }
  const live=async()=>{
   const html=(await get('/')).toString()
   const tags=[...html.matchAll(/<meta name="catalog" content="\/catalog\/directory\/([a-f0-9]{64})\.json">/g)]
   assert(tags.length===1)
   return tags[0][1]
  }
  console.log(await verifyAndSync(plan,store,live,get,v.sync))
 }finally{await browser.close()}
}
if(import.meta.main)main().catch(()=>{
 console.error('Verification or sync incomplete. Check login, assets, variable and readback before retrying.')
 process.exitCode=1
})
