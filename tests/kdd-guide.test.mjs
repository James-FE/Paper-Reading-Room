import test from 'node:test'
import assert from 'node:assert/strict'
import { loadCatalog,validateFile } from '../scripts/catalog/load.mjs'

const {guideData:g,papers}=loadCatalog().collections.find(c=>c.collectionId==='kdd-2026')
const entries=Object.values(g.entries)
test('KDD guide has complete DOI coverage with overlapping leaf topics and deduplicated parents',()=>{
  assert.equal(Object.keys(g.subgroups).length,10)
  assert.equal(Object.values(g.subgroups).flat().length,63)
  assert.equal(entries.length,1407)
  assert.equal(entries.filter(e=>e.subjects.some(s=>g.subgroups.time.includes(s))).length,294)
  assert.ok(g.subgroups.time.includes('tb'))
  assert.deepEqual(g.entries[papers[4].d].subjects,['tm','tf'])
  assert.equal(g.tracks.tb,'脑电与生理信号')
  assert.ok(papers.every(p=>!p.subjects&&g.entries[p.d].subjects.length))
})
test('KDD poster and talk schedules are separate, board numbers restart each night',()=>{
  assert.equal(entries.filter(e=>e.poster).length,1406)
  assert.equal(entries.filter(e=>e.talk).length,283)
  assert.equal(Object.keys(g.sessions).filter(id=>id.startsWith('o')).length,55)
  assert.equal(Object.keys(g.sessions).filter(id=>id.startsWith('p')).length,67)
  assert.deepEqual(entries.filter(e=>!e.poster&&!e.talk),[g.entries['10.1145/3770855.3819039']])
  const ts=g.entries[papers[4].d]
  assert.deepEqual(ts.poster,['p11-75',692])
  assert.deepEqual(ts.talk,['o11-75','16:20–16:40'])
  assert.equal(g.sessions[ts.talk[0]].room,'202A')
  assert.equal(entries.filter(e=>e.talk?.[0]===ts.talk[0]).length,6)
})
test('guide rejects invalid references, personal data, duplicate boards and out-of-slot talks',()=>{
  for(const update of [{subjects:['time']},{subjects:['tf','tf']},{note:'private'},{poster:['p11-75',692]},{poster:['o11-75',5]},{talk:['o11-75','08:00–08:20']}]){
    const copy=structuredClone(g)
    Object.assign(copy.entries[papers[0].d],update)
    assert.throws(()=>validateFile('catalog/kdd-2026/guide.json',JSON.stringify(copy)))
  }
})
