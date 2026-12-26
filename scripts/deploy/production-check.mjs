import { join } from 'node:path'
import { isDeepStrictEqual as equal } from 'node:util'
import { authorize } from './workflow.mjs'
import { versionId } from './plan.mjs'
import { preflight,safeConfig } from './preflight.mjs'
import { getCloudflare } from './cloudflare.mjs'
import { readSite } from './site-reader.mjs'
import { d1Reader } from './d1-reader.mjs'
import { localTrial } from './local-trial.mjs'

const blocked = {status:'BLOCKED'}

export async function checkProduction(plan,baseline,env,main,transport,packageDir) {
  let phase = 'registration', http = 0, completed = false
  try {
    if (typeof transport !== 'function' || !authorize(env) || env.GITHUB_ACTIONS !== 'true' || env.DEPLOY_TARGET !== 'production'
      || env.DEPLOY_MODE !== 'check' || env.GITHUB_SHA !== plan.target || env.CI_GATE !== 'PASS'
      || env.CI_SHA !== plan.target || plan.stable !== baseline.stable) return blocked
    const r = JSON.parse(env.CF_CHECK_CONFIG)
    const {account,config} = r
    if (r.stable !== baseline.stable || !versionId(r.version) || r.version !== baseline.version
      || !equal(r.review,baseline.review) || !safeConfig(config) || !/^[a-f0-9]{32}$/.test(account)) return blocked
    const site = env.CF_SITE_READ_TOKEN, token = env.CF_D1_READ_TOKEN
    if (site === token || ![site,token].every(v=>typeof v === 'string' && /^\S+$/.test(v))) return blocked
    const db = config.d1_databases[0]
    // Only fixed labels and HTTP status. No URLs, headers, body, errors or database values.
    const endpoints = [
      ['/workers/subdomain','account-subdomain'], ['/deployments','deployment'],
      ['/versions/','version'], ['/subdomain','worker-host'], ['/schedules','schedules'],
      ['/workers/domains','domains'], ['/zones','zones'], ['/policies','access-policy'],
      ['/access/apps','access-app'], ['/content/v2','worker-content'],
      ['/time_travel/bookmark','bookmark'], ['/query','records'], ['/d1/database/','database']
    ]
    const request = async (url,init)=>{
      const path = new URL(url).pathname
      phase = endpoints.find(([part])=>path.includes(part))?.[1] ?? 'remote'
      http = 0
      const response = await transport(url,init)
      if (Number.isInteger(response.status) && response.status >= 100 && response.status <= 599)
        http = response.status
      return response
    }
    const at = (name,fn)=>(...args)=>{
      phase = name
      http = 0
      return fn(...args)
    }
    const reader = d1Reader({account,db,token,request})
    const trial = localTrial(plan,r,packageDir ?? join(env.RUNNER_TEMP,'node_modules','wrangler'))
    const result = await preflight(plan,r,'check',{
      ...reader,
      tool:at('isolated-tool',trial.tool), bundle:at('build',trial.bundle),
      wrangler:at('dry-run',trial.wrangler),
      quality:()=>({sha:env.CI_SHA,passed:env.CI_GATE === 'PASS'}),
      async permissions() {
        await getCloudflare('/accounts/'+account+'/workers/subdomain',site,request)
        await reader.probe(db.database_id)
        return {inspect:true,readD1:true,bookmark:true,updateWorker:false}
      },
      site:async()=>({...await readSite(r,site,request),main:await at('site-and-main',main)()})
    })
    completed = result.status === 'CHECKED'
    return result
  } catch {
    return blocked
  } finally {
    if (!completed && env === process.env && env.GITHUB_ACTIONS === 'true' && env.DEPLOY_TARGET === 'production')
      console.log('Check stopped at '+phase+(http ? ' HTTP '+http : ''))
  }
}
