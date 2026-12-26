// Transport for the fixed, read-only endpoints in this directory. Never forward API errors.
export async function getCloudflare(path,token,request,content = false) {
  try {
    if (!/^\/(accounts\/|zones[/?])/.test(path) || typeof token !== 'string' || !token.trim()) throw Error()
    const reply = await request('https://api.cloudflare.com/client/v4'+path,{
      method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:'Bearer '+token}
    })
    if (content) {
      if (reply.status !== 200 || reply.redirected || !/^(application\/(java|ecma)script|text\/javascript|multipart\/form-data|application\/octet-stream)\b/i.test(reply.headers.get('content-type'))) throw Error()
      return await reply.text()
    }
    return await envelope(reply,path.split('?')[0].endsWith('/workers/domains'))
  } catch {
    throw Error('CLOUDFLARE_READ_FAILED')
  }
}

export async function envelope(reply,diagnoseDomains = false) {
  function reject(label) {
    // Only fixed categories for the domains endpoint. No payload or exception.
    if (diagnoseDomains === true && process.env.GITHUB_ACTIONS === 'true' &&
        process.env.DEPLOY_TARGET === 'production') console.log('Domain response: '+label)
    throw Error()
  }
  if (reply.status !== 200 || reply.redirected) reject('transport')
  let value
  try { value = await reply.json() } catch { reject('invalid-json') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) reject('not-object')
  if (value.success !== true) reject(value.success === false ? 'unsuccessful' : 'invalid-success')
  if (!Array.isArray(value.errors)) reject('invalid-errors')
  if (value.errors.length) reject('api-error')
  if (value.result === undefined) reject('missing-result')
  if (value.result === null) reject('null-result')
  return value
}
