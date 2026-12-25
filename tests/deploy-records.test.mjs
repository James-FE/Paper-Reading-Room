import test from 'node:test'
import assert from 'node:assert/strict'
import { compareRecords } from '../scripts/deploy/records.mjs'

const tables = ['desk_history', 'desk_position', 'desk_collection_position']
const marker = 'SYNTHETIC_PRIVATE_942'
function revision(rev, owner = marker, doi = 'paper-a') {
  const body = { time: rev, note: '笔记\nEnglish ' + marker, why: '理由', score: 6,
    tag: '', star: false, read: true }
  return { rev, owner, doi, saved: rev + 10, body: JSON.stringify(body) }
}

function position(owner, collectionId) {
  const body = { stamp: 10, doi: 'paper-a', collectionId, session: 'morning', topic: 'language',
    filter: { tags: ['a','b'], q: '', rating: null }, read: true }
  return { owner, ...(collectionId ? { collection_id: collectionId } : {}),
    stamp: 10, body: JSON.stringify(body) }
}

function sample() {
  return {
    complete: true,
    counts: { desk_history: 4, desk_position: 2, desk_collection_position: 3 },
    desk_history: [revision(1), revision(5), revision(3,'reader'), revision(4,marker,'paper-b')],
    desk_position: [position(marker), position('reader')],
    desk_collection_position: [position(marker,'a'), position(marker,'b'), position('reader','a')]
  }
}

function change(row, patch) {
  row.body = JSON.stringify({ ...JSON.parse(row.body), ...patch })
}

function compareEdit(edit) {
  const after = sample()
  edit(after)
  return compareRecords(sample(), after)
}

test('D01 compare unordered records and nested JSON objects without mutating either input', () => {
  const a = sample(), b = sample()
  for (const table of tables) {
    b[table].reverse()
    for (const row of b[table]) {
      row.body = JSON.stringify(JSON.parse(row.body), (_, value) =>
        value?.constructor === Object ? Object.fromEntries(Object.entries(value).reverse()) : value, 2)
    }
  }
  const original = structuredClone([a,b])
  assert.equal(compareRecords(a,b).status, 'MATCH')
  assert.deepEqual([a,b], original)
  for (const table of tables) { a[table] = []; a.counts[table] = 0 }
  assert.equal(compareRecords(a, structuredClone(a)).status, 'MATCH')
})

test('D02 detect old and latest overwrites with unchanged count and maximum revision', () => {
  for (const [index,reason] of ['REVISION_CHANGED','LATEST_CHANGED','LATEST_CHANGED','LATEST_CHANGED'].entries()) {
    assert.equal(compareEdit(s => change(s.desk_history[index],{note:'changed'})).reason, reason)
  }
  for (const patch of [{note:''},{score:null},{why:''},{tag:'new'},{star:true},{read:false},{time:99}]) {
    for (const i of [0,1,2,3])
      assert.equal(compareEdit(s => change(s.desk_history[i],patch)).status, 'HISTORY_CHANGED')
  }
  for (const patch of [{owner:'other'},{doi:'paper-b'},{saved:90}])
    assert.equal(compareEdit(s => Object.assign(s.desk_history[0],patch)).status, 'HISTORY_CHANGED')
})

test('D03 distinguish missing originals, revision rollback and incomplete reads', () => {
  for (const i of [0,1]) {
    const result = compareEdit(s => { s.desk_history.splice(i,1); s.counts.desk_history-- })
    assert.equal(result.status, 'HISTORY_CHANGED')
    assert.equal(result.reason, i ? 'REVISION_ROLLBACK' : 'MISSING_REVISION')
  }
  for (const table of tables) {
    for (const edit of [
      s => { delete s[table] },
      s => { s[table].pop() },
      s => { s[table].push(s[table][0]); s.counts[table]++ },
      s => { delete s.counts[table] },
      s => { s[table][0].owner = null },
      s => { s[table][0].body = '{' },
      s => { s[table][0].body = '[]' },
      s => { s[table][0].body = '{}' }
    ]) {
      const broken = sample()
      edit(broken)
      for (const pair of [[sample(),broken],[broken,sample()],[broken,broken]]) {
        const result = compareRecords(...pair)
        assert.equal(result.status, 'UNVERIFIABLE')
        assert.equal(result.reason, 'INVALID_OR_INCOMPLETE_READ')
      }
    }
  }
  for (const edit of [s => { delete s.complete }, s => { s.complete = false },
    s => { s.desk_history[0].rev = '1' }, s => { delete s.desk_history[0].saved },
    s => change(s.desk_history[0], {score:'6'}), s => { s.desk_position[0].stamp = -1 }])
    assert.equal(compareEdit(edit).status, 'UNVERIFIABLE')
})

