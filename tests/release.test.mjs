import {ASSETS} from '../scripts/local-assets.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { publicProblem } from '../scripts/check-public.mjs'
import desk from '../dist/server/index.js'

test('compiled reader includes 1407 distinct bilingual papers with both reading prompts', async () => {
  const response = await desk.fetch(new Request('https://example.invalid/'),{})
  assert.equal(response.status,200)
  const html = await response.text()
  assert.ok(!html.includes('/* CLOUD_CODE */') && !html.includes('/* CLOUD_STYLE */'))
  const path=html.match(/<meta name="catalog" content="([^"]+)"/)[1]
  const url='https://example.invalid'
  assert.equal((await desk.fetch(new Request(url+path),{ASSETS})).status,401)
  const get=async path=>{
    const r=await desk.fetch(new Request(url+path,{headers:{'oai-authenticated-user-id':'local'}}),{ASSETS})
    assert.equal(r.status,200)
    return r.json()
  }
  const {manifest,legacy}=await get(path)
  const info=await get(manifest.find(c=>c.collectionId===legacy).path)
  const index=(await Promise.all(info.pages.map(get))).flat()
  const details=(await Promise.all(info.details.map(get))).flat()
  const data=index.map((p,i)=>{
    assert.equal(details[i].id,p.d)
    return {...p,...details[i]}
  })
  assert.equal(data.length,1407)
  assert.equal(new Set(data.map(p=>p.d)).size,data.length)
  for (const [i,p] of data.entries()) {
    for (const field of ['d','t','b','z','zh','q','g']) {
      assert.ok(typeof p[field] === 'string' && p[field].trim(), 'Missing '+field+' at '+i)
    }
  }
})

test('public file check flags private files, credentials and real hosting identifiers', () => {
  for (const path of ['.env.local','dir/.dev.vars','wrangler.json','private/notes.md','d1.sql','scores.csv','copy.db','备份.json','选题笔记.md']) {
    assert.ok(publicProblem(path,''),path)
  }
  assert.ok(publicProblem('settings.js','github_pat_'+'x'.repeat(50)))
  assert.ok(publicProblem('.openai/hosting.json','{"project_id":"real"}'))
  assert.ok(publicProblem('notes.txt',JSON.stringify({format:'kdd26-desk-1',entries:[]})))
  assert.equal(publicProblem('app/backup.js',''),undefined)
  assert.equal(publicProblem('drizzle/0001_example.sql','CREATE TABLE demo(v INTEGER);'),undefined)
})

import { allowedRemote } from '../scripts/sync.mjs'
test('local sync accepts only the intended HTTPS or SSH repository', () => {
  assert.ok(allowedRemote('git@github.com:James-FE/Paper-Reading-Room.git'))
  assert.ok(allowedRemote('https://github.com/James-FE/Paper-Reading-Room'))
  for (const url of ['https://other.example/James-FE/Paper-Reading-Room','https://github.com/James-FE/Paper-Reading-Room-extra','https://github.com/someone/Paper-Reading-Room','https://github.com/James-FE/Paper-Reading-Room\nother']) {
    assert.equal(allowedRemote(url),false)
  }
})

test('every static shard reproduces the source fields, order, search text and memberships',async()=>{
 const {loadCatalog,digest}=await import('../scripts/catalog/load.mjs')
 const {collections}=loadCatalog()
 const reading=(await import('../scripts/catalog/reading/edition.mjs')).default
 const source=(await import('node:fs')).readFileSync('dist/server/index.js','utf8')
 const html=await (await desk.fetch(new Request('https://example.invalid/'),{})).text()
 const read=async path=>{
  const body=await (await ASSETS.fetch(new Request('https://example.invalid'+path))).text()
  assert.ok(path.endsWith('/'+digest(body)+'.json'))
  return JSON.parse(body)
 }
 const {manifest,lookup}=await read(html.match(/name="catalog" content="([^"]+)"/)[1])
 const registry=new Map((await Promise.all(lookup.map(read))).flat().map(([id,t,doi,sets])=>[id,{t,doi,sets}]))
 assert.equal(manifest.length,collections.length)
 for(const [i,c] of collections.entries()){
  const m=await read(manifest[i].path)
  const edition=c.collectionId===reading.collection?reading:null
  assert.deepEqual(m.institutions,edition?.orgs)
  const rows=async keys=>(await Promise.all(keys.map(read))).flat()
  const index=await rows(m.pages),body=await rows(m.details),text=await rows(m.search)
  assert.equal(index.length,c.count)
  assert.equal(body.length,c.count)
  assert.equal(text.length,c.count)
  assert.ok(!source.includes(c.papers[0].t))
  c.papers.forEach((p,j)=>{
   const {sets,affiliations,...meta}=index[j],{id,sections,...extra}=body[j]
   assert.deepEqual(affiliations,edition?.papers[id]?.authors)
   assert.deepEqual(sections,edition?.papers[id]?.sections)
   assert.equal(id,c.ids[j])
   assert.deepEqual({...meta,...extra},{...p,...c.guideData?.entries[id]})
   assert.deepEqual(text[j],[id,p.b||'',p.zh||'',p.q||'',p.g||''])
   assert.ok(sets.includes(c.collectionId))
   assert.deepEqual(registry.get(id).sets,sets)
   assert.equal(registry.get(id).t,p.t)
  })
 }
})
