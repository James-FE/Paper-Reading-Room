import {chooseEdition} from './choose.mjs'
import { test,expect } from '@playwright/test'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {readFile} from 'node:fs/promises'
const start=async(seed=false)=>{
 const proc=fork('e2e/fixture-server.mjs',seed?['--seed']:[])
 const [{port}]=await once(proc,'message',{signal:AbortSignal.timeout(12000)})
 return {url:'http://127.0.0.1:'+port,stop:()=>proc.kill()}
}
const sync=p=>expect(p.locator('#cloudText')).toHaveText('已同步')
const choose=async(p,id)=>{await chooseEdition(p,id);await sync(p)}
const restore=async(p,obj)=>{
 await p.locator('#backup').click()
 await p.locator('#file').setInputFiles({name:'public-test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(obj))})
 await expect(p.locator('#modalTitle')).toHaveText('确认合并备份')
}
const download=async(p,selector)=>{
 await p.locator('#backup').click()
 const event=p.waitForEvent('download')
 await p.locator(selector).click()
 const json=JSON.parse(await readFile(await (await event).path(),'utf8'))
 await expect(p.locator('#manualDownload a')).toBeVisible()
 await p.locator('#close').click()
 return json
}
test('80 out-of-view rows, shared ID, same titles, per-set resume, global and scoped exports',async({page,browser})=>{
 test.setTimeout(90000)
 const a=await start(true),b=await start()
 try{
  await page.goto(a.url);await sync(page)
  await expect(page.locator('#venues .current button')).toHaveText(['20261,407','20252'])
  await expect(page.locator('#venues .current summary')).toContainText('2 届')
  await expect(page.locator('#memo')).toHaveValue('sample 80')
  await page.locator('#q').fill('10.1145/3770855.3817611');await sync(page)
  await choose(page,'fixture-2026')
  await expect(page.locator('#cycleBlock')).toBeHidden()
  await expect(page.locator('#count')).toHaveText('80 篇')
  await expect(page.locator('#memo')).toHaveValue('sample 0')
  await expect(page.locator('#paper .source')).toContainText('摘要来源')
  await expect(page.locator('#copy, #copydoi')).toHaveCount(0)
  await page.locator('[data-pt="9"]').click();await sync(page)
  await page.locator('#next').click()
  await expect(page.locator('#memo')).toHaveValue('sample 1')
  await expect(page.locator('[data-pt="6"]')).toHaveAttribute('aria-pressed','true')
  await choose(page,'kdd-2025')
  await expect(page.locator('#memo')).toHaveValue('sample 80')
  await page.locator('#next').click()
  await expect(page.locator('[data-pt="9"]')).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('#tags')).toHaveValue('tag')
  await page.locator('#stat').click()
  await expect(page.locator('#content')).toContainText('本届共 2 篇')
  await page.locator('#close').click();await sync(page)
  const second=await browser.newPage()
  try{
   await second.goto(a.url);await sync(second)
   await expect(second.locator('#collection')).toHaveText('KDD 2025')
   await expect(second.locator('#memo')).toHaveValue('sample 0')
   await choose(second,'fixture-2026')
   await expect(second.locator('#memo')).toHaveValue('sample 1')
   await choose(second,'kdd-2026')
   await expect(second.locator('#q')).toHaveValue('10.1145/3770855.3817611')
  }finally{await second.close()}
  const scoped=await download(page,'#dumpSet')
  expect(scoped.scope).toBe('kdd-2025');expect(scoped.entries).toHaveLength(2)
  const all=await download(page,'#dump')
  expect(all.entries).toHaveLength(81)
  expect(all.entries.find(e=>e.paperId==='openreview:fixture0')).toMatchObject({doi:null,score:9,collections:['kdd-2025','fixture-2026']})
  await page.goto(b.url);await sync(page);await restore(page,all)
  await page.locator('#go').click();await sync(page)
  await restore(page,all);await expect(page.locator('#content')).toContainText('新增或更新 0 篇')
  await page.locator('#close').click()
  await choose(page,'fixture-2026')
  await expect(page.locator('#memo')).toHaveValue('sample 0')
  expect((await download(page,'#dump')).entries).toEqual(all.entries)
 }finally{a.stop();b.stop()}
})
test('legacy offline cache and import survive a change of collection, unknown metadata retained',async({page})=>{
 const a=await start()
 try{
  const doi='10.1145/3770855.3817610'
  await page.addInitScript(id=>localStorage.setItem('kdd26.desk.v1:'+id,JSON.stringify({note:'old draft',score:4,time:1})),doi)
  await page.goto(a.url);await sync(page)
  await expect(page.locator('#memo')).toHaveValue('old draft')
  await choose(page,'fixture-2026')
  await restore(page,{format:'kdd26-desk-1',entries:[{doi,why:'legacy',note:'old draft',score:7,time:Date.now()}]})
  await page.locator('#go').click();await sync(page);await choose(page,'kdd-2025')
  await expect(page.locator('#why')).toHaveValue('legacy')
  const obj=await download(page,'#dump')
  obj.entries[0].paperId='openreview:unpublished'
  await restore(page,obj);await expect(page.locator('#content')).toContainText('缺少元数据')
  await page.locator('#go').click()
  await expect(page.locator('#cloudText')).toContainText('缺少元数据')
  expect((await download(page,'#dump')).entries.map(e=>e.paperId)).toContain('openreview:unpublished')
 }finally{a.stop()}
})
