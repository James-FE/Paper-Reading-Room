import { validAssets } from './classify.mjs'
import { readRecords, recordStatus } from './read-records.mjs'
import { versionId } from './plan.mjs'
import { wranglerVersion } from './toolchain.mjs'

function protectedResponse(response, registration) {
  const {status,body,location,redirected} = response
  if (redirected || typeof body !== 'string') return false
  if (status === 401 || status === 403)
    return !location && (body === '' || body === 'Access denied')
  const {accessOrigin,domain} = registration
  return [302,303,307].includes(status) && body === ''
    && typeof accessOrigin === 'string' && /^https:\/\/[a-z0-9.-]+$/.test(accessOrigin)
    && location === accessOrigin+'/cdn-cgi/access/login/'+domain
}

export async function verifyAccess(plan,registration,io) {
  try {
    if (!validAssets(plan.assets)) return 'UNVERIFIED'
    const index = 'catalog/directory/'+registration.directory+'.json'
    const resource = plan.assets.find(([path,hash]) =>
      !path.startsWith('catalog/directory/') && path.endsWith('/'+hash+'.json'))
    if (!resource || !plan.assets.some(([p,h]) => p === index && h === registration.directory))
      return 'UNVERIFIED'
    for (const path of ['/','/api/desk','/'+index,'/'+resource[0]]) {
      const response = await io.anonymous(path,{credentials:'omit',redirect:'manual'})
      if (!protectedResponse(response,registration)) return 'UNVERIFIED'
    }
    return 'PROTECTED'
  } catch {
    return 'UNVERIFIED'
  }
}

export async function verifyData(baseline,io,db) {
  if (!baseline) return 'UNVERIFIABLE'
  try {
    return recordStatus(baseline,await readRecords(io,db))
  } catch {
    return 'READ_FAILED'
  }
}

const pause = '立即暂停使用、编辑和后续发布，核对活动版本、绑定及数据，优先处置暴露风险。保留新增修订，由所有者决定是否回退应用，随后复核流量、鉴权和数据。应用回退不会恢复数据库。'

function activeVersion(live) {
  const traffic = live?.traffic
  if (!Array.isArray(traffic) || traffic.length !== 1 || traffic[0]?.percent !== 100) return null
  return versionId(traffic[0].version) ? traffic[0].version : null
}

function matchesRelease(release,active,plan,previous) {
  return release?.version === active && release.previous === previous && release.sha === plan.target
    && release.workerHash === plan.workerHash && release.entryHash === plan.entryHash
}

// No retry path. Only fixed conclusions, timestamps and validated version IDs
// leave this scope. A command error may still have changed live traffic.
export async function verifyUpdate({plan,registration,baseline,db,started,response,checkSite},io) {
  const rollbackVersion = registration.version
  const report = {rollbackVersion,started,currentVersion:null,access:'NOT_RUN',data:'NOT_RUN'}
  const finish = (status,reason) => ({...report,status,reason,ended:Date.now(),
    advice:status === 'VERIFIED' ? '核对结果并保留原版本记录。' : pause})
  try {
    report.request = {status:response?.ok === true ? 'UPDATE_REQUESTED' : 'UNCONFIRMED',rollbackVersion}
    let live,active,conflict = false
    // The first traffic read can lag the update. Repeat only the read, once.
    for (let read = 0; read < 2; read++) {
      live = await io.site()
      active = activeVersion(live)
      report.currentVersion = active
      if (!active) return finish('REVIEW','TRAFFIC_UNKNOWN')
      const site = checkSite(live,active)
      if (site.status !== 'READY') return finish('REVIEW',site.reason)
      if (active !== rollbackVersion) break
      if (live.release && live.release.version !== active) conflict = true
    }
    if (active === rollbackVersion) {
      if (conflict || response?.ok === true || response?.versionId !== undefined && response.versionId !== active
        || response?.version !== undefined && response.version !== wranglerVersion)
        return finish('REVIEW','CONFLICTING_EVIDENCE')
      return finish('FAILED','ORIGINAL_ACTIVE')
    }
    if (!matchesRelease(live.release,active,plan,rollbackVersion)
      || response?.versionId !== undefined && response.versionId !== active)
      return finish('REVIEW','UNEXPECTED_RELEASE')

    report.access = await verifyAccess(plan,registration,io)
    report.data = await verifyData(baseline,io,db)
    const final = await io.site()
    report.currentVersion = activeVersion(final)
    if (report.currentVersion !== active || checkSite(final,active).status !== 'READY'
      || !matchesRelease(final.release,active,plan,rollbackVersion)) return finish('REVIEW','SITE_DRIFT')
    if (response?.version !== undefined && response.version !== wranglerVersion)
      return finish('REVIEW','TOOL_MISMATCH')
    if (report.access !== 'PROTECTED') return finish('REVIEW','ACCESS_UNVERIFIED')
    if (!['MATCH','TIMESTAMP_ONLY'].includes(report.data)) return finish('REVIEW',report.data)
    return finish('VERIFIED','TARGET_ACTIVE')
  } catch {
    report.currentVersion = null
    return finish('REVIEW','STATE_UNKNOWN')
  }
}
