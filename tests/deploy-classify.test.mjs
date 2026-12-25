import test from 'node:test'
import assert from 'node:assert/strict'
import { classify } from '../scripts/deploy/classify.mjs'

const before = { worker: 'const page = "<style>body{color:red}</style><script>sync()</script>";\nserve()',
  assets: [['catalog/directory/a.json', 'a'.repeat(64)], ['catalog/members/b.json', 'b'.repeat(64)]] }
const styled = { ...before, worker: before.worker.replace('red', 'blue') }
const css = 'app/sync.css'

function expect(paths, after, level, status) {
  const result = classify(paths, before, after)
  assert.equal(result.level, level, paths.join(','))
  assert.equal(result.status, status)
  assert.ok(result.reason?.length)
}

test('A03 only style bytes may change inside the page', () => {
  expect([css, 'README.md'], styled, 'L1', 'CHECK')
  expect(['app/index.html'], styled, 'L1', 'CHECK')
})

test('A04 compare static paths and hashes including membership at equal counts', () => {
  for (const index of [0, 1]) for (const field of [0, 1]) {
    const after = structuredClone(styled)
    after.assets[index][field] = field ? 'c'.repeat(64) : 'catalog/other.json'
    expect([css], after, 'L2', 'BLOCKED')
  }
  expect([css, 'catalog/manifest.json'], styled, 'L2', 'BLOCKED')
  expect(['app/bucket.js'], before, 'L2', 'BLOCKED')
})

test('A05 sensitive and review changes outrank catalog and style', () => {
  for (const path of ['app/sync.js','app/backup.js','worker/index.js','cloudflare/entry.mjs',
    'cloudflare/wrangler.example.json','drizzle/0002.sql','onedrive-worker/index.js',
    'package.json','package-lock.json','scripts/compile.mjs','.github/workflows/ci.yml']) {
    expect([css, path, 'catalog/manifest.json'], styled, 'L3', 'BLOCKED')
  }
})

test('A05 reject unexplained output, missing evidence and ambiguous page boundaries', () => {
  for (const worker of [styled.worker + 'write()', styled.worker.replace('sync()', 'write()'),
    styled.worker.replace('blue','</style><script>write()</script><style>'), '']) {
    expect([css], { ...styled, worker }, 'UNKNOWN', 'BLOCKED')
  }
  expect(['README.md'], styled, 'UNKNOWN', 'BLOCKED')
  expect(['other'], before, 'UNKNOWN', 'BLOCKED')
  expect([css], null, 'UNKNOWN', 'BLOCKED')
  expect([css], { ...styled, assets: [] }, 'UNKNOWN', 'BLOCKED')
})

test('P01 malformed or missing assets block even on both sides of a style change', () => {
  const hash = 'a'.repeat(64)
  for (const assets of [undefined, [null], [[42,hash]], [[null,hash]], [['catalog/a',[hash]]],
    [['catalog/../a',hash]], [['catalog/a',hash,0]], Array(1), [...before.assets,...before.assets]]) {
    const result = classify([css], { ...before,assets }, { ...styled,assets })
    assert.equal(result.status, 'BLOCKED')
  }
})
