import { test as base, expect } from '@playwright/test'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'

// No production URL, persisted session, or mocked API. Every test owns its Worker and SQLite process.
const test = base.extend({
  baseURL: async ({}, use) => {
    const child = fork('scripts/dev.mjs', ['--port', '0'])
    try {
      const [{port}] = await once(child, 'message', { signal: AbortSignal.timeout(10_000) })
      await use('http://127.0.0.1:' + port)
    } finally {
      child.kill()
    }
  },
  browserErrors: [async ({ page }, use) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await use()
    expect(errors).toEqual([])
  }, { auto: true }]
})

const doi = '10.1145/3770855.3817610'
const score = (page, n) => page.locator('[data-pt="' + n + '"]')
const synced = page => expect(page.locator('#cloudText')).toHaveText('已同步')
const open = async page => {
  await page.goto('/')
  await synced(page)
}
const findPaper = async page => {
  await page.locator('#q').fill(doi)
  await expect(page.locator('#count')).toHaveText('1 篇')
  await expect(page.locator('#paper .source')).toContainText(doi)
}
const why = '是否能把这个问题推广到其他系统？'
const memo = '验证跨域结果\n保留符号 < > & 和中文'
async function annotate(page) {
  await score(page, 9).click()
  await page.locator('#write').click()
  await page.getByLabel('兴趣理由', {exact: true}).fill(why)
  await page.locator('#oldtitle').click()
  await page.locator('#memo').fill(memo)
  await page.locator('#tags').fill('泛化')
  await page.locator('#done').click()
  await page.locator('#star').click()
  await page.locator('#read').click()
  await synced(page)
}
async function assertRecord(page) {
  await expect(page.locator('#paper .source')).toContainText(doi)
  await expect(score(page,9)).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('#why')).toHaveValue(why)
  await expect(page.locator('#memo')).toHaveValue(memo)
  await expect(page.locator('#tags')).toHaveValue('泛化')
  await expect(page.locator('#read')).toHaveText('已读')
  await expect(page.locator('#star')).toHaveText('已收藏')
}

test('search, language switching, reading prompts and keyboard navigation', async ({page}) => {
  await open(page)
  await expect(page.locator('#count')).toHaveText('1,407 篇')
  await findPaper(page)
  const title = page.locator('#paper h1')
  await expect(title).toContainText('缓解异常幻觉')
  await expect(page.locator('#guide h3')).toHaveCount(2)
  await page.locator('[data-lang=en]').click()
  await expect(title).toContainText('Mitigating Anomaly Hallucinat')
  await expect(page.locator('#paper .abstract p[lang=en]')).toBeVisible()
  await expect(page.locator('#paper .abstract .zh')).toHaveCount(0)
  await page.locator('[data-lang=both]').click()
  await expect(page.locator('#paper .abstract .zh')).toBeVisible()
  await expect(page.locator('#paper .abstract p[lang=en]')).toBeVisible()
  await page.locator('#reset').click()
  await expect(page.locator('#count')).toHaveText('1,407 篇')
  const first = await title.textContent()
  await title.click()
  await page.keyboard.press('j')
  await expect(title).not.toHaveText(first)
  await page.keyboard.press('k')
  await expect(title).toHaveText(first)
})

test('rating, reason, notes, tags, read and favorite survive reload and resume on a second device', async ({ page, browser, baseURL }) => {
  await open(page)
  await findPaper(page)
  await annotate(page)
  await page.reload()
  await synced(page)
  await assertRecord(page)
  const second = await browser.newPage({baseURL})
  try {
    await open(second)
    await expect(second.locator('#q')).toHaveValue(doi)
    await assertRecord(second)
    await second.locator('#reset').click()
    await second.locator('#rating').selectOption('v9')
    await expect(second.locator('#count')).toHaveText('1 篇')
    await assertRecord(second)
  } finally { await second.close() }
})