test('D04 ignore only position stamp fields, preserve arrays, types and optional fields', () => {
  for (const table of tables.slice(1)) {
    for (const edit of [r => { r.stamp++ }, r => change(r,{stamp:12})])
      assert.equal(compareEdit(s => edit(s[table][0])).status, 'TIMESTAMP_ONLY')
    for (const patch of [{doi:'paper-b'},{session:'evening'},{topic:'other'},{read:false},
      {collectionId:'c'},{filter:{tags:['b','a'],q:'',rating:null}},
      {filter:{tags:['a','b'],q:'',rating:''}},{filter:{tags:['a','b'],q:''}},
      {filter:{tags:['a','b'],q:false,rating:null}},{time:20}])
      assert.equal(compareEdit(s => change(s[table][0],patch)).status, 'POSITION_CHANGED')
    assert.equal(compareEdit(s => { s[table].pop(); s.counts[table]-- }).status, 'POSITION_CHANGED')
    assert.equal(compareEdit(s => { s[table][0].owner = 'other' }).status, 'POSITION_CHANGED')
  }
  assert.equal(compareEdit(s => { s.desk_collection_position[0].collection_id = 'c' }).status, 'POSITION_CHANGED')
})

test('D05 append above previous maximum only, original damage takes priority', () => {
  function append(s, rev = 8) {
    s.desk_history.unshift(revision(rev))
    s.counts.desk_history++
  }
  const added = compareEdit(append)
  assert.equal(added.status, 'APPENDED')
  assert.equal(added.before, 'STOP_AND_REREAD')
  assert.equal(added.after, 'KEEP_AND_REVIEW')
  assert.equal(compareEdit(s => append(s,2)).status, 'HISTORY_CHANGED')
  assert.equal(compareEdit(s => { append(s); change(s.desk_history[1],{note:''}) }).status, 'HISTORY_CHANGED')
  assert.equal(compareEdit(s => { append(s); change(s.desk_position[0],{read:false}) }).status, 'POSITION_CHANGED')
  assert.equal(compareEdit(s => { append(s); s.desk_position[0].stamp++ }).status, 'APPENDED')
})

test('D05 reject appended payloads outside the Worker record format', () => {
  for (const patch of [{extra:true},{tag:[]},{note:'x'.repeat(100001)},{score:11},{time:-1}]) {
    const result = compareEdit(s => {
      const row = revision(9)
      change(row,patch)
      s.desk_history.push(row)
      s.counts.desk_history++
    })
    assert.equal(result.status, 'UNVERIFIABLE')
  }
})

test('D06 results and logs never expose private values, raw keys or exceptions', t => {
  const calls = []
  for (const method of ['log','info','warn','error','debug'])
    t.mock.method(console,method,(...args) => calls.push(args))
  t.mock.method(globalThis,'fetch',() => { calls.push('network') })
  const results = [compareRecords(sample(),sample()),
    compareEdit(s => change(s.desk_history[0],{note:'changed'})),
    compareEdit(s => { s.desk_position[0].body = marker }),
    compareEdit(s => { Object.defineProperty(s,'desk_history',{ get() { throw Error(marker) } }) })]
  assert.deepEqual(results.map(r => r.status), ['MATCH','HISTORY_CHANGED','UNVERIFIABLE','UNVERIFIABLE'])
  assert.doesNotMatch(JSON.stringify(results), /SYNTHETIC_PRIVATE|paper-a|English|reader|笔记/)
  assert.deepEqual(calls, [])
})
