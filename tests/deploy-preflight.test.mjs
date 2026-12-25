import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect, preflight } from '../scripts/deploy/preflight.mjs'
import { wranglerVersion } from '../scripts/deploy/toolchain.mjs'

const stable = '1'.repeat(40), target = '2'.repeat(40)
const version = '11111111-1111-4111-8111-111111111111'
const db = '22222222-2222-4222-8222-222222222222'
const directory = 'a'.repeat(64)
const entry = 'cloudflare/entry.mjs'
const config = {
  name:'fixture-reader', main:entry, compatibility_date:'2026-12-01', workers_dev:true, preview_urls:false,
  d1_databases:[{binding:'DB', database_name:'fixture-db', database_id:db}],
  services:[{binding:'ASSETS',service:'fixture-catalog'}]
}

function fixture() {
  const registration = { version,stable,account:'a'.repeat(32),domain:'reader.example.invalid',
    directory,config:structuredClone(config) }
  const plan = { stable,target,comparisonBase:stable,level:'L1',status:'CHECK',
    entryHash:'b'.repeat(64),workerHash:'c'.repeat(64),assets:[['catalog/directory/'+directory+'.json',directory]] }
  const live = { main:target,account:registration.account,domain:registration.domain,
    traffic:[{version,percent:100}], config:structuredClone(config), secrets:{OWNER_EMAIL:'secret_text'},
    access:'owner-only',catalogPrivate:true,directory, triggersUnchanged:true, protectionsUnchanged:true }
  const bundle = { sha:target,kind:'portable',config:structuredClone(config),
    entryHash:plan.entryHash,workerHash:plan.workerHash }
  return {registration,plan,live,bundle}
}

test('P02 retain full running version only for the matching private site and portable entry', () => {
  assert.deepEqual(inspect(fixture()), {status:'READY',rollbackVersion:version})
})

test('P02 missing or changed live evidence and unsafe configuration block', () => {
  const mutations = [
    f => { f.live.traffic[0].percent = 99 },
    f => { f.live.traffic.push({version,percent:0}) },
    f => { f.live.traffic[0].version = db },
    f => { f.registration.version = f.live.traffic[0].version = '11111111' },
    f => { f.live.config.name = 'other' },
    f => { f.live.config.compatibility_date = '2025-01-01' },
    f => { f.live.config.preview_urls = true },
    f => { f.live.config.d1_databases[0].database_id = version },
    f => { f.live.config.services[0].service = 'other' },
    f => { f.live.secrets = {OWNER_EMAIL:'plain_text'} },
    f => { f.live.access = 'bypass' },
    f => { f.live.domain = 'other.invalid' },
    f => { f.live.account = 'b'.repeat(32) },
    f => { f.live.directory = 'd'.repeat(64) },
    f => { f.plan.assets = [] },
    f => { f.bundle.kind = 'workspace-preview' },
    f => { f.bundle.workerHash = 'd'.repeat(64) },
    f => { f.bundle.config.main = 'dist/server/index.js' },
    f => { f.registration.config.main = f.live.config.main = f.bundle.config.main = 'dist/server/index.js' },
    f => { f.plan.comparisonBase = target },
    f => { f.live.triggersUnchanged = false },
    f => { f.live.protectionsUnchanged = false },
    f => { f.live.catalogPrivate = false },
    ...['routes','assets','triggers','vars','build'].map(k => f => { f.bundle.config[k] = {} }),
    f => { for (const obj of [f.live,f.registration,f.bundle]) obj.config.d1_databases[0].database_id = 'REPLACE_WITH_YOUR_D1_DATABASE_ID' }
  ]
  for (const section of ['registration','live','bundle','plan'])
    for (const key of Object.keys(fixture()[section])) mutations.push(f => { delete f[section][key] })
  for (const mutate of mutations) {
    const f = fixture()
    mutate(f)
    assert.equal(inspect(f).status,'BLOCKED',String(mutate))
  }
})

function simulation() {
  const f = fixture(), calls = []
  const pos = {owner:'sample',stamp:5,body:'{"doi":"sample","stamp":5}'}
  const head = {bookmark:'private-bookmark',counts:{desk_position:1,desk_history:0,desk_collection_position:0}}
  const permissions = {readD1:true,bookmark:true,inspect:true,updateWorker:true}
  const io = {
    async quality(sha) { calls.push('quality'); return {sha,passed:true} },
    async permissions() { calls.push('permissions'); return permissions },
    async tool() { calls.push('tool'); return {version:wranglerVersion,compatible:true} },
    async site() { calls.push('site'); return f.live },
    async bundle() { calls.push('bundle'); return f.bundle },
    async mark(id) { assert.equal(id,db); calls.push('mark'); return head },
    async page(id,table,offset) {
      assert.equal(id,db)
      return {bookmark:head.bookmark,offset,rows:table === 'desk_position' ? [pos] : [],done:true}
    },
    async wrangler(command) {
      calls.push(command)
      return {ok:true,version:wranglerVersion,bundle:structuredClone(f.bundle)}
    }
  }
  const run = (mode='check') => preflight(f.plan,f.registration,mode,io)
  return { ...f,io,run,calls,pos,head,permissions }
}

