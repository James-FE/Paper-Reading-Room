import {ASSETS} from '../scripts/local-assets.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import service from '../cloudflare/catalog.mjs'
import app from '../cloudflare/entry.mjs'
import {localDB} from '../scripts/local-db.mjs'
const ctx=email=>({access:{getIdentity:async()=>({email})}})
const get=()=>new Request('https://example.invalid/',{headers:{'oai-authenticated-user-id':'personal-v1'}})
test('owner-only adapter denies missing Access, impostors, errors and incomplete configuration',async()=>{
 const env={ASSETS,OWNER_EMAIL:'owner@example.invalid'}
 for(const c of [null,{},ctx('other@example.invalid'),ctx(null),{access:{getIdentity(){throw Error()}}}]){
  assert.equal((await app.fetch(get(),env,c)).status,403)
 }
 assert.equal((await app.fetch(get(),{},ctx(env.OWNER_EMAIL))).status,403)
 assert.equal((await app.fetch(get(),env,ctx('OWNER@example.invalid'))).status,200)
})
test('adapter replaces external ID and serves data only for the single personal D1 owner',async()=>{
 const env={ASSETS,OWNER_EMAIL:'owner@example.invalid',DB:localDB()}
 const post=(id,email)=>app.fetch(new Request('https://example.invalid/api/desk',{method:'POST',headers:{'x-desk':'3','Content-Type':'application/json','oai-authenticated-user-id':id},body:JSON.stringify({act:'pull',after:0})}),env,ctx(email))
 env.DB.prepare('INSERT INTO desk_position VALUES(?,?,?)').bind('personal-v1',1,'{"marker":123}').all()
 assert.equal((await post('other','someone@example.invalid')).status,403)
 const r=await post('other',env.OWNER_EMAIL)
 assert.equal((await r.json()).pos.marker,123)
})

test('real static catalog requires owner identity, even for a known hash and forged identity',async()=>{
 const env={ASSETS:{fetch:req=>service.fetch(req,{FILES:ASSETS})},OWNER_EMAIL:'owner@example.invalid'}
 const shell=await (await app.fetch(get(),env,ctx(env.OWNER_EMAIL))).text()
 const path=shell.match(/name="catalog" content="([^"]+)"/)[1]
 const req=()=>new Request('https://example.invalid'+path,{headers:{'oai-authenticated-user-id':'personal-v1'}})
 for(const c of [{},ctx('other@example.invalid')])assert.equal((await app.fetch(req(),env,c)).status,403)
 const res=await app.fetch(req(),env,ctx(env.OWNER_EMAIL))
 assert.equal(res.status,200)
 assert.match(res.headers.get('Cache-Control'),/private/)
 assert.ok((await res.json()).manifest.length>=2)
 const config=JSON.parse((await import('node:fs')).readFileSync('cloudflare/wrangler.example.json'))
 const catalog=JSON.parse((await import('node:fs')).readFileSync('cloudflare/catalog.jsonc'))
 assert.equal(config.assets,undefined)
 assert.deepEqual(config.services,[{binding:'ASSETS',service:catalog.name}])
 assert.equal(catalog.workers_dev,false)
 assert.equal(catalog.preview_urls,false)
 assert.equal(catalog.routes,undefined)
 assert.equal(catalog.assets.run_worker_first,true)
 assert.equal(catalog.assets.directory,'../dist/assets')
 assert.equal(catalog.assets.binding,'FILES')
 for(const path of ['/api/desk','/catalog/unknown.json','/']){
  assert.equal((await env.ASSETS.fetch(new Request('https://example.invalid'+path))).status,404)
 }
})
