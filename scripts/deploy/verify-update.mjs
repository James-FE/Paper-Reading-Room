import { validAssets } from './classify.mjs'
import { readRecords, recordStatus } from './read-records.mjs'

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
