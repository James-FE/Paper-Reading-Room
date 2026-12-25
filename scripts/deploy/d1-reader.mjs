import { versionId } from './plan.mjs'
import { envelope,getCloudflare } from './cloudflare.mjs'

const order = new Map([['desk_history','rev'],['desk_position','owner'],
  ['desk_collection_position','owner, collection_id']])
const countSQL = 'SELECT '+Array.from(order.keys(),table =>
  '(SELECT COUNT(*) FROM '+table+') AS '+table).join(', ')
const limit = 50

export function d1Reader({account,db,token,request = fetch}) {
  const base = '/accounts/'+account+'/d1/database/'+db.database_id
  const check = id => {
    if (!/^[a-f0-9]{32}$/.test(account) || !versionId(id) || id !== db.database_id) throw Error('INVALID_DB')
  }
  async function current() {
    const {result} = await getCloudflare(base+'/time_travel/bookmark',token,request)
    if (typeof result.bookmark !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{8}-[a-f0-9]{8}-[a-f0-9]{32}$/i.test(result.bookmark))
      throw Error('INVALID_BOOKMARK')
    return result.bookmark
  }

  // REST /query has no per-page bookmark. Bracket each primary read with
  // independent Time Travel observations. This does not create a transaction.
  async function select(sql,params = []) {
    try {
      const before = await current()
      const reply = await request('https://api.cloudflare.com/client/v4'+base+'/query',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({sql,params})
      })
      const {result} = await envelope(reply)
      if (!Array.isArray(result) || result.length !== 1) throw Error()
      const [{meta,results,success}] = result
      if (success !== true || !Array.isArray(results) || meta.served_by_primary !== true ||
        meta.changed_db !== false || meta.rows_written !== 0 || meta.changes !== 0) throw Error()
      const after = await current()
      if (before !== after) throw Error()
      return {rows:results,window:{before,after}}
    } catch {
      throw Error('D1_READ_FAILED')
    }
  }

  async function metadata(id) {
    check(id)
    const {result} = await getCloudflare(base,token,request)
    if (result.uuid !== id || result.name !== db.database_name || result.version !== 'production') throw Error('INVALID_DB')
  }

  return {
    async probe(id) {
      await metadata(id)
      await current()
    },
    async mark(id) {
      await metadata(id)
      const {rows,window} = await select(countSQL)
      if (rows.length !== 1) throw Error('INVALID_COUNTS')
      return {bookmark:window.after,counts:rows[0]}
    },
    async page(id,table,offset,total) {
      check(id)
      if (!order.has(table) || !Number.isSafeInteger(offset) || !Number.isSafeInteger(total)
        || offset < 0 || offset > total) throw Error('INVALID_PAGE')
      const sql = 'SELECT * FROM '+table+' ORDER BY '+order.get(table)+' LIMIT '+limit+' OFFSET ?'
      const {rows,window} = await select(sql,[String(offset)])
      if (rows.length !== Math.min(limit,total-offset)) throw Error('TRUNCATED_PAGE')
      return {window,offset,rows,done:offset+rows.length === total}
    }
  }
}
