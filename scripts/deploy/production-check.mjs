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

export async function checkProduction(plan,baseline,env,main,request,packageDir) {
  try {
    if (typeof request !== 'function' || !authorize(env) || env.GITHUB_ACTIONS !== 'true' || env.DEPLOY_TARGET !== 'production'
      || env.DEPLOY_MODE !== 'check' || env.GITHUB_SHA !== plan.target || env.CI_GATE !== 'PASS'
      || env.CI_SHA !== plan.target || plan.stable !== baseline.stable) return blocked
    const r = JSON.parse(env.CF_CHECK_CONFIG)
    const {account,config} = r
    if (r.stable !== baseline.stable || !versionId(r.version) || r.version !== baseline.version
      || !equal(r.review,baseline.review) || !safeConfig(config) || !/^[a-f0-9]{32}$/.test(account)) return blocked
    const site = env.CF_SITE_READ_TOKEN, token = env.CF_D1_READ_TOKEN
    if (site === token || ![site,token].every(v=>typeof v === 'string' && /^\S+$/.test(v))) return blocked
    const db = config.d1_databases[0]
    const reader = d1Reader({account,db,token,request})
    const trial = localTrial(plan,r,packageDir ?? join(env.RUNNER_TEMP,'node_modules','wrangler'))
    return await preflight(plan,r,'check',{
      ...trial,...reader,
      quality:()=>({sha:env.CI_SHA,passed:env.CI_GATE === 'PASS'}),
      async permissions() {
        await getCloudflare('/accounts/'+account+'/workers/subdomain',site,request)
        await reader.probe(db.database_id)
        return {inspect:true,readD1:true,bookmark:true,updateWorker:false}
      },
      site:async()=>({...await readSite(r,site,request),main:await main()})
    })
  } catch {
    return blocked
  }
}
