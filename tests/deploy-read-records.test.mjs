import assert from 'node:assert/strict'
import test from 'node:test'
import { readRecords, stableRecords } from '../scripts/deploy/read-records.mjs'

const db = 'fixture'
const history = rev => ({owner:'reader',doi:'a',rev,saved:rev,
  body:JSON.stringify({time:rev,note:'private-marker',score:null,read:true,star:false,tag:'',why:''})})
const position = (stamp,collectionId) => ({owner:'reader',stamp,
  ...(collectionId ? {collection_id:collectionId} : {}),body:JSON.stringify({doi:'a',stamp,collectionId})})

function reader() {
  const data = {desk_history:[history(1),history(2)],desk_position:[position(10)],
    desk_collection_position:[position(10,'demo')]}
  const head = {bookmark:'fixture-only',counts:{desk_history:2,desk_position:1,desk_collection_position:1}}
  return { data,head, async mark(id) { assert.equal(id,db); return structuredClone(head) },
    async page(id,table,offset) {
      assert.equal(id,db)
      const rows = data[table].slice(offset,offset+1)
      return {bookmark:head.bookmark,offset,rows,done:offset+rows.length === data[table].length}
    } }
}

test('P03 complete paginated reads preserve legacy position and reject inconsistent evidence', async () => {
  const io = reader()
  const initial = await readRecords(io,db)
  assert.deepEqual(initial,{complete:true,counts:io.head.counts,...io.data})
  for (const patch of [{bookmark:''},{bookmark:'drift'},{offset:1},{rows:[]},{done:true},{done:null}]) {
    const bad = reader(), page = bad.page
    bad.page = async (...args) => ({...await page(...args),...patch})
    await assert.rejects(readRecords(bad,db))
  }
  for (const patch of [{bookmark:null},{counts:{}},{counts:{...io.head.counts,desk_history:3}}]) {
    const bad = reader()
    Object.assign(bad.head,patch)
    await assert.rejects(readRecords(bad,db))
  }
  const drift = reader()
  let n = 0
  drift.mark = async () => ({...drift.head,bookmark:String(++n)})
  await assert.rejects(readRecords(drift,db))
})

test('P03 enforce Worker position invariants at the read boundary only', async () => {
  const initial = await readRecords(reader(),db)
  for (const table of ['desk_position','desk_collection_position']) {
    const io = reader(), collection = table === 'desk_position' ? undefined : 'demo'
    io.data[table][0] = position(11,collection)
    assert.equal(stableRecords(initial,await readRecords(io,db)),true)
    io.data[table][0] = position(9,collection)
    assert.equal(stableRecords(initial,await readRecords(io,db)),false)
    io.data[table][0].stamp = 10
    await assert.rejects(readRecords(io,db))
  }
  const bad = reader()
  bad.data.desk_collection_position[0].collection_id = 'other'
  await assert.rejects(readRecords(bad,db))
})
