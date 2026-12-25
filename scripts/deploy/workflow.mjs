import { versionId } from './plan.mjs'

const repository = 'James-FE/Paper-Reading-Room'
const required = ['Node 24 / ubuntu-latest','Node 24 / windows-latest','Chromium / browser E2E']
export const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)

export function authorize(env) {
  return env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_REPOSITORY === repository
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_RUN_ATTEMPT === '1'
    && env.GITHUB_ACTOR === 'James-FE' && env.GITHUB_TRIGGERING_ACTOR === env.GITHUB_ACTOR
    && sha(env.GITHUB_SHA) && ['check','publish'].includes(env.DEPLOY_MODE)
}

// Only the latest matching push run is reusable. Never search backwards past a failure.
export async function quality(env,get,fallback) {
  if (!authorize(env)) return 'BLOCKED'
  const target = env.GITHUB_SHA
  let id = Number(env.GITHUB_RUN_ID), attempt = 1
  const called = fallback !== undefined
  try {
    if (called) {
      if (fallback !== 'success') return 'BLOCKED'
    } else {
      const {workflow_runs:runs} = await get('/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=1&head_sha='+target)
      if (!Array.isArray(runs)) return 'BLOCKED'
      if (!runs.length) return 'RUN_CI'
      const run = runs[0]
      if (run.path !== '.github/workflows/ci.yml' || run.event !== 'push' || run.head_branch !== 'main'
        || run.repository.full_name !== repository || run.head_repository.full_name !== repository
        || run.head_sha !== target) return 'BLOCKED'
      // A pending run may already contain a failed job. It is not a missing result.
      if (run.status !== 'completed' || run.conclusion !== 'success') return 'BLOCKED'
      id = run.id
      attempt = run.run_attempt
    }
    if (![id,attempt].every(n => Number.isSafeInteger(n) && n > 0)) return 'BLOCKED'
    const {jobs,total_count} = await get('/actions/runs/'+id+'/attempts/'+attempt+'/jobs?per_page=100')
    if (!Array.isArray(jobs) || jobs.length !== total_count) return 'BLOCKED'
    let missing = false
    for (const name of required) {
      const expected = called ? 'Fallback / '+name : name
      const matches = jobs.filter(j => j.name === expected)
      if (!matches.length) { missing = true; continue }
      const [job] = matches
      if (matches.length !== 1 || job.run_id !== id || job.head_sha !== target
        || job.status !== 'completed' || job.conclusion !== 'success') return 'BLOCKED'
    }
    if (missing) return called ? 'BLOCKED' : 'RUN_CI'
    return 'PASS'
  } catch {
    return 'BLOCKED'
  }
}

const outcomes = new Map([
  ['SKIPPED',['跳过','无需更新，保持原基线。']],
  ['CHECKED',['检查通过','核对结果，未发送更新。']],
  ['BLOCKED',['阻止','核对授权、版本范围和必需检查。若原 CI 仍在排队或运行，请等待原 CI 完成后再手动发起。']],
  ['FAILED',['确认失败','核对原版本和请求结果，勿自动重试。']],
  ['VERIFIED',['已部署','仅模拟成功，未执行真实上线。']],
  ['REVIEW',['待核对','暂停使用和发布，核实活动版本与暴露风险，保留新增修订，由所有者决定是否回退。']]
])
const dataLabels = new Map([['MATCH','一致'],['TIMESTAMP_ONLY','仅时间变化'],['APPENDED','新增修订'],
  ['HISTORY_CHANGED','历史异常'],['POSITION_CHANGED','位置异常'],['READ_FAILED','读取失败'],['UNVERIFIABLE','无法核验']])

// Never interpolate free-form errors, advice, API responses or execution logs.
export function summary(target,result,profile) {
  const {status,rollbackVersion,currentVersion,data,access,started,ended} = result
  const [label,next] = outcomes.get(status) ?? outcomes.get('REVIEW')
  const checked = ['CHECKED','VERIFIED','FAILED'].includes(status)
  const unknown = '未验证'
  const showTime = ['BLOCKED','FAILED','REVIEW'].includes(status)
    && Number.isSafeInteger(started) && Number.isSafeInteger(ended)
    && started >= 0 && started <= ended && Number.isFinite(new Date(ended).getTime())
  return [
    (profile === 'production' ? '### 只读检查 · ' : '### 离线模拟 · ')+label,
    '目标 '+(sha(target) ? target : unknown),
    ...(showTime ? ['时间窗 '+new Date(started).toISOString()+' → '+new Date(ended).toISOString()] : []),
    '原版本 '+(versionId(rollbackVersion) ? rollbackVersion : unknown)+' → 当前 '+(versionId(currentVersion) ? currentVersion : unknown),
    '流量 '+(checked ? '100%' : unknown)+'，绑定 '+(checked ? '一致' : unknown),
    '数据 '+(dataLabels.get(data) ?? (status === 'CHECKED' ? '发布前稳定' : unknown))+
      '，访问 '+(access === 'PROTECTED' ? '保护通过' : access === 'UNVERIFIED' ? '保护未确认' : unknown),
    (profile === 'production' ? '未执行部署。' : '真实环境未验证。下一步建议如下。')+next
  ].join('\n\n')+'\n'
}