test('P03 L0 skips before reads, only L1 reaches the quality and permission checks', async () => {
  for (const level of ['L0','L2','L3','UNKNOWN']) {
    const s = simulation()
    Object.assign(s.plan,{level,status:level === 'L0' ? 'SKIPPED' : 'BLOCKED'})
    assert.equal((await s.run()).status,level === 'L0' ? 'SKIPPED' : 'BLOCKED')
    assert.deepEqual(s.calls,[])
  }
  for (const mutate of [
    s => { s.io.quality = () => ({sha:stable,passed:true}) },
    s => { s.io.quality = () => ({sha:target,passed:false}) },
    s => { s.permissions.readD1 = false }, s => { s.permissions.bookmark = false },
    s => { s.permissions.inspect = false }, s => { s.permissions.updateWorker = false },
    s => { s.live.access = 'bypass' }, s => { s.live.traffic[0].version = db }
  ]) {
    const s = simulation()
    mutate(s)
    assert.equal((await s.run('publish')).status,'BLOCKED')
    assert.ok(!s.calls.includes('mark'))
    assert.ok(!s.calls.some(Array.isArray))
  }
  assert.equal((await simulation().run('force')).status,'BLOCKED')
})

test('P03 fixed Wrangler dry run and at most one main Worker update with preserved variables', async () => {
  for (const mode of ['check','publish']) {
    const s = simulation()
    if (mode === 'check') s.permissions.updateWorker = false
    const result = await s.run(mode)
    assert.deepEqual(mode === 'check' ? result : result.request,
      {status:mode === 'check' ? 'CHECKED' : 'UPDATE_REQUESTED',rollbackVersion:version})
    const deploy = ['wrangler@'+wranglerVersion,'deploy','--config','wrangler.json','--keep-vars','--message',target]
    assert.deepEqual(s.calls.filter(Array.isArray),[[...deploy,'--dry-run'],...(mode === 'publish' ? [deploy] : [])])
    assert.ok(s.calls.filter(x => x === 'mark').length >= 6)
    assert.equal(s.calls[0],'quality')
  }
})

test('P03 reject incomplete or changing reads, dry run drift and late site changes without leaking errors', async () => {
  for (const mutate of [
    s => { s.head.bookmark = '' },
    s => { s.head.counts.desk_position = 2 },
    s => { s.pos.body = 'not-json' },
    s => { s.io.mark = () => { throw Error('private-bookmark') } }
  ]) {
    const s = simulation()
    mutate(s)
    const result = await s.run('publish')
    assert.equal(result.status,'BLOCKED')
    assert.doesNotMatch(JSON.stringify(result),/private-bookmark|not-json/)
    assert.ok(!s.calls.some(Array.isArray))
  }
  for (const mutate of [
    s => { s.live.main = stable }, s => { s.live.traffic[0].version = db },
    s => { s.live.protectionsUnchanged = false }, s => { s.permissions.updateWorker = false },
    s => { s.pos.body = '{"doi":"moved","stamp":5}' },
    s => { s.head.counts.desk_position = 0 },
    s => { s.bundle.workerHash = 'd'.repeat(64) },
    (s,r) => { r.version = 'latest' }, (s,r) => { r.ok = false },
    (s,r) => { r.bundle.kind = 'workspace-preview' },
    s => { throw Error('private-bookmark') }
  ]) {
    const s = simulation(), invoke = s.io.wrangler
    s.io.wrangler = async command => {
      const result = await invoke(command)
      mutate(s,result)
      return result
    }
    const result = await s.run('publish')
    assert.equal(result.status,'BLOCKED',String(mutate))
    assert.doesNotMatch(JSON.stringify(result),/private-bookmark|moved/)
    assert.equal(s.calls.filter(Array.isArray).length,1)
  }
})

