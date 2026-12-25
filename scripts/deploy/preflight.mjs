import { isDeepStrictEqual as equal } from 'node:util'
import { validAssets } from './classify.mjs'
import { versionId } from './plan.mjs'
import { readRecords,stableRecords } from './read-records.mjs'
import { wranglerVersion as wrangler } from './toolchain.mjs'
import { verifyUpdate } from './verify-update.mjs'

const blocked = reason => ({ status:'BLOCKED',reason })
const hex = (s,n) => typeof s === 'string' && s.length === n && /^[a-f0-9]+$/.test(s)
const name = s => typeof s === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(s)

// Accept only the existing private configuration shape. No extra build hooks,
// routes, static uploads or triggers are permitted on the main Worker.
export function safeConfig(c) {
  const db = c.d1_databases[0], service = c.services[0]
  return name(c.name) && name(db.database_name) && versionId(db.database_id)
    && name(service.service) && service.service !== c.name && /^\d{4}-\d{2}-\d{2}$/.test(c.compatibility_date)
    && equal(c,{
      name:c.name, main:'cloudflare/entry.mjs', compatibility_date:c.compatibility_date,
      workers_dev:true, preview_urls:false,
      d1_databases:[{binding:'DB',database_name:db.database_name,database_id:db.database_id}],
      services:[{binding:'ASSETS',service:service.service}]
    })
}

function matchesBuild(bundle,p,config) {
  return hex(p.entryHash,64) && hex(p.workerHash,64) && equal(bundle,{
    sha:p.target,kind:'portable',config,entryHash:p.entryHash,workerHash:p.workerHash
  })
}

export function inspect(evidence) {
  return inspectVersion(evidence,evidence?.registration?.version)
}

function inspectVersion(evidence,active) {
  try {
    const { registration:r, plan:p, live, bundle } = evidence
    const review = r.review
    if (!versionId(r.version) || !hex(r.stable,40) || p.stable !== r.stable
      || !hex(p.target,40) || p.status !== 'CHECK' || p.level !== 'L1'
      || !hex(p.comparisonBase,40) || p.comparisonBase !== (review ? review.to : r.stable)
      || review !== undefined && (review.approved !== true || review.version !== r.version || review.from !== r.stable)
      || live.main !== p.target || !equal(live.traffic,[{version:active,percent:100}]))
      return blocked('BASELINE_MISMATCH')
    if (!hex(r.account,32) || live.account !== r.account || typeof r.domain !== 'string'
      || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(r.domain) || live.domain !== r.domain
      || live.access !== 'owner-only' || !equal(live.secrets,{OWNER_EMAIL:'secret_text'})
      || live.catalogPrivate !== true || live.triggersUnchanged !== true || live.protectionsUnchanged !== true
      || !safeConfig(r.config) || !equal(live.config,r.config)) return blocked('SITE_MISMATCH')
    if (!validAssets(p.assets) || !hex(r.directory,64) || live.directory !== r.directory
      || !equal(p.assets.filter(([path]) => path.startsWith('catalog/directory/')),
        [['catalog/directory/'+r.directory+'.json',r.directory]])) return blocked('DIRECTORY_MISMATCH')
    if (!matchesBuild(bundle,p,r.config)) return blocked('BUILD_MISMATCH')
    return { status:'READY',rollbackVersion:r.version }
  } catch {
    return blocked('INCOMPLETE_EVIDENCE')
  }
}

async function checkInputs(plan,registration,publish,io) {
  const rights = await io.permissions()
  if (rights.inspect !== true || rights.readD1 !== true || rights.bookmark !== true
    || publish && rights.updateWorker !== true) return blocked('INSUFFICIENT_PERMISSIONS')
  const tool = await io.tool()
  if (!/^\d+\.\d+\.\d+$/.test(wrangler) || tool.version !== wrangler || tool.compatible !== true)
    return blocked('TOOL_MISMATCH')
  const bundle = structuredClone(await io.bundle())
  if (!matchesBuild(bundle,plan,registration.config)) return blocked('BUILD_MISMATCH')
  return {bundle}
}

// Consume the trusted plan() result and protected registration, never dispatch
// parameters for bindings or entry paths. All external operations are injected.
export async function preflight(planned,registered,mode,io) {
  try {
    if (planned.level === 'L0' && planned.status === 'SKIPPED') return {status:'SKIPPED'}
    const publish = mode === 'publish'
    if ((!publish && mode !== 'check') || planned.level !== 'L1' || planned.status !== 'CHECK'
      || !hex(planned.target,40)) return blocked('NOT_ELIGIBLE')
    const plan = structuredClone(planned), registration = structuredClone(registered)
    const quality = await io.quality(plan.target)
    if (quality.sha !== plan.target || quality.passed !== true) return blocked('QUALITY_FAILED')
    const inputs = await checkInputs(plan,registration,publish,io)
    if (!inputs.bundle) return inputs
    const initial = inspect({plan,registration,live:await io.site(),bundle:inputs.bundle})
    if (initial.status !== 'READY') return initial
    const db = registration.config.d1_databases[0].database_id
    const first = await readRecords(io,db)
    const before = await readRecords(io,db)
    if (!stableRecords(first,before)) return blocked('DATA_UNSTABLE')

    const deploy = ['wrangler@'+wrangler,'deploy','--config','wrangler.json','--keep-vars','--message',plan.target]
    const trial = await io.wrangler([...deploy,'--dry-run'])
    if (trial.ok !== true || trial.version !== wrangler || !matchesBuild(trial.bundle,plan,registration.config))
      return blocked('DRY_RUN_MISMATCH')
    const ready = await checkInputs(plan,registration,publish,io)
    if (!ready.bundle) return ready
    const baseline = await readRecords(io,db)
    if (!stableRecords(before,baseline)) return blocked('DATA_UNSTABLE')
    const final = inspect({plan,registration,live:await io.site(),bundle:ready.bundle})
    if (final.status !== 'READY') return final
    const {rollbackVersion} = initial
    if (!publish) return {status:'CHECKED',rollbackVersion}
    const checkSite = (live,active) => inspectVersion({plan,registration,live,bundle:ready.bundle},active)
    const started = Date.now()
    let response
    try {
      response = await io.wrangler(deploy)
    } catch {
      // Even a rejected request may have changed traffic. Never resend.
    }
    return verifyUpdate({plan,registration,baseline,db,started,response,checkSite},io)
  } catch {
    return blocked('PREFLIGHT_INCOMPLETE')
  }
}
