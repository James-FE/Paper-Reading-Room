import assert from 'node:assert/strict'
import test from 'node:test'
import reading from '../app/reading-index.js'
import {compile} from '../scripts/compile.mjs'
import {loadCatalog,digest} from '../scripts/catalog/load.mjs'

const catalog=loadCatalog()
const {papers}=catalog.collections.find(c=>c.collectionId===reading.collection)
const byId=new Map(papers.map(p=>[p.paperId,p.a]))
test('reading projection preserves every source byline and limits public facts',()=>{
 assert.equal(byId.size,390)
 assert.equal(digest(JSON.stringify([...byId])),reading.signature)
 assert.equal(Object.keys(reading.orgs).length,275)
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
   assert.ok(Object.keys(s).every(k=>['kind','title','locator','url','work','version','hash','license','reason'].includes(k)))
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
 assert.equal(bodies.size,50)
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
