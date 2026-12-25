const repository = 'James-FE/Paper-Reading-Room'
const required = ['Node 24 / ubuntu-latest','Node 24 / windows-latest','Chromium / browser E2E']
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)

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
      if (run.status !== 'completed') return run.conclusion === null ? 'RUN_CI' : 'BLOCKED'
      if (run.conclusion !== 'success') return 'BLOCKED'
      id = run.id
      attempt = run.run_attempt
    }
    if (![id,attempt].every(n => Number.isSafeInteger(n) && n > 0)) return 'BLOCKED'
    const {jobs,total_count} = await get('/actions/runs/'+id+'/attempts/'+attempt+'/jobs?per_page=100')
    if (!Array.isArray(jobs) || jobs.length !== total_count) return 'BLOCKED'
    let missing = false
    for (const name of required) {
      const matches = jobs.filter(j => called ? j.name.endsWith(' / '+name) : j.name === name)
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

export function summary() { return '' }
