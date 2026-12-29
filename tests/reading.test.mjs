import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import test from 'node:test'
import reading from '../scripts/catalog/reading/edition.mjs'
import {compile} from '../scripts/compile.mjs'
import {loadCatalog,digest} from '../scripts/catalog/load.mjs'

const catalog=loadCatalog()
const {papers}=catalog.collections.find(c=>c.collectionId===reading.collection)
const byId=new Map(papers.map(p=>[p.paperId,p.a]))
test('reading projection preserves every source byline and limits public facts',()=>{
 assert.equal(byId.size,390)
 assert.equal(digest(JSON.stringify([...byId])),reading.signature)
 assert.equal(Object.keys(reading.orgs).length,264)
 for(const [id,[name,country,...aliases]] of Object.entries(reading.orgs)){
  assert.match(id,/^I\d+$/)
  assert.ok(name&&!name.includes('@'))
  if(country)assert.match(country,/^[A-Z]{2}$/)
  for(const alias of aliases)assert.match(alias,/^[A-Z]{3,8}$/)
 }
 const bodies=new Set()
 for(const [pid,p] of Object.entries(reading.papers)){
  assert.ok(byId.has(pid))
  assert.ok(Object.keys(p).every(k=>['authors','sections'].includes(k)))
  if(p.authors)assert.equal(p.authors.length,byId.get(pid).split(';').length)
  for(const a of p.authors||[]){
   if(!a)continue
   assert.ok(Object.keys(a).every(k=>['work','grade','ids','profile','flags'].includes(k)))
   assert.match(a.work,/^W\d+$/)
   assert.match(a.grade,/^[ABC]$/)
   if(a.profile)assert.match(a.profile,/^A\d+$/)
   if(a.flags)assert.equal(a.profile,undefined)
   if(a.flags?.includes('conflict'))assert.deepEqual(a.ids,[])
   assert.equal(new Set(a.ids).size,a.ids.length)
   for(const id of a.ids)assert.ok(reading.orgs[id])
  }
  for(const s of p.sections||[]){
   assert.ok(Object.keys(s).every(k=>['kind','title','locator','url','work','version','hash','license','reason','translation'].includes(k)))
   assert.match(s.url,/^https:\/\/(?:escholarship\.org\/uc\/item\/[a-z0-9]+|arxiv\.org\/pdf\/\d{4}\.\d{4,5}(?:v\d+)?|openalex.org\/W\d+)$/)
   if(s.work)assert.match(s.work,/^W\d+$/)
   assert.ok(s.title.length<85)
   if(s.hash){
    assert.match(s.hash,/^[a-f0-9]{64}$/)
    assert.ok(['cc-by','https://creativecommons.org/licenses/by/4.0/'].includes(s.license))
    assert.ok(['preprint','conference'].includes(s.version))
    bodies.add(s.hash)
   }else assert.ok(['quality','license'].includes(s.reason))
  }
 }
 assert.equal(bodies.size,48)
})
test('clean compile includes affiliations and chapter pointers only in the intended collection',()=>{
 const files=new Map()
 const worker=compile(catalog,(key,body)=>files.set(key,body))
 assert.ok(!worker.includes(Object.keys(reading.orgs)[0]+'"'))
 let count=0
 for(const [path,body] of files){
  assert.ok(!path.startsWith('/catalog/reading/'))
  if(!path.includes('/cogsci-2026/')){
   assert.doesNotMatch(body,/"(?:affiliations|institutions|sections)":/)
   continue
  }
  if(path.includes('/index/'))for(const row of JSON.parse(body)){
   assert.equal(row.a,byId.get(row.paperId))
   assert.deepEqual(row.affiliations,reading.papers[row.paperId]?.authors)
   assert.equal(row.sections,undefined)
   count++
  }
  if(path.includes('/detail/'))for(const row of JSON.parse(body)){
   assert.deepEqual(row.sections,reading.papers[row.id]?.sections)
  }
 }
 assert.equal(count,390)
 assert.throws(()=>compile(catalog,()=>{},{...reading,signature:'bad'}),/byline/)
})

test('ambiguous evidence is excluded and damaged chapters only link to the source',()=>{
 const paper=id=>reading.papers['escholarship:'+id]
 for(const [id,n] of Object.entries({'9t5273rg':1,'76b263jz':1,'3vt6798v':2,'7d11b88v':1,'7zm6k2w9':1,'13p870wk':1})){
  const pending=paper(id).authors.filter(a=>a?.flags?.includes('pending'))
  assert.equal(pending.length,n)
  assert.ok(pending.every(a=>a.ids.length===0))
 }
 assert.ok(paper('3gb229c4').authors.some(a=>new Set(a?.ids.map(k=>reading.orgs[k][1])).size>1))
 for(const id of ['5pw217p8','8f65w258']){
  const intro=paper(id).sections.find(s=>s.kind==='intro')
  assert.equal(intro.reason,'quality')
  assert.equal(intro.hash,undefined)
 }
 for(const id of ['0jx5312x','7f11k64k','984359tn','1g35z257','5rq5s10c']){
  assert.ok(paper(id).sections.find(s=>s.kind==='conclusion')?.hash)
 }
})

test('a clean CI build cannot pass as a complete private release',async()=>{
 const {spawnSync}=await import('node:child_process')
 const verify=(...args)=>spawnSync(process.execPath,['scripts/catalog/reading/stage.mjs','--verify','dist/assets',...args],{encoding:'utf8'})
 const missing=verify()
 assert.notEqual(missing.status,0)
 assert.match(missing.stderr,/ENOENT.*reading/)
 const wrong=verify('--previous','0'.repeat(64))
 assert.notEqual(wrong.status,0)
 assert.match(wrong.stderr,/Previous catalog does not match/)
})

test('private translations require verified section and paragraph identities',async()=>{
 const {checkTranslation}=await import('../scripts/catalog/reading/edition.mjs')
 const plain=(await import('../app/reading-index.js')).default
 const pointers=(await import('../app/translation-index.js')).default
 const available=new Set()
 for(const [paperId,p] of Object.entries(reading.papers)){
  assert.deepEqual(p.sections?.map(({translation,...s})=>s),plain.papers[paperId].sections)
  for(const section of p.sections||[])if(section.translation)available.add(section.hash)
 }
 assert.deepEqual(available,new Set(Object.keys(pointers)))
 const body={id:'p/intro',paperId:'p',paragraphs:['Hello.','Hello.']}
 const source=digest(JSON.stringify(body))
 const zh={id:body.id,paperId:'p',source,paragraphs:{[digest('Hello.')+'-2']:'你好。'}}
 checkTranslation(body,source,zh)
 for(const bad of [{paperId:'q'},{id:'p/conclusion'},{source:'wrong'},{paragraphs:{bad:'错位'}},{paragraphs:{}}])
  assert.throws(()=>checkTranslation(body,source,{...zh,...bad}))
})

test('offline HY-MT scenarios with mocked inference',()=>{
 const result=spawnSync(process.platform==='win32'?'python':'python3',['-B','-X','utf8','scripts/catalog/reading/test_translate.py'],{encoding:'utf8'})
 assert.equal(result.status,0,result.stderr)
})
