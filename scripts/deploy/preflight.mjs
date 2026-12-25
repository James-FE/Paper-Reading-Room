import { isDeepStrictEqual as equal } from 'node:util'
import { validAssets } from './classify.mjs'
import { versionId } from './plan.mjs'

const blocked = reason => ({ status:'BLOCKED',reason })
const hex = (s,n) => typeof s === 'string' && s.length === n && /^[a-f0-9]+$/.test(s)
const name = s => typeof s === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(s)

// Accept only the existing private configuration shape. No extra build hooks,
// routes, static uploads or triggers are permitted on the main Worker.
function safeConfig(c) {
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

export function inspect(evidence) {
  try {
    const { registration:r, plan:p, live, bundle } = evidence
    const review = r.review
    if (!versionId(r.version) || !hex(r.stable,40) || p.stable !== r.stable
      || !hex(p.target,40) || p.status !== 'CHECK' || p.level !== 'L1'
      || !hex(p.comparisonBase,40) || p.comparisonBase !== (review ? review.to : r.stable)
      || review !== undefined && (review.approved !== true || review.version !== r.version || review.from !== r.stable)
      || live.main !== p.target || !equal(live.traffic,[{version:r.version,percent:100}]))
      return blocked('BASELINE_MISMATCH')
    if (!hex(r.account,32) || live.account !== r.account || typeof r.domain !== 'string'
      || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(r.domain) || live.domain !== r.domain
      || live.access !== 'owner-only' || !equal(live.secrets,{OWNER_EMAIL:'secret_text'})
      || live.catalogPrivate !== true || live.triggersUnchanged !== true || live.protectionsUnchanged !== true
      || !safeConfig(r.config) || !equal(live.config,r.config)) return blocked('SITE_MISMATCH')
    if (!validAssets(p.assets) || !hex(r.directory,64) || live.directory !== r.directory
      || !equal(p.assets.filter(([path]) => path.startsWith('catalog/directory/')),
        [['catalog/directory/'+r.directory+'.json',r.directory]])) return blocked('DIRECTORY_MISMATCH')
    if (!hex(p.entryHash,64) || !hex(p.workerHash,64) || !equal(bundle,{
      sha:p.target,kind:'portable',config:r.config,entryHash:p.entryHash,workerHash:p.workerHash
    })) return blocked('BUILD_MISMATCH')
    return { status:'READY',rollbackVersion:r.version }
  } catch {
    return blocked('INCOMPLETE_EVIDENCE')
  }
}

export async function preflight() { return blocked('NOT_IMPLEMENTED') }
