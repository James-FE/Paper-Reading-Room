import { readFileSync } from 'node:fs'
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

test('CogSci bilingual guides cover each record and cite its own abstract',()=>{
  const {papers}=loadCatalog().collections.find(c=>c.collectionId==='cogsci-2026')
  for(const p of papers){
    for(const k of ['z','zh','q','g']) assert.match(p[k],/\p{Script=Han}/u,p.paperId+' '+k)
    assert.match(p.q,/？$/)
    assert.notEqual(p.q,p.g)
    assert.equal(new Set(p.ev).size,2)
    for(const excerpt of p.ev) assert(excerpt.trim() && p.b.includes(excerpt),p.paperId)
  }
  for(const k of ['zh','q','g']) assert.equal(new Set(papers.map(p=>p[k])).size,papers.length)
})

test('CogSci research directions cover all records independently of screening tiers',()=>{
  const c=loadCatalog().collections.find(c=>c.collectionId==='cogsci-2026')
  assert.deepEqual(c.subgroups.time,['forecast','biosignal','trajectory'])
  const leaves=Object.keys(c.tracks).filter(k=>!Object.hasOwn(c.subgroups,k)&&!['priority','possible'].includes(k))
  assert(c.papers.every(p=>p.subjects.length && p.subjects.every(k=>leaves.includes(k))))
  assert.equal(c.papers.filter(p=>p.subjects.includes('biosignal')).length,30)
})

test('every matched CogSci program number resolves to an individual session',()=>{
  const source=readFileSync('app/library.js','utf8')
  const parse=new Function(source.slice(source.indexOf('function programSlot('),source.indexOf('function setProgramSessions('))+';return programSlot')()
  const {papers}=loadCatalog().collections.find(c=>c.collectionId==='cogsci-2026')
  const seen=new Set(),groups=new Set()
  for(const p of papers){
    const slot=parse(p.program)
    if(p.c==='unknown'){assert.equal(slot,null);continue}
    assert.ok(slot,p.program)
    groups.add(slot.id)
    const key=slot.id+'/'+slot.order
    assert(!seen.has(key),key)
    seen.add(key)
  }
  assert.equal(seen.size,374)
  assert.deepEqual(parse('FT46.8'),{id:'FT.46',order:8})
  assert.equal(groups.size,74)
})

test('Chinese flash themes cover the handbook and every indexed flash session',()=>{
  const themes=new Function(readFileSync('app/cogsci-flash.js','utf8')+';return flashTopics')()
  assert.equal(Object.keys(themes).length,52)
  assert.equal(Object.values(themes).reduce((sum,g)=>sum+g.listed,0),436)
  const seen=new Map()
  for(const p of loadCatalog().collections.find(c=>c.collectionId==='cogsci-2026').papers){
    if(p.c!=='flash')continue
    const key='FT.'+p.program.match(/^FT\.?(\d+)/)[1]
    assert.match(themes[key].topic,/[一-龥]/)
    seen.set(key,(seen.get(key)||0)+1)
    assert.ok(seen.get(key)<=themes[key].listed)
  }
  assert.equal(seen.size,46)
})