test('offline edits merge with a different field changed on another device', async ({page, browser, baseURL}) => {
  await open(page)
  await findPaper(page)
  await score(page, 5).click()
  await synced(page)
  const second = await browser.newPage({baseURL})
  try {
    await open(second)
    await expect(score(second,5)).toHaveAttribute('aria-pressed','true')
    await page.context().setOffline(true)
    await expect(page.locator('#cloudText')).toHaveText('离线')
    await score(page, 8).click()
    await expect(page.locator('#saved')).toContainText('待同步')
    await second.locator('#write').click()
    await second.locator('#why').fill(why)
    await synced(second)
    await page.context().setOffline(false)
    await synced(page)
    await expect(page.locator('#why')).toHaveValue(why)
    await second.reload()
    await synced(second)
    await expect(score(second,8)).toHaveAttribute('aria-pressed','true')
    await expect(second.locator('#why')).toHaveValue(why)
  } finally { await second.close() }
})

test('download JSON and restore all fields into a second empty database', async ({page, browser}) => {
  await open(page)
  await findPaper(page)
  await annotate(page)
  await page.locator('#backup').click()
  const downloaded = page.waitForEvent('download')
  await page.locator('#dump').click()
  const file = await (await downloaded).path()
  const json = JSON.parse(await readFile(file,'utf8'))
  expect(json.format).toBe('reading-room-2')
  expect(json.scope).toBe('all')
  expect(json.entries).toMatchObject([{doi,why,note:memo,tag:'泛化',score:9,star:true,read:true}])
  const target = fork('scripts/dev.mjs', ['--port', '0'])
  try {
    const [{port}] = await once(target, 'message', {signal: AbortSignal.timeout(10_000)})
    const other = await browser.newPage({baseURL:'http://127.0.0.1:'+port})
    try {
      await open(other)
      await findPaper(other)
      await expect(other.locator('#why')).toHaveValue('')
      await other.locator('#backup').click()
      const chooser = other.waitForEvent('filechooser')
      await other.locator('#restore').click()
      await (await chooser).setFiles({name:'test.json',mimeType:'application/json',buffer:await readFile(file)})
      await expect(other.locator('#content')).toContainText('新增或更新 1 篇')
      await other.locator('#go').click()
      await synced(other)
      await other.reload()
      await synced(other)
      await findPaper(other)
      await assertRecord(other)
    } finally { await other.close() }
  } finally { target.kill() }
})

test('phone layout opens a paper, advances and returns to the list', async ({page}) => {
  await page.setViewportSize({width:390,height:844})
  await open(page)
  const item = page.locator('#items [data-pos="0"]')
  await item.click()
  const title = page.locator('#paper h1')
  await expect(title).toBeVisible()
  const first = await title.textContent()
  await page.getByRole('button',{name:'下一篇',exact:true}).click()
  await expect(title).not.toHaveText(first)
  await page.getByRole('button',{name:'返回列表'}).click()
  await expect(item).toBeVisible()
})

test('Workspace preview switches between KDD and the CogSci candidate set', async ({page})=>{
  await open(page)
  await page.locator('#venues button').filter({hasText:'CogSci'}).click()
  await expect(page.locator('#paper')).toContainText('篇幅待核实')
  await expect(page.locator('#cycleBlock')).toBeHidden()
  await page.locator('[data-lang="both"]').click()
  await expect(page.locator('#paper .altTitle')).toContainText('Co-Overcooked')
  await expect(page.locator('#paper .zh')).not.toBeEmpty()
  await page.locator('[data-track="possible"]').click()
  await expect(page.locator('#count')).toHaveText('125 篇')
  await expect(page.locator('#paper')).toContainText('英文原文')
  await expect(page.locator('#paper .altTitle')).toHaveCount(0)
  await page.locator('[data-track="possible"]').click()
  const selected = await page.locator('#paper h1').innerText()
  await score(page,8).click()
  await synced(page)
  await page.locator('#collection').selectOption('kdd-2026')
  await expect(page.locator('#cycleBlock')).toBeVisible()
  await expect(score(page,8)).toHaveAttribute('aria-pressed','false')
  await page.locator('#collection').selectOption('cogsci-2026')
  await expect(page.locator('#paper h1')).toHaveText(selected)
  await expect(score(page,8)).toHaveAttribute('aria-pressed','true')
})
