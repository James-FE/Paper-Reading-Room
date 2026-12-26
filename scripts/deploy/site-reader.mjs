import { createHash } from 'node:crypto'
import { isDeepStrictEqual as equal } from 'node:util'
import { getCloudflare } from './cloudflare.mjs'
import { versionId } from './plan.mjs'
import { safeConfig } from './preflight.mjs'

function requireEvidence(ok) {
  if (!ok) throw Error()
}

// No partial inventories. A larger account needs separately reviewed pagination.
async function list(get,path) {
  const {result,result_info:info} = await get(path)
  requireEvidence(Array.isArray(result) && info.page === 1 && info.count === result.length
    && info.total_count === result.length && (info.total_pages === 1 || !result.length && info.total_pages === 0))
  return result
}

// Optional domain pagination never substitutes for a complete zone inventory.
// Only fixed literals are emitted. No API errors or field values enter logs.
function domainGuard(ok,scope,reason) {
  if (ok) return
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.DEPLOY_TARGET === 'production')
    console.log('Domain gate: '+scope+' / '+reason)
  throw Error()
}

async function checkDomains(get,names,registered) {
  const path = '/workers/domains'
  async function read(url,scope) {
    let reply
    try { reply = await get(url) }
    catch { domainGuard(false,scope,'envelope') }
    const {result,result_info:info} = reply
    const check = (ok,reason)=>domainGuard(ok,scope,reason)
    check(Array.isArray(result),'not-array')
    if (scope === 'account' && result.length) {
      check(info && info.page === 1 && info.count === result.length &&
        info.total_count === result.length && info.total_pages === 1,'nonempty-incomplete')
      check(result.every(d=>d && typeof d.service === 'string' && !names.includes(d.service)),'service-conflict')
      return true
    }
    check(result.length === 0,'nonempty-service')
    if (info === undefined) return false
    check(info && typeof info === 'object' && !Array.isArray(info),'metadata-type')
    const zeroCounts = info.count === 0 && info.total_count === 0
    for (const [key,value] of Object.entries(info)) {
      if (key === 'page') check(value === 1 || (value === 0 && zeroCounts && info.total_pages === 0),'page')
      else if (key === 'count' || key === 'total_count') check(value === 0,'count')
      else if (key === 'total_pages') check(value === 0 || value === 1,'total-pages')
      else if (key === 'per_page') check(Number.isSafeInteger(value) && (value > 0 ||
        (value === 0 && zeroCounts && info.total_pages === 0)),'capacity')
      else check(false,'unexpected-metadata')
    }
    // Zero pages with zero capacity do not prove completeness. Such an
    // empty response still requires both filtered reads and live empty zones.
    return info.page === 1 && zeroCounts && [0,1].includes(info.total_pages) && info.per_page !== 0
  }
  if (await read(path,'account')) return
  domainGuard(equal(registered,[]),'account','registered-zones')
  await read(path+'?service='+encodeURIComponent(names[0]),'primary')
  await read(path+'?service='+encodeURIComponent(names[1]),'catalog')
}

async function checkAccess(get,r) {
  const apps = await list(get,'/access/apps')
  const app = apps.find(a=>a.id === r.accessApp)
  requireEvidence(app.type === 'self_hosted' && app.domain === r.domain && versionId(app.id)
    && (app.options_preflight_bypass === undefined || app.options_preflight_bypass === false)
    && apps.filter(a=>a.id === app.id).length === 1
    && (app.self_hosted_domains === undefined || equal(app.self_hosted_domains,[r.domain])))
  for (const a of apps) {
    requireEvidence(a.destinations === undefined || Array.isArray(a.destinations))
    const targets = a.destinations?.length ? a.destinations : (a.self_hosted_domains ?? [a.domain]).map(uri=>({uri}))
    if (a.id === app.id) {
      requireEvidence(targets.length === 1 && targets[0].uri === r.domain
        && (!a.destinations?.length || targets[0].type === 'public')
        && (targets[0].overrides === undefined || equal(targets[0].overrides,[])))
    } else {
      requireEvidence(targets.length && targets.every(t=>typeof t.uri === 'string'
        && /^[a-z0-9.-]+(\/.*)?$/i.test(t.uri) && t.uri.split('/')[0].toLowerCase().replace(/\.$/,'') !== r.domain))
    }
  }
  const policies = await list(get,'/access/apps/'+app.id+'/policies')
  const [policy] = policies
  const email = policy.include[0].email.email
  requireEvidence(policies.length === 1 && policy.decision === 'allow' && typeof email === 'string' && /^\S+@\S+$/.test(email)
    && equal(policy.include,[{email:{email}}]) && equal(policy.exclude,[]) && equal(policy.require,[])
    && createHash('sha256').update(email.trim().toLowerCase()).digest('hex') === r.ownerHash)
  if (app.policies !== undefined) {
    requireEvidence(Array.isArray(app.policies) && app.policies.length === 1)
    const [embedded] = app.policies
    requireEvidence(embedded.decision === 'allow' || versionId(embedded.id))
    for (const field of ['id','decision','include','exclude','require'])
      if (Object.hasOwn(embedded,field)) requireEvidence(equal(embedded[field],policy[field]))
  }
}