test('P03 trial evidence must match the pinned build even if a transient local bundle agrees', async () => {
  const s = simulation()
  const altered = {...s.bundle,workerHash:'d'.repeat(64)}
  let reads = 0
  s.io.bundle = () => ++reads === 2 ? altered : s.bundle
  const invoke = s.io.wrangler
  s.io.wrangler = async command => ({...await invoke(command),bundle:altered})
  assert.equal((await s.run('publish')).status,'BLOCKED')
  assert.equal(s.calls.filter(Array.isArray).length,1)
})

test('P03 new revision during stability check or dry run stops before update', async () => {
  for (const read of [2,3]) {
    const s = simulation(), mark = s.io.mark, page = s.io.page
    const row = {owner:'sample',doi:'a',rev:1,saved:10,
      body:JSON.stringify({note:'private-marker',score:5,time:1,tag:'',why:'',star:false,read:true})}
    let marks = 0
    s.io.mark = id => {
      if (++marks === read*2-1) {
        s.head.counts.desk_history = 1
        s.head.bookmark = 'new-bookmark'
      }
      return mark(id)
    }
    s.io.page = async (id,table,offset) => {
      const response = await page(id,table,offset)
      if (table === 'desk_history' && s.head.counts.desk_history) response.rows = [row]
      return response
    }
    assert.deepEqual(await s.run('publish'),{status:'BLOCKED',reason:'DATA_UNSTABLE'})
    assert.equal(s.calls.filter(Array.isArray).length,read-2)
  }
})

test('M1.4 require an exact compatible tool before trial and recheck before publishing', async () => {
  assert.match(wranglerVersion,/^\d+\.\d+\.\d+$/)
  for (const attempt of [1,2]) for (const patch of [{version:'latest'},{version:wranglerVersion+'.1'},{compatible:false},{}]) {
    const s = simulation()
    let n = 0
    s.io.tool = () => ++n === attempt ? patch : {version:wranglerVersion,compatible:true}
    assert.equal((await s.run('publish')).status,'BLOCKED')
    assert.equal(s.calls.filter(Array.isArray).length,attempt-1)
  }
})

test('M1.4 only a final live check separates the last read from the update', async () => {
  const s = simulation()
  await s.run('publish')
  const update = s.calls.findIndex(c => Array.isArray(c) && !c.includes('--dry-run'))
  assert.ok(update > 1)
  assert.deepEqual(s.calls.slice(update-2,update),['mark','site'])
})

const next = '33333333-3333-4333-8333-333333333333'
function publication(onUpdate = () => {}) {
  const s = simulation()
  const {io,plan,live,calls} = s
  const hash = 'e'.repeat(64)
  plan.assets.push(['catalog/example/index/'+hash+'.json',hash])
  io.anonymous = () => { calls.push('anonymous'); return {status:403,body:''} }
  const invoke = io.wrangler
  io.wrangler = async command => {
    const reply = await invoke(command)
    if (command.includes('--dry-run')) return reply
    live.traffic = [{version:next,percent:100}]
    live.release = {version:next,previous:version,sha:target,workerHash:plan.workerHash,entryHash:plan.entryHash}
    reply.versionId = next
    onUpdate(s,reply)
    return reply
  }
  return s
}

async function publishOnce(s) {
  const result = await s.run('publish')
  const updates = s.calls.filter(c => Array.isArray(c) && !c.includes('--dry-run'))
  assert.equal(updates.length,1)
  assert.equal(s.calls[s.calls.indexOf(updates[0])+1],'site')
  assert.equal(result.rollbackVersion,version)
  assert.ok(Number.isFinite(result.started) && result.ended >= result.started)
  assert.doesNotMatch(JSON.stringify(result),/private-marker|private-bookmark|sample|fixture-db|fixture-reader/)
  return result
}

test('P06 check actual traffic after success, failure, timeout or interruption without retry', async () => {
  for (const update of [() => {}, (_,reply) => { reply.ok = false },
    () => { throw Error('timeout private-marker') }, () => { throw new Error('interrupted') }]) {
    const result = await publishOnce(publication(update))
    assert.equal(result.status,'VERIFIED')
    assert.equal(result.currentVersion,next)
    assert.equal(result.access,'PROTECTED')
    assert.equal(result.data,'MATCH')
  }
  const old = await publishOnce(publication(s => {
    s.live.traffic = [{version,percent:100}]
    delete s.live.release
    throw Error('timeout')
  }))
  assert.equal(old.status,'FAILED')
  assert.equal(old.currentVersion,version)
  assert.ok(old.advice)
})

