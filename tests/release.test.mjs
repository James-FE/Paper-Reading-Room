import test from 'node:test'
import assert from 'node:assert/strict'
import { publicProblem } from '../scripts/check-public.mjs'
import desk from '../dist/server/index.js'

test('compiled reader includes 1407 distinct bilingual papers with both reading prompts', async () => {
  const response = await desk.fetch(new Request('https://example.invalid/'),{})
  assert.equal(response.status,200)
  const html = await response.text()
  assert.ok(!html.includes('/* CLOUD_CODE */') && !html.includes('/* CLOUD_STYLE */'))
  const {manifest,legacy}=JSON.parse(html.split('id="manifest" type="application/json">')[1].split('</script>')[0])
  const path=manifest.find(c=>c.collectionId===legacy).path
  const url='https://example.invalid'+path
  assert.equal((await desk.fetch(new Request(url),{})).status,401)
  const responseData=await desk.fetch(new Request(url,{headers:{'oai-authenticated-user-id':'local'}}),{})
  assert.equal(responseData.status,200)
  const data=await responseData.json()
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