// Accept only the compiler's JSON literal or Wrangler's static template. Never execute source.
export function checkCatalog(source,directory) {
  const lines = source.split(/\r?\n/)
  const pages = lines.filter(line=>/^(const|var) page = /.test(line))
  requireEvidence(pages.length === 1 && !source.replaceAll('/* @__PURE__ */','').includes('/*'))
  const bundled = pages[0].startsWith('var page = `<!doctype html>')
  const route = bundled ? '    if (u.pathname === "/" || u.pathname === "/index.html") return new Response(page,'
    : "  if(u.pathname==='/'||u.pathname==='/index.html')return new Response(page,"
  let html, end = lines.indexOf(pages[0])
  if (bundled) {
    const start = end
    end = lines.indexOf('`;',start+1)
    requireEvidence(end > start)
    html = lines.slice(start,end).join('\n').slice('var page = `'.length)
    requireEvidence(!/(^|[^\\])(?:\\\\)*(`|\$\{)/.test(html))
  } else {
    requireEvidence(pages[0].startsWith('const page = "') && pages[0].endsWith(';'))
    html = JSON.parse(pages[0].slice('const page = '.length,-1))
  }
  requireEvidence(lines.slice(end+1).some(line=>line.startsWith(route)))
  const pointer = '/catalog/directory/'+directory+'.json'
  const paths = new Set(source.match(/\/catalog\/directory\/[a-f0-9]{64}\.json/g))
  const tag = '<meta name="catalog" content="'+pointer+'">'
  const [markup,script] = html.split('\n<script>')
  requireEvidence(paths.size === 1 && paths.has(pointer) && !html.includes('<!--')
    && html.match(/<meta name="catalog"/g)?.length === 1
    && markup.endsWith('\n'+tag)
    && script?.split('\n').includes("const {manifest,legacy,lookup}=await catalogFile(document.querySelector('meta[name=catalog]').content);"))
}

async function active(get,base,version) {
  const {result:{deployments}} = await get(base+'/deployments')
  const latest = deployments[0]
  requireEvidence(Array.isArray(deployments) && versionId(version) && latest.strategy === 'percentage'
    && equal(latest.versions,[{percentage:100,version_id:version}]))
}

async function worker(get,name,id,enabled,date) {
  const base = '/workers/scripts/'+name
  await active(get,base,id)
  const {result} = await get(base+'/versions/'+id)
  const {script_runtime:runtime,bindings} = result.resources
  const {result:hosts} = await get(base+'/subdomain')
  const {result:timers} = await get(base+'/schedules')
  requireEvidence(result.id === id && runtime.compatibility_date === date
    && (runtime.compatibility_flags === undefined || equal(runtime.compatibility_flags,[]))
    && Array.isArray(bindings) && hosts.enabled === enabled && hosts.previews_enabled === false
    && equal(timers.schedules,[]))
  return bindings
}

export async function readSite(r,token,request = fetch) {
  try {
    const {config,account,version,catalogVersion} = r
    requireEvidence(/^[a-f0-9]{32}$/.test(account) && safeConfig(config))
    const root = '/accounts/'+account
    const api = (path,content) => getCloudflare(path,token,request,content)
    const get = (path,content) => api(root+path,content)
    const catalog = config.services[0].service
    const bindings = await worker(get,config.name,version,true,config.compatibility_date)
    const assets = await worker(get,catalog,catalogVersion,false,config.compatibility_date)
    const db = bindings.find(b=>b.name === 'DB'), service = bindings.find(b=>b.name === 'ASSETS')
    const secret = bindings.find(b=>b.name === 'OWNER_EMAIL')
    const database = config.d1_databases[0].database_id
    requireEvidence(bindings.length === 3 && db.type === 'd1' && (db.database_id ?? db.id) === database
      && (db.id === undefined || db.id === database) && service.type === 'service' && service.service === catalog
      && (!service.environment || service.environment === 'production') && !service.entrypoint
      && secret.type === 'secret_text' && equal(assets,[{type:'assets',name:'FILES'}]))
    const {result:{subdomain}} = await get('/workers/subdomain')
    const domain = config.name+'.'+subdomain+'.workers.dev'
    requireEvidence(typeof subdomain === 'string' && domain === r.domain)
    const names = [config.name,catalog]
    await checkDomains(get,names,r.zones)
    const zones = await list(api,'/zones?account.id='+account)
    requireEvidence(equal(zones.map(z=>z.id).sort(),[...r.zones].sort()))
    for (const zone of zones) {
      requireEvidence(zone.account.id === account && /^[a-f0-9]{32}$/.test(zone.id))
      const {result} = await api('/zones/'+zone.id+'/workers/routes')
      requireEvidence(Array.isArray(result) && result.every(route=>typeof route.script === 'string' && !names.includes(route.script)))
    }
    await checkAccess(get,r)
    const base = '/workers/scripts/'+config.name
    const source = await get(base+'/content/v2',true)
    checkCatalog(source,r.directory)
    await active(get,'/workers/scripts/'+catalog,catalogVersion)
    await active(get,base,version)
    return {account,domain,config,traffic:[{version,percent:100}],secrets:{OWNER_EMAIL:secret.type},
      directory:r.directory,access:'owner-only',catalogPrivate:true,triggersUnchanged:true,protectionsUnchanged:true}
  } catch {
    throw Error('SITE_UNVERIFIED')
  }
}
