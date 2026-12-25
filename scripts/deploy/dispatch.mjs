import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { authorize,quality } from './workflow.mjs'
import { plan,versionId } from './plan.mjs'
import { simulate } from './simulate.mjs'

const stop = {status:'BLOCKED'}

export function actionResult() { return {code:1,output:'',report:''} }

export async function dispatch(stage,env,get,cwd = process.cwd()) {
  try {
    if (!authorize(env)) return stop
    if (stage === 'ci') return {status:await quality(env,get,env.CI_FALLBACK)}
    if (!['plan','run'].includes(stage)) return stop
    const {GITHUB_SHA:target,DEPLOY_MODE:mode,DEPLOY_BASELINE:raw} = env
    const pin = createHash('sha256').update(JSON.stringify([target,mode,raw])).digest('hex')
    if (stage === 'run' && (env.CI_GATE !== 'PASS' || env.DEPLOY_PIN !== pin)) return stop
    const baseline = JSON.parse(raw)
    if (!versionId(baseline.version) || !/^[a-f0-9]{40}$/.test(baseline.stable)) return stop
    const head = execFileSync('git',['rev-parse','HEAD'],{cwd,encoding:'utf8',stdio:'pipe'}).trim()
    if (head !== target) return stop
    const p = plan(baseline.stable,target,cwd,baseline)
    if (stage === 'plan' && p.level === 'L0') return {status:'SKIPPED',rollbackVersion:baseline.version}
    if (p.level !== 'L1' || p.status !== 'CHECK') return stop
    if (stage === 'plan') return {status:'CHECK',pin}
    return await simulate(p,baseline,mode,async () => (await get('/git/ref/heads/main')).object.sha)
  } catch {
    return stop
  }
}
