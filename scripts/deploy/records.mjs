import { isDeepStrictEqual as equal } from 'node:util'

const integer = n => Number.isSafeInteger(n) && n >= 0
const key = value => typeof value === 'string' && value.length > 0
const pair = (a,b) => JSON.stringify([a,b])

function validRevision(body) {
  return integer(body.time) && typeof body.star === 'boolean' && typeof body.read === 'boolean'
    && [body.note,body.why,body.tag].every(s => typeof s === 'string' && s.length <= 100000)
    && (body.score === null || integer(body.score) && body.score >= 1 && body.score <= 10)
}

// counts must come from the reader's independent totals, not the received array lengths.
function index(input, table) {
  const rows = input[table]
  if (!Array.isArray(rows) || input.counts[table] !== rows.length) throw Error()
  const records = new Map()
  for (const row of rows) {
    if (!key(row.owner) || typeof row.body !== 'string') throw Error()
    const body = JSON.parse(row.body)
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error()
    let id
    if (table === 'desk_history') {
      if (!integer(row.rev) || !row.rev || !key(row.doi) || !integer(row.saved) || !validRevision(body)) throw Error()
      id = row.rev
    } else {
      if (!integer(row.stamp) || !integer(body.stamp) || !key(body.doi)) throw Error()
      id = row.owner
      if (table === 'desk_collection_position') {
        if (!key(row.collection_id) || !key(body.collectionId)) throw Error()
        id = pair(row.owner,row.collection_id)
      }
    }
    if (records.has(id)) throw Error()
    records.set(id,{ ...row, body })
  }
  return records
}

function read(input) {
  if (input.complete !== true) throw Error()
  const history = index(input,'desk_history')
  const latest = new Map()
  let max = 0
  for (const row of history.values()) {
    max = Math.max(max,row.rev)
    const paper = pair(row.owner,row.doi)
    if ((latest.get(paper) ?? 0) < row.rev) latest.set(paper,row.rev)
  }
  return { history, latest, max, positions: index(input,'desk_position'),
    collections: index(input,'desk_collection_position') }
}

function historyIssue(a,b) {
  if (b.max < a.max) return 'REVISION_ROLLBACK'
  for (const [rev,row] of a.history) {
    if (!b.history.has(rev)) return 'MISSING_REVISION'
    if (!equal(row,b.history.get(rev)))
      return a.latest.get(pair(row.owner,row.doi)) === rev ? 'LATEST_CHANGED' : 'REVISION_CHANGED'
  }
  for (const rev of b.history.keys())
    if (rev <= a.max && !a.history.has(rev)) return 'UNEXPECTED_OLD_REVISION'
}

function withoutStamp({ stamp, body: { stamp: bodyStamp, ...body }, ...row }) {
  return { ...row, body }
}

function comparePositions(a,b) {
  if (a.size !== b.size) return 'POSITION_CHANGED'
  let result = 'MATCH'
  for (const [id,row] of a) {
    const next = b.get(id)
    if (!next || !equal(withoutStamp(row),withoutStamp(next))) return 'POSITION_CHANGED'
    if (row.stamp !== next.stamp || row.body.stamp !== next.body.stamp) result = 'TIMESTAMP_ONLY'
  }
  return result
}

export function compareRecords(before,after) {
  try {
    const a = read(before), b = read(after)
    const reason = historyIssue(a,b)
    if (reason) return { status: 'HISTORY_CHANGED', reason }
    const positions = [comparePositions(a.positions,b.positions), comparePositions(a.collections,b.collections)]
    if (positions.includes('POSITION_CHANGED')) return { status: 'POSITION_CHANGED', reason: 'POSITION_DATA_CHANGED' }
    if (b.max > a.max) return { status: 'APPENDED', reason: 'NEW_REVISIONS',
      before: 'STOP_AND_REREAD', after: 'KEEP_AND_REVIEW' }
    if (positions.includes('TIMESTAMP_ONLY')) return { status: 'TIMESTAMP_ONLY', reason: 'POSITION_STAMP_ONLY' }
    return { status: 'MATCH', reason: 'RECORDS_EQUAL' }
  } catch {
    return { status: 'UNVERIFIABLE', reason: 'INVALID_OR_INCOMPLETE_READ' }
  }
}
