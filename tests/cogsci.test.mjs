import test from 'node:test'
import assert from 'node:assert/strict'
import { collect, mergeBatches, normalize, plain, screen } from '../scripts/catalog/cogsci.mjs'
const row={id:'ark:/13030/qtabcd1234',permalink:'https://escholarship.org/uc/item/abcd1234',
  status:'PUBLISHED',published:'2026-01-01',volume:'48',issue:'0',authors:{nodes:[{name:'Example'}],total:1},
  title:'<em>AI</em>&nbsp;agents',abstract:'<p>test</p>',keywords:[],rights:null}
test('CogSci identifiers, metadata, collisions and unknown length',()=>{
  const b={...row,id:'ark:/13030/qt1234abcd',permalink:'https://escholarship.org/uc/item/1234abcd'}
  const [r,s]=normalize([row,b],2)
  assert.equal(r.title,'AI agents')
  assert.equal(r.paperId,'escholarship:abcd1234')
  assert.notEqual(s.paperId,r.paperId)
  assert(r.titleCollision && s.titleCollision)
  assert.equal(r.lengthStatus,'待核实')
  assert.equal(plain('a &lt; b<br>c &#x3b1;'),'a < b c α')
  assert.notEqual(normalize([{...row,abstract:'new'}],1)[0].fingerprint,r.fingerprint)
})
test('CogSci rejects wrong issue, page gaps, mismatched links, duplicate IDs and incomplete authors',()=>{
  assert.throws(()=>normalize([row,row],2))
  assert.throws(()=>normalize([row],2))
  for (const patch of [{issue:'1'},{volume:'47'},{status:'WITHDRAWN'},{permalink:'https://example.invalid'},{authors:{nodes:[],total:1}}]){
    assert.throws(()=>normalize([{...row,...patch}],1))
  }
})
test('CogSci triage keeps ambiguous cognition separate and reports evidence',()=>{
  assert.equal(screen('Memory','Human recall',[]).tier,'未命中')
  assert.equal(screen('Reward','Reinforcement learning in humans',[]).tier,'边界复核')
  assert.equal(screen('Agency','', ['Artificial Intelligence']).tier,'可能相关')
  const s=screen('Planning with LLMs','',[])
  assert.equal(s.tier,'优先核对')
  assert.equal(s.hit[0].term,'LLMs')
})
test('Overlapping CogSci batches are idempotent and fail closed on source changes',()=>{
  const other={...row,volume:'47',published:'2025-04-01'}
  const got=mergeBatches([[row],[row,other]],1)
  assert.equal(got.records.length,1)
  assert.equal(got.counts['优先核对'],1)
  assert.throws(()=>mergeBatches([[row],[{...row,title:'Changed'}]],1),/Conflicting/)
  assert.throws(()=>mergeBatches([[row]],2),/coverage/)
})
test('CogSci uses an unfiltered cursor, ignores unrelated volumes and detects cursor loops',async()=>{
  const second={...row,id:'ark:/13030/qt1234abcd',permalink:'https://escholarship.org/uc/item/1234abcd'}
  let calls=0
  const data=await collect(async(name,q)=>{
    calls++
    if(name==='start') return [{total:2},{more:'abc',nodes:[row,{...row,volume:'47'}]}]
    assert.match(q,/items\(more:"abc"\)/)
    return [null,{more:'def',nodes:[second]}]
  })
  assert.equal(calls,2)
  assert.equal(data.records.length,2)
  await assert.rejects(collect(async()=>[{total:2},{more:'abc',nodes:[row]}]),/cursor/)
})

import {loadCatalog} from '../scripts/catalog/load.mjs'
test('CogSci subjects cover every ID and distinguish official slots from editorial topics',()=>{
  const c=loadCatalog().collections.find(c=>c.collectionId==='cogsci-2026')
  const ids=k=>new Set(c.papers.filter(p=>p.subjects.some(x=>c.subgroups[k].includes(x))).map(p=>p.paperId))
  assert.equal(c.papers.length,390)
  assert.equal(c.papers.filter(p=>p.program).length,374)
  assert.equal(c.papers.filter(p=>p.c==='unknown'&&!p.program).length,16)
  assert.equal(ids('games').size,25)
  assert.equal(ids('llm').size,166)
  assert.equal(ids('time').size,49)
  for(const p of c.papers){
    assert(p.subjects.length)
    assert(c.cycles[p.c])
    if(p.k==='games')assert(ids('games').has(p.paperId))
    if(p.c.startsWith('post'))assert.equal(p.c,'post'+p.program.split('-')[1])
    if(p.c.startsWith('talk'))assert.equal(p.c,'talk'+Number(p.program.split('.')[1]))
  }
  const first=c.papers[0]
  assert(ids('games').has(first.paperId)&&ids('llm').has(first.paperId))
  assert.equal(first.program,'T.12.4')
  assert(!ids('time').has(c.papers.find(p=>p.t.includes('temporal connectives')).paperId))
})
