import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { authorize,quality,sha,summary } from './workflow.mjs'
import { buildEnv,plan,versionId } from './plan.mjs'
import { simulate } from './simulate.mjs'
import { checkProduction } from './production-check.mjs'

const stop = {status:'BLOCKED'}

export function actionResult(target,result,profile) {
  if (profile === 'production' && ['VERIFIED','FAILED','REVIEW'].includes(result.status)) result = stop
  const {status,pin} = result
  if (status === 'CHECK' && typeof pin === 'string' && /^[0-9a-f]{64}$/.test(pin))
    return {code:0,output:'status=CHECK\npin='+pin+'\n',report:''}
  if (status === 'PASS' && sha(target))
    return {code:0,output:'status=PASS\nsha='+target+'\n',report:''}
  if (status === 'RUN_CI') return {code:0,output:'status=RUN_CI\n',report:''}
  const success = ['SKIPPED','CHECKED','VERIFIED'].includes(status)
  const state = success || ['FAILED','REVIEW'].includes(status) ? status : 'BLOCKED'
  return {code:success ? 0 : 1,output:'status='+state+'\n',report:summary(target,result,profile)}
}

// The CLI intentionally supplies no Cloudflare transport until owner authorization.
export async function dispatch(stage,env,get,cwd = process.cwd(),request) {
  try {
    const profile = env.DEPLOY_TARGET ?? 'simulation'
    if (!authorize(env) || !['simulation','production'].includes(profile)
      || profile === 'simulation' && ['CF_SITE_READ_TOKEN','CF_D1_READ_TOKEN','CF_CHECK_CONFIG'].some(k=>Object.hasOwn(env,k))
      || profile === 'production' && (typeof request !== 'function' || env.GITHUB_ACTIONS !== 'true'
        || env.DEPLOY_MODE !== 'check')) return stop
    if (stage === 'ci') return {status:await quality(env,get,env.CI_FALLBACK)}
    if (!['plan','run'].includes(stage)) return stop
    const {GITHUB_SHA:target,DEPLOY_MODE:mode,DEPLOY_BASELINE:raw} = env
    const pin = createHash('sha256').update(JSON.stringify([target,mode,profile,raw])).digest('hex')
    if (stage === 'run' && (env.CI_GATE !== 'PASS' || env.CI_SHA !== target || env.DEPLOY_PIN !== pin)) return stop
    const baseline = JSON.parse(raw)
    if (!versionId(baseline.version) || !sha(baseline.stable)) return stop
    const head = execFileSync('git',['rev-parse','HEAD'],{cwd,env:buildEnv(),encoding:'utf8',stdio:'pipe'}).trim()
    if (head !== target) return stop
    const p = plan(baseline.stable,target,cwd,baseline)
    if (stage === 'plan' && p.level === 'L0') return {status:'SKIPPED',rollbackVersion:baseline.version}
    if (p.level !== 'L1' || p.status !== 'CHECK') return stop
    if (stage === 'plan') return {status:'CHECK',pin}
    const main = async () => (await get('/git/ref/heads/main')).object.sha
    if (profile === 'production') return await checkProduction(p,baseline,env,main,request)
    return await simulate(p,baseline,mode,env.CI_SHA,main)
  } catch {
    return stop
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = process.env
  const get = async path => {
    const headers = env.GH_TOKEN ? {authorization:'Bearer '+env.GH_TOKEN} : {}
    const response = await fetch('https://api.github.com/repos/'+env.GITHUB_REPOSITORY+path,
      {headers,redirect:'error',signal:AbortSignal.timeout(15000)})
    if (!response.ok) throw Error()
    return response.json()
  }
  const result = await dispatch(process.argv[2],env,get)
  const {code,output,report} = actionResult(env.GITHUB_SHA,result,env.DEPLOY_TARGET)
  appendFileSync(env.GITHUB_OUTPUT,output)
  if (report) appendFileSync(env.GITHUB_STEP_SUMMARY,report)
  process.exitCode = code
}
