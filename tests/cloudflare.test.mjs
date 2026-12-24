import test from 'node:test'
import assert from 'node:assert/strict'
import app from '../cloudflare/entry.mjs'
import {localDB} from '../scripts/local-db.mjs'
const ctx=email=>({access:{getIdentity:async()=>({email})}})
const get=()=>new Request('https://example.invalid/',{headers:{'oai-authenticated-user-id':'personal-v1'}})
test('owner-only adapter denies missing Access, impostors, errors and incomplete configuration',async()=>{
 const env={OWNER_EMAIL:'owner@example.invalid'}
 for(const c of [null,{},ctx('other@example.invalid'),ctx(null),{access:{getIdentity(){throw Error()}}}]){
  assert.equal((await app.fetch(get(),env,c)).status,403)
 }
 assert.equal((await app.fetch(get(),{},ctx(env.OWNER_EMAIL))).status,403)
 assert.equal((await app.fetch(get(),env,ctx('OWNER@example.invalid'))).status,200)
})
test('adapter replaces external ID and serves data only for the single personal D1 owner',async()=>{
 const env={OWNER_EMAIL:'owner@example.invalid',DB:localDB()}
 const post=(id,email)=>app.fetch(new Request('https://example.invalid/api/desk',{method:'POST',headers:{'x-desk':'3','Content-Type':'application/json','oai-authenticated-user-id':id},body:JSON.stringify({act:'pull',after:0})}),env,ctx(email))
 env.DB.prepare('INSERT INTO desk_position VALUES(?,?,?)').bind('personal-v1',1,'{"marker":123}').all()
 assert.equal((await post('other','someone@example.invalid')).status,403)
 const r=await post('other',env.OWNER_EMAIL)
 assert.equal((await r.json()).pos.marker,123)
})
