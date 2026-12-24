import { test } from 'node:test'
import assert from 'node:assert/strict'
import { records, compare } from '../scripts/verify-migration.mjs'
const first = { doi:'one', why:'长期依赖', note:'test', tag:'a', score:10, read:true, star:false, time:1 }
const second = { ...first, doi:'two', score:null }
const map = (...entries) => records({format:'kdd26-desk-1',entries}, new Set(['one','two']))
test('migration compares all six fields by DOI independent of order and timestamps', () => {
  assert.deepEqual(compare(map(first,second),map(second,{...first,time:2})),[])
  assert.deepEqual(compare(map(first), map({...first,why:'',note:'',tag:'',score:1,read:false,star:true})),
    ['one 不同字段 why, note, tag, score, read, star'])
  assert.deepEqual(compare(map(first),map(second)),['one 缺失','two 新增'])
})
test('migration rejects duplicates, unknown papers and invalid scores', () => {
  assert.throws(()=>map(first,first))
  assert.throws(()=>map({...first,doi:'three'}))
  assert.throws(()=>map({...first,score:11}))
})
