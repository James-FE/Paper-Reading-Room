import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {facts,checked} from '../app/research-facts.js'
import {loadCatalog,encode} from '../scripts/catalog/load.mjs'

test('research facts cover only CogSci 2026 and KDD tf, with public, scoped evidence',()=>{
  const cog=facts['cogsci-2026'],kdd=facts['kdd-2026']
  const {collections}=loadCatalog()
  const collection=id=>collections.find(c=>c.collectionId===id)
  assert.deepEqual(Object.keys(facts),['cogsci-2026','kdd-2026'])
  assert.deepEqual(new Set(Object.keys(cog)),new Set(collection('cogsci-2026').papers.map(p=>p.paperId)))
  const {entries}=collection('kdd-2026').guideData
  assert.deepEqual(Object.keys(kdd).sort(),Object.keys(entries).filter(k=>entries[k].subjects.includes('tf')).sort())
  assert.equal(Object.keys(cog).length,390)
  assert.equal(Object.keys(kdd).length,84)
  const allowed=new Set('date types pdf code partial entries dependencies data compute needs barrier priority caution resource materials materialLink behavior recruit project'.split(' '))
  const source=url=>assert.match(url,/^https:\/\/(?:github\.com|arxiv\.org|osf\.io|huggingface\.co)\/[^?#@\s]+$/)
  for(const s of [...Object.values(cog),...Object.values(kdd)]){
    for(const key of Object.keys(s))assert.ok(allowed.has(key),key)
    for(const key of ['pdf','code','materialLink','resource','project'])if(s[key])source(s[key])
    for(const [,url] of s.data||[])if(url)source(url)
    if(s.priority)assert.ok(s.code&&!s.barrier&&s.data.some(([,url])=>url))
    if(s.materialLink)assert.ok(s.materials.length)
  }
  assert.doesNotMatch(JSON.stringify(facts),/view_only|token=|@|[A-Z]:\\|PAPER_TOOLKIT_HOME/i)
})

test('built Worker includes the exact reviewed projection, without a runtime research directory',()=>{
  const worker=readFileSync('dist/server/index.js','utf8')
  const script='const researchFacts='+encode(facts)+',researchDate='+encode(checked)
  assert.ok(worker.includes(JSON.stringify(script).slice(1,-1)))
  assert.ok(!worker.includes('PAPER_TOOLKIT_HOME'))
})