test('P04/P06 unknown, split, unrelated, changed or drifting deployments cannot pass', async () => {
  for (const mutate of [
    s => { s.io.site = () => { s.calls.push('site'); throw Error('private-marker') } },
    s => { s.live.traffic = [{version:'private-marker',percent:100}] },
    s => { s.live.traffic = [{version:next,percent:99},{version,percent:1}] },
    s => { s.live.main = stable }, s => { s.live.release.sha = stable },
    s => { s.live.release.previous = db }, s => { delete s.live.release },
    s => { s.live.release.workerHash = '0'.repeat(64) },
    s => { s.live.traffic[0].version = db },
    s => { s.live.config.d1_databases[0].database_id = next },
    s => { s.live.config.services[0].service = 'changed' },
    s => { s.live.directory = '0'.repeat(64) },
    s => { s.live.access = 'bypass' },
    (_,reply) => { reply.versionId = db }, (_,reply) => { reply.version = 'other' },
    s => { s.io.anonymous = () => {
      s.live.traffic[0].version = db
      return {status:403,body:''}
    } }
  ]) {
    const result = await publishOnce(publication(mutate))
    assert.equal(result.status,'REVIEW',String(mutate))
    assert.ok(result.advice)
  }
})

test('P05 compare final in-memory rows after the update and advise the owner on anomalies', async () => {
  for (const issue of ['POSITION_CHANGED','APPENDED','HISTORY_CHANGED','READ_FAILED','ACCESS']) {
    const row = {owner:'sample',rev:1,doi:'paper',saved:2,body:JSON.stringify({
      note:'private-marker',score:null,why:'',time:1,tag:'',star:false,read:false
    })}
    const s = publication(({io,pos,head}) => {
      if (issue === 'ACCESS') io.anonymous = () => ({status:403,body:'private-marker'})
      if (issue === 'READ_FAILED') io.mark = () => { throw Error('private-marker') }
      if (issue === 'APPENDED') head.counts.desk_history++
      if (issue === 'HISTORY_CHANGED') row.body = row.body.replace('private-marker','changed')
      if (issue === 'POSITION_CHANGED') {
        pos.stamp = 5
        pos.body = '{"doi":"sample","stamp":5}'
      }
    })
    const {io,head,pos} = s
    const page = io.page, mark = io.mark
    let marks = 0
    io.mark = id => {
      if (++marks === 5) {
        pos.stamp = 6
        pos.body = '{"doi":"sample","stamp":6}'
      }
      return mark(id)
    }
    head.counts.desk_history = issue === 'APPENDED' ? 0 : 1
    io.page = async (...args) => {
      const response = await page(...args)
      if (args[1] === 'desk_history' && head.counts.desk_history) response.rows = [row]
      return response
    }
    const result = await publishOnce(s)
    assert.equal(result.status,'REVIEW')
    if (issue === 'ACCESS') assert.equal(result.access,'UNVERIFIED')
    else assert.equal(result.data,issue)
    assert.match(result.advice,/暂停.*活动版本.*暴露.*所有者.*回退/)
    if (issue === 'APPENDED') assert.match(result.advice,/保留新增/)
  }
})

test('P06 a failed final state read cannot report a stale version as current', async () => {
  const s = publication(({io}) => {
    const read = io.site
    let count = 0
    io.site = async () => {
      const live = await read()
      if (++count === 2) throw Error('private-marker')
      return live
    }
  })
  const result = await publishOnce(s)
  assert.equal(result.status,'REVIEW')
  assert.equal(result.currentVersion,null)
  assert.equal(result.request.status,'UPDATE_REQUESTED')
})

test('P06 an old first observation needs one independent read and consistent evidence', async t => {
  for (const [second,expected] of [['old','REVIEW'],['target','VERIFIED'],['error','REVIEW'],
    ['split','REVIEW'],['other','REVIEW'],['confirmed-old','FAILED']]) await t.test(second,async () => {
    let reads = 0
    const s = publication(({io},reply) => {
      const site = io.site
      io.site = async () => {
        const live = structuredClone(await site())
        reads++
        if (reads === 1 || second === 'old' || second === 'confirmed-old') {
          live.traffic = [{version,percent:100}]
          delete live.release
        } else if (second === 'error') throw Error('private-marker')
        else if (second === 'split') live.traffic = [{version,percent:90},{version:next,percent:10}]
        else if (second === 'other') live.traffic[0].version = db
        return live
      }
      if (second === 'confirmed-old') { reply.ok = false; delete reply.versionId }
    })
    const result = await publishOnce(s)
    assert.equal(result.status,expected,second)
    assert.equal(reads,second === 'target' ? 3 : 2)
    if (second === 'target') {
      assert.equal(result.data,'MATCH')
      assert.equal(result.access,'PROTECTED')
    }
  })
})
