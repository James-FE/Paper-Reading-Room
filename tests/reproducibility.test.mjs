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
  const allowed=new Set('date types pdf code partial entries dependencies data dataScope compute needs barrier priority caution resource materials materialLink behavior recruit project'.split(' '))
  const source=url=>assert.match(url,/^https:\/\/(?:github\.com|arxiv\.org|osf\.io|huggingface\.co)\/[^?#@\s]+$/)
  for(const s of [...Object.values(cog),...Object.values(kdd)]){
    for(const key of Object.keys(s))assert.ok(allowed.has(key),key)
    for(const key of ['pdf','code','materialLink','resource','project'])if(s[key])source(s[key])
    for(const [,url] of s.data||[])if(url)source(url)
    if(s.priority)assert.ok(s.code&&!s.barrier&&!s.dataScope&&s.data.some(([,url])=>url))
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

test('CogSci review distinguishes examples, figure data, SEED variants and title evidence',()=>{
  const study=id=>facts['cogsci-2026']['escholarship:'+id]
  const example=study('7j3717dv'),figures=study('4v44r3hh')
  assert.ok(example.needs.includes('OpenAI API'))
  assert.match(example.barrier,/隐私/)
  assert.match(example.data[0][0],/3 个合成对话示例/)
  assert.equal(example.dataScope,'examples')
  assert.equal(figures.dataScope,'figures')
  for(const s of [example,figures]){
    assert.ok(s.code&&s.entries.length&&s.data[0][1])
    assert.ok(!s.priority)
  }
  for(const id of ['10f1c4jx','4th5p573','8pb423b0','5kg0z89r','0mq416k0']){
    assert.deepEqual(study(id).data,[[id==='0mq416k0'?'SEED-DV':'SEED-VIG',null]])
  }
  assert.ok(study('1q8735d3').types.includes('语言模型'))
  for(const id of ['3qr6901w','2606z9wx','8pb423b0']){
    assert.ok(!study(id).types?.includes('行为实验'))
  }
  assert.equal(Object.values(facts['cogsci-2026']).filter(s=>s.priority).length,8)
})
