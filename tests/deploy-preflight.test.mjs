import test from 'node:test'
import assert from 'node:assert/strict'
import { inspect } from '../scripts/deploy/preflight.mjs'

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
    f => { f.live.secrets.OWNER_EMAIL = 'plain_text' },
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
