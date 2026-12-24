import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
export const digest = text => createHash('sha256').update(text).digest('hex')
export const encode = value => JSON.stringify(value).replaceAll('<','\\u003c')
export const legacy = 'kdd-2026'
const read = path => readFileSync(new URL('../../catalog/'+path,import.meta.url),'utf8')
const slug = /^[a-z][a-z0-9-]*-\d{4}$/
const hash = /^[a-f0-9]{64}$/
const fields = 'd t k c a b s alt dup z zh verify q g ev infer top paperId doi url sourceUrl sourceName subjects program'.split(' ')
function only(obj,keys) {
  assert(obj && typeof obj==='object' && !Array.isArray(obj))
  assert(Object.keys(obj).every(k=>keys.includes(k)), 'Unrecognized catalog field')
}
function https(s) { assert(typeof s==='string' && new URL(s).protocol==='https:' && !new URL(s).username && !new URL(s).password) }
function strings(a) { assert(Array.isArray(a) && a.every(s=>typeof s==='string')) }
export function validatePaper(p) {
  only(p,fields)
  const id=p.paperId??p.d
  assert(typeof id==='string' && /^(10\.\d{4,9}\/|[a-z][a-z0-9-]*:)[^\s<>"\\]+$/.test(id))
  assert(!p.d || p.d===id)
  assert(typeof p.t==='string' && p.t.trim())
  for(const k of ['a','b','z','zh','q','g','alt','s','c','k','sourceName']) if(k in p) assert.equal(typeof p[k],'string')
  for(const k of ['dup','verify','infer']) if(k in p) assert.equal(typeof p[k],'boolean')
  if(p.ev) strings(p.ev)
  if(p.subjects){
    strings(p.subjects)
    assert(p.subjects.length && new Set(p.subjects).size===p.subjects.length)
  }
  if(p.program!==undefined)assert(typeof p.program==='string' && /^[A-Z0-9.-]*$/.test(p.program))
  if(p.top){assert.equal(p.top.length,2);p.top.forEach(strings)}
  if(p.doi!=null) assert(/^10\.\d{4,9}\/[^\s<>"]+$/.test(p.doi))
  if(!id.startsWith('10.')&&!p.doi) https(p.url)
  if(p.url) https(p.url)
  if(p.sourceUrl) https(p.sourceUrl)
  return id
}
function validateCollection(c){
  only(c,['collectionId','venue','year','source','asOf','scope','version','count','tracks','cycles','shards','notes','adapter','subgroups','programUrl'])
  assert(slug.test(c.collectionId)&&Number.isInteger(c.year)&&c.collectionId.endsWith('-'+c.year))
  for(const k of ['venue','scope','version','asOf']) assert(typeof c[k]==='string' && c[k].trim())
  assert(/^\d{4}-\d\d-\d\d$/.test(c.asOf))
  https(c.source)
  assert(Number.isSafeInteger(c.count)&&c.count>0)
  for(const dict of [c.tracks,c.cycles])for(const [k,v] of Object.entries(dict||{}))assert(/^[a-zA-Z0-9_-]+$/.test(k)&&typeof v==='string')
  if(c.notes)strings(c.notes)
  if(c.programUrl)https(c.programUrl)
  if(c.subgroups){
    const seen=new Set()
    for(const [key,keys] of Object.entries(c.subgroups)){
      assert(Object.hasOwn(c.tracks,key))
      strings(keys)
      assert(keys.length)
      for(const v of keys){
        assert(Object.hasOwn(c.tracks,v)&&!Object.hasOwn(c.subgroups,v)&&!seen.has(v))
        seen.add(v)
      }
    }
  }
  if(c.adapter)assert.equal(c.adapter,'kdd')
  assert(c.shards.length)
  c.shards.forEach((s,i)=>{
    only(s,['path','sha256','count'])
    assert.equal(s.path,c.collectionId+'/papers-'+String(i+1).padStart(3,'0')+'.json')
    assert(hash.test(s.sha256)&&Number.isSafeInteger(s.count)&&s.count>0)
  })
}
export function validateFile(path,text) {
  const value=JSON.parse(text)
  if(path==='catalog/manifest.json'){
    assert(Array.isArray(value)&&value.length)
    value.forEach(validateCollection)
  } else {
    assert(/^catalog\/[a-z][a-z0-9-]*-\d{4}\/papers-\d{3}\.json$/.test(path))
    assert(Array.isArray(value)&&value.length)
    value.forEach(validatePaper)
  }
  return value
}
export function loadCatalog(get=read) {
  const manifest=validateFile('catalog/manifest.json',get('manifest.json'))
  const collections=[], all=new Map(), aliases=new Map()
  for (const c of manifest) {
    assert(!collections.some(x=>x.collectionId===c.collectionId),'Duplicate collection')
    const papers=c.shards.flatMap(s=>{
      const text=get(s.path)
      assert.equal(digest(text),s.sha256,s.path)
      const rows=validateFile('catalog/'+s.path,text)
      assert.equal(rows.length,s.count)
      return rows
    })
    assert.equal(papers.length,c.count)
    const ids=papers.map(p=>{
      const id=validatePaper(p)
      if(c.subgroups){
        assert(p.subjects?.length)
        for(const k of p.subjects)assert(Object.hasOwn(c.tracks,k)&&!Object.hasOwn(c.subgroups,k))
      }
      if(p.k)assert(Object.hasOwn(c.tracks||{},p.k))
      if(p.c)assert(Object.hasOwn(c.cycles||{},p.c))
      const doi=p.doi??(id.startsWith('10.')?id:null)
      if(doi) {
        const key=doi.toLowerCase()
        assert(!aliases.has(key)||aliases.get(key)===id,'DOI alias requires review')
        aliases.set(key,id)
      }
      if(all.has(id))assert.equal(all.get(id).t,p.t,'Conflicting titles for one ID')
      else all.set(id,p)
      return id
    })
    assert.equal(new Set(ids).size,c.count)
    if(c.collectionId===legacy){
      assert.equal(c.count,1407)
      assert.equal(digest(encode(papers)),'41fff78fe3a416caf23bf8c7798f4149f1bc7870f6cfa96ae6bee49bd73944fa','KDD v1 raw mismatch')
      for(const [k,n] of Object.entries({rtp:785,ais:238,ads:185,dtb:182,bsi:17}))assert.equal(papers.filter(p=>p.k===k).length,n)
    }
    collections.push({...c,papers,ids})
  }
  assert(collections.some(c=>c.collectionId===legacy))
  return {collections,all}
}
