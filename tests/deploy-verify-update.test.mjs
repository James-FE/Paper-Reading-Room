import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyAccess, verifyData } from '../scripts/deploy/verify-update.mjs'

const domain = 'reader.example.invalid'
const accessOrigin = 'https://login.example.invalid'
const login = accessOrigin+'/cdn-cgi/access/login/'+domain
const directory = 'a'.repeat(64), hash = 'b'.repeat(64)
const index = 'catalog/directory/'+directory+'.json', resource = 'catalog/example/index/'+hash+'.json'
const registration = {domain,accessOrigin,directory}
const plan = {assets:[[resource,hash],[index,directory]]}
const denied = {status:403,body:'Access denied'}
const redirect = {status:302,location:login,body:''}

test('P04 anonymous checks use actual manifest paths, no credentials and manual redirects', async () => {
  const calls = []
  const io = { async anonymous(path,options) {
    calls.push([path,options])
    return calls.length % 2 ? redirect : denied
  }}
  assert.equal(await verifyAccess(plan,registration,io),'PROTECTED')
  assert.deepEqual(calls,['/','/api/desk','/'+index,'/'+resource].map(path =>
    [path,{credentials:'omit',redirect:'manual'}]))
})

test('P04 reject arbitrary redirects, private bodies, missing files, timeouts and missing probes', async () => {
  for (const response of [
    {status:404,body:''},{status:200,body:'private-marker'},{status:403,body:'private-marker'},
    {...redirect,body:'private-marker'},{...redirect,location:login+'.other'},
    {...redirect,location:'https://other.invalid/cdn-cgi/access/login/'+domain},
    {...redirect,location:login+'?redirect=https://other.invalid'},
    {...redirect,redirected:true},{status:401},null
  ]) for (const path of ['/','/api/desk','/'+index,'/'+resource]) {
    const io = {anonymous(p) { return p === path ? response : denied }}
    assert.equal(await verifyAccess(plan,registration,io),'UNVERIFIED')
  }
  const io = {anonymous() { throw Error('private-marker') }}
  assert.equal(await verifyAccess(plan,registration,io),'UNVERIFIED')
  for (const assets of [[],[[index,directory]],[[resource,hash]]])
    assert.equal(await verifyAccess({assets},registration,{anonymous:()=>denied}),'UNVERIFIED')
})

function records() {
  return {complete:true,counts:{desk_history:1,desk_position:1,desk_collection_position:0},
    desk_history:[{rev:1,owner:'sample',doi:'paper',saved:1,body:JSON.stringify({
      note:'private-marker',score:5,read:true,star:false,time:1,tag:'',why:'test'
    })}],
    desk_position:[{owner:'sample',stamp:4,body:'{"doi":"paper","stamp":4}'}],
    desk_collection_position:[]}
}

test('P05 compare against the retained baseline, never infer success from missing evidence', async () => {
  const before = records()
  const after = records()
  const io = {
    mark:()=>({bookmark:'marker',counts:after.counts}),
    page:(_,table,offset)=>({bookmark:'marker',offset,done:true,rows:after[table]})
  }
  const check = baseline => verifyData(baseline,io,'fixture')
  assert.equal(await check(undefined),'UNVERIFIABLE')
  assert.equal(await check(before),'MATCH')
  after.desk_position[0] = {owner:'sample',stamp:3,body:'{"doi":"paper","stamp":3}'}
  assert.equal(await check(before),'POSITION_CHANGED')
  after.desk_position[0] = {owner:'sample',stamp:5,body:'{"doi":"other","stamp":5}'}
  assert.equal(await check(before),'POSITION_CHANGED')
  after.desk_position = records().desk_position
  after.desk_history.push({...after.desk_history[0],rev:2})
  after.counts.desk_history++
  assert.equal(await check(before),'APPENDED')
  after.desk_history[0].body = after.desk_history[0].body.replace('private-marker','changed')
  assert.equal(await check(before),'HISTORY_CHANGED')
  io.page = () => { throw Error('private-marker') }
  assert.equal(await check(before),'READ_FAILED')
  assert.deepEqual(before,records())
})
