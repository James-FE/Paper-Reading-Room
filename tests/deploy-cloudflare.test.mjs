import test from 'node:test'
import assert from 'node:assert/strict'
import { d1Reader } from '../scripts/deploy/d1-reader.mjs'
import { readRecords } from '../scripts/deploy/read-records.mjs'
import { compareRecords } from '../scripts/deploy/records.mjs'

const account = 'a'.repeat(32), database = '22222222-2222-4222-8222-222222222222'
const root = 'https://api.cloudflare.com/client/v4/accounts/'+account
const db = {database_id:database,database_name:'fixture-db',binding:'DB'}
const marker = 'private-marker'
const bookmark = '00000001-00000002-00004e2f-'+'a'.repeat(32)
const response = result => Response.json({success:true,errors:[],result})

function dataFixture(change = () => {}) {
  const calls = []
  const rows = Array.from({length:51},(_,i)=>({rev:i+1,owner:marker,doi:'sample',saved:10,
    body:JSON.stringify({note:marker,star:false,read:false,time:1,score:null,why:'',tag:''})}))
  let marks = 0
  const request = async (url,init) => {
    const path = url.slice((root+'/d1/database/'+database).length)
    const {sql='',params=[]} = JSON.parse(init.body ?? '{}')
    calls.push({url,init,sql,params})
    let result
    if (!path) result = {uuid:database,name:db.database_name,version:'production'}
    else if (path === '/time_travel/bookmark') { marks++; result = {bookmark} }
    else if (path === '/query') {
      const results = sql.includes('COUNT(*)') ? [{desk_history:51,desk_position:0,desk_collection_position:0}]
        : sql.includes('FROM desk_history') ? rows.slice(+params[0],+params[0]+50) : []
      result = [{success:true,meta:{served_by_primary:true,changed_db:false,rows_written:0,changes:0},results}]
    } else throw Error(marker)
    return change({path,sql,params,result,marks}) ?? response(result)
  }
  return {calls,reader:d1Reader({account,db,token:'fixture-read',request})}
}

test('D1 REST reads fixed SELECTs in primary-key order with independently observed Time Travel windows', async () => {
  const {reader,calls} = dataFixture()
  const data = await readRecords(reader,database)
  assert.equal(compareRecords(data,data).status,'MATCH')
  assert.equal(data.desk_history.length,51)
  assert.deepEqual(calls.filter(c=>c.sql.includes('ORDER BY rev')).map(c=>c.params),[['0'],['50']])
  assert.equal(calls.filter(c=>c.sql.includes('COUNT(*)')).length,2)
  for (const [i,{url,init,sql}] of calls.entries()) {
    assert.equal(init.headers.Authorization,'Bearer fixture-read')
    assert.equal(init.redirect,'error')
    assert.ok(url.startsWith(root+'/d1/database/'+database))
    if (!sql) { assert.equal(init.method,'GET'); continue }
    assert.equal(init.method,'POST')
    assert.match(sql,/^SELECT /)
    assert.doesNotMatch(sql,/;|INSERT|UPDATE|DELETE|PRAGMA/i)
    assert.ok(calls[i-1].url.endsWith('/time_travel/bookmark'))
    assert.ok(calls[i+1].url.endsWith('/time_travel/bookmark'))
  }
  const n = calls.length
  await assert.rejects(reader.page(database,'desk_history; DROP TABLE x',0,51))
  await assert.rejects(reader.mark('other'))
  assert.equal(calls.length,n)
})

test('D1 refuses replica reads, writes, truncation, inconsistent counts, changing or invalid bookmarks and API errors', async () => {
  for (const change of [
    () => new Response(marker,{status:403}),
    () => Response.json({success:false,errors:[{message:marker}]}),
    () => { throw Error(marker) },
    ({path,result}) => { if (!path) result.uuid = 'other' },
    ({path,result}) => { if (path.includes('bookmark')) result.bookmark = '' },
    ({path,result}) => { if (path.includes('bookmark')) result.bookmark = 'not-a-bookmark' },
    ({marks,result}) => { if (marks === 4 && result.bookmark) result.bookmark = bookmark.replace('01-','02-') },
    ({sql,result}) => { if (sql) result[0].success = false },
    ({sql,result}) => { if (sql) result[0].meta.served_by_primary = false },
    ({sql,result}) => { if (sql) delete result[0].meta.rows_written },
    ({sql,result}) => { if (sql) result[0].meta.changes = 1 },
    ({sql,result}) => { if (sql) result.push(result[0]) },
    ({sql,result}) => { if (sql.includes('ORDER BY rev')) result[0].results.pop() },
    ({sql,result}) => { if (sql.includes('COUNT(*)')) result[0].results[0].desk_history++ },
    ({sql,result,marks}) => { if (marks>5 && sql.includes('COUNT(*)')) result[0].results[0].desk_position++ }
  ]) await assert.rejects(readRecords(dataFixture(change).reader,database),{message:'INCOMPLETE_READ'})
})
