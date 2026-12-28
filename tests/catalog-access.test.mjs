import test from 'node:test'
import assert from 'node:assert/strict'
import {access,reader,deployments} from '../scripts/deploy/catalog-access.mjs'

import {checkSection,verifyAndSync} from '../scripts/deploy/catalog-sync.mjs'
import {digest} from '../scripts/catalog/load.mjs'

const origin='https://kdd2026-paper-desk.example.workers.dev'
const path='/catalog/directory/'+'a'.repeat(64)+'.json'
const fake='one.two.three'

test('Access uses cached session or one quiet login, without logging CLI output',async()=>{
 for(const cached of [true,false]){
  let valid=cached
  const stats={logins:0}
  const calls=[]
  const token=await access(origin,stats,async(_,args,{env})=>{
   assert(!env.GITHUB_TOKEN)
   calls.push(args[1])
   if(args[1]==='login'){
    assert(args.includes('--quiet'))
    valid=true
   }
   if(!valid)throw Error(fake)
   return {stdout:fake+'\n'}
  })
  assert(token===fake)
  assert.deepEqual(calls,cached?['token']:['token','login','token'])
  assert.equal(stats.logins,Number(!cached))
 }
 await assert.rejects(access(origin,{logins:0},async()=>{throw Error(fake)}),e=>!String(e).includes(fake))
})

test('Access rejects redirects, denials, missing resources and HTML, never follows foreign paths',async()=>{
 const stats={requests:0}
 for(const status of [200,302,401,403,404]){
  const get=reader(origin,fake,stats,async(url,opts)=>{
   assert.equal(url,origin+path)
   assert.equal(opts.redirect,'manual')
   assert(opts.headers['cf-access-token']===fake)
   return new Response(fake,{status,headers:{'Content-Type':'text/html',Location:'https://example.org'}})
  })
  await assert.rejects(get('//example.org'))
  await assert.rejects(get(path),e=>!String(e).includes(fake))
 }
 assert.equal(stats.requests,5)
 assert.throws(()=>reader(origin+'@example.org',fake,stats))
})

test('retry timeout and 429, stop on excessive Retry-After',async()=>{
 const stats={requests:0}
 const rate=seconds=>new Response(null,{status:429,headers:{'Retry-After':seconds}})
 const get=reader(origin,fake,stats,async()=>{
  if(stats.requests===1)throw new DOMException('timeout','TimeoutError')
  if(stats.requests===2)return rate('0')
  return Response.json([])
 })
 assert.equal((await get(path)).toString(),'[]')
 await assert.rejects(reader(origin,fake,stats,async()=>rate('300'))(path))
 assert.equal(stats.requests,4)
})

test('reject incorrect section identity and paragraph fingerprint',()=>{
 const part={id:'p/introduction',paperId:'p',paragraphs:['a','b'],fingerprint:digest('a\n\nb')}
 checkSection(part,'p','introduction')
 for(const change of [{id:'p/b'},{paperId:'q'},{paragraphs:['b','a']}])
  assert.throws(()=>checkSection({...part,...change},'p','introduction'))
})

test('read-only, change detection, failed writes and failed readback',async()=>{
 const directory=digest('index')
 const plan={directory,paths:new Set(['/catalog/directory/'+directory+'.json'])}
 let writes=0
 const store={read:async()=>null,write:async()=>{writes++}}
 const run=(live=async()=>directory,apply=true)=>verifyAndSync(plan,store,live,async()=>'index',apply)
 await run(undefined,false)
 let calls=0
 await assert.rejects(run(async()=>calls++?digest('changed'):directory),/Concurrent/)
 assert.equal(writes,0)
 await assert.rejects(run(),/Readback/)
 assert.equal(writes,1)
 store.write=async()=>{throw Error('refused')}
 await assert.rejects(run(),/refused/)
})

test('check both Workers, reject split traffic',async()=>{
 const run=percentage=>async()=>({stdout:JSON.stringify([{id:'deployment',versions:[{version_id:'version',percentage}]}])})
 assert.equal((await deployments(run(100))).length,2)
 await assert.rejects(deployments(run(50)))
})

test('stop dispatching after Access failure',async()=>{
 const directory=digest('x')
 const paths=new Set(Array.from({length:20},(_,i)=>'/catalog/'+i+'/'+directory+'.json'))
 paths.add('/catalog/directory/'+directory+'.json')
 let attempts=0
 await assert.rejects(verifyAndSync({directory,paths},{read:async()=>null},async()=>directory,async()=>{
  attempts++
  throw Error(fake)
 },true),e=>!String(e).includes(fake))
 assert.equal(attempts,4)
})
