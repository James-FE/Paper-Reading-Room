import {digest} from '../catalog/load.mjs'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {setTimeout as pause} from 'node:timers/promises'
import assert from 'node:assert/strict'

export async function publish(env,{fs,fetch,execFileSync,pause}) {
  assert(env.SITE_SETTINGS && env.CLOUDFLARE_API_TOKEN,'Missing production environment secrets')
  const settings = JSON.parse(env.SITE_SETTINGS)
  delete env.SITE_SETTINGS
  const {account,config,domain} = settings
  // Actions returns an empty string for absent properties. Check membership
  // in the variables context so a present but empty value cannot fall back.
  const variables = JSON.parse(env.RELEASE_VARIABLES)
  delete env.RELEASE_VARIABLES
  assert(variables && typeof variables === 'object' && !Array.isArray(variables))
  const key = 'CATALOG_DIRECTORY_SHA256'
  const directory = Object.hasOwn(variables,key) ? variables[key] : settings.directory
  assert(typeof directory === 'string' && /^[a-f0-9]{64}$/.test(settings.directory))
  const db = config.d1_databases[0].database_id
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
  assert(env.CLOUDFLARE_API_TOKEN && /^[a-f0-9]{32}$/.test(account) && uuid.test(db))
  const template = fs.readFileSync('cloudflare/wrangler.example.json','utf8')
  const fixed = JSON.parse(template.replace('REPLACE_WITH_YOUR_D1_DATABASE_ID',db))
  assert(JSON.stringify(config) === JSON.stringify(fixed), 'Unexpected Worker bindings')
  const dir = 'dist/assets/catalog/directory/'
  assert(/^[a-f0-9]{64}$/.test(directory) && fs.existsSync(dir+directory+'.json'), 'Publish the catalog separately first')
  const pointers = new Set(fs.readFileSync('dist/server/index.js','utf8').match(/\/catalog\/directory\/[a-f0-9]{64}\.json/g))
  assert(pointers.size === 1 && pointers.has('/catalog/directory/'+directory+'.json'), 'Unexpected Worker catalog')
  assert(digest(fs.readFileSync(dir+directory+'.json')) === directory, 'Catalog digest mismatch')
  assert(domain.startsWith(config.name+'.') && /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(domain))
  const summary = line => fs.appendFileSync(env.GITHUB_STEP_SUMMARY,line+'\n\n')
  const endpoint = 'https://api.cloudflare.com/client/v4/accounts/'+account+'/workers/scripts/'+config.name+'/deployments'
  async function active() {
    const res = await fetch(endpoint,{headers:{Authorization:'Bearer '+env.CLOUDFLARE_API_TOKEN},redirect:'error',signal:AbortSignal.timeout(15000)})
    assert(res.ok,'Cannot read current deployment')
    const versions = (await res.json()).result.deployments[0].versions
    assert(versions.length===1 && versions[0].percentage===100 && uuid.test(versions[0].version_id))
    return versions[0].version_id
  }
  async function protectedSite() {
    const response = await fetch('https://'+domain+'/',{redirect:'manual',signal:AbortSignal.timeout(15000)})
    const location = response.headers.get('location')
    return response.status>=300 && response.status<400 && !!location && /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com\//i.test(location)
  }
  const cli = (...args)=>execFileSync(env.RUNNER_TEMP+'/node_modules/.bin/wrangler',args,{
    env:{...env,CLOUDFLARE_ACCOUNT_ID:account,NO_COLOR:'1'},stdio:'pipe',encoding:'utf8',timeout:90000
  })
  let stage = 'deployment lookup'
  let written = false
  try {
    const previous = await active()
    summary('Commit '+env.GITHUB_SHA+' · previous version '+previous.slice(0,8))
    stage = 'Access check'
    assert(await protectedSite(),'Login redirect missing before upload')
    fs.writeFileSync('wrangler.json',JSON.stringify(fixed),{flag:'wx',mode:0o600})
    written = true
    stage = 'version upload'
    const report = cli('versions','upload','--config','wrangler.json','--keep-vars','--message',env.GITHUB_SHA)
    stage = 'verify upload'
    const id = report.match(/Worker Version ID:\s*([a-f0-9-]{36})/i)?.[1]
    assert(uuid.test(id) && id!==previous,'No verified upload ID')
    assert(await active()===previous,'Live version changed during upload')
    stage = 'traffic switch'
    cli('versions','deploy',id+'@100%','--config','wrangler.json','--yes')
    stage = 'live verification'
    let healthy = false
    for (let i=0;i<6;i++) {
      await pause(3000)
      if (await active()===id && await protectedSite()) {
        summary('Published '+id.slice(0,8)+' · 100% traffic · Access redirect verified')
        healthy = true
        break
      }
    }
    assert(healthy)
  } catch (err) {
    const code = /(?:code: |ERROR.*?\[code: )(\d{3,8})/i.exec(String(err.stdout || '') + String(err.stderr || ''))?.[1]
    summary('Verification incomplete at '+stage+(code?' (code '+code+')':'')+'. Inspect live traffic before retrying or rolling back.')
    return 1
  } finally {
    if (written) fs.rmSync('wrangler.json',{force:true})
  }
  return 0
}

if (import.meta.main) {
  process.exitCode = await publish(process.env,{fs,fetch,execFileSync,pause})
}
