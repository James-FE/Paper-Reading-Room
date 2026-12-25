import { isDeepStrictEqual as equal } from 'node:util'
import { compareRecords } from './records.mjs'

const positions = ['desk_position','desk_collection_position']

// The injected reader provides independent totals and a read marker for each page.
async function collect(io,db) {
  const start = structuredClone(await io.mark(db))
  const {bookmark,counts} = start
  if (typeof bookmark !== 'string' || !bookmark.trim()) throw Error()
  const result = { counts }
  for (const table of ['desk_history',...positions]) {
    const total = counts[table], rows = []
    if (!Number.isSafeInteger(total) || total < 0) throw Error()
    do {
      const page = await io.page(db,table,rows.length,total)
      const stable = page.window === undefined ? page.bookmark === bookmark
        : page.window.before === bookmark && page.window.after === bookmark
      if (!stable || page.offset !== rows.length || !Array.isArray(page.rows)
        || (!page.rows.length && total) || rows.length + page.rows.length > total) throw Error()
      for (const row of page.rows) rows.push(structuredClone(row))
      if (page.done !== (rows.length === total)) throw Error()
    } while (rows.length < total)
    result[table] = rows
  }
  if (!equal(start,await io.mark(db))) throw Error()
  // Both Worker upserts store the same stamp in the row and its JSON.
  // The legacy position has no collection key.
  for (const table of positions) for (const row of result[table]) {
    const body = JSON.parse(row.body)
    if (body.stamp !== row.stamp || table === 'desk_collection_position' && body.collectionId !== row.collection_id)
      throw Error()
  }
  return { ...result,complete:true }
}

export async function readRecords(io,db) {
  try {
    return await collect(io,db)
  } catch {
    throw Error('INCOMPLETE_READ')
  }
}

export function recordStatus(before,after) {
  const {status} = compareRecords(before,after)
  if (status !== 'TIMESTAMP_ONLY') return status
  // Worker upserts only accept a strictly newer stamp.
  for (const table of positions) {
    const key = row => JSON.stringify([row.owner,row.collection_id])
    const stamps = new Map(before[table].map(row => [key(row),row.stamp]))
    if (after[table].some(row => row.stamp < stamps.get(key(row)))) return 'POSITION_CHANGED'
  }
  return status
}

export function stableRecords(before,after) {
  return ['MATCH','TIMESTAMP_ONLY'].includes(recordStatus(before,after))
}
