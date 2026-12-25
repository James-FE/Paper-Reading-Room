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
    return await envelope(reply)
  } catch {
    throw Error('CLOUDFLARE_READ_FAILED')
  }
}

export async function envelope(reply) {
  if (reply.status !== 200 || reply.redirected) throw Error()
  const value = await reply.json()
  if (value.success !== true || !Array.isArray(value.errors) || value.errors.length || value.result == null) throw Error()
  return value
}
