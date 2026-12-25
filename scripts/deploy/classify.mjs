export const blocked = (reason, level = 'UNKNOWN') => ({ level, status: 'BLOCKED', reason })
export const skip = reason => ({ level: 'L0', status: 'SKIPPED', reason })

export function sourceRisk(paths) {
  if (paths.some(p => /^(worker\/|cloudflare\/|drizzle\/|onedrive-worker\/|\.openai\/|\.github\/|scripts\/|package(?:-lock)?\.json$|app\/(?:sync|backup)\.js$)/.test(p)))
    return blocked('Runtime, protocol, configuration or tooling requires independent review', 'L3')
  if (paths.some(p => p.startsWith('catalog/') || p === 'app/bucket.js'))
    return blocked('Catalog or paper mapping changed (M2)', 'L2')
  if (paths.some(p => !/^(README\.md|CHANGELOG\.md|CONTRIBUTING\.md|AGENTS\.md|HANDOFF\.md|docs\/.+\.md|tests\/.+\.mjs|e2e\/.+\.mjs|app\/(index\.html|sync\.css|backup\.css))$/.test(p)))
    return blocked('Unrecognized source change')
}

// compile.mjs embeds one JSON string on the page declaration line.
function withoutStyle(worker) {
  const lines = worker.split('\n')
  const pages = lines.filter(line => line.startsWith('const page = '))
  if (pages.length !== 1 || !pages[0].endsWith(';')) return null
  const html = JSON.parse(pages[0].slice('const page = '.length, -1))
  if (html.match(/<\/?style\b/gi)?.length !== 2 || !/<style>[^<]*<\/style>/.test(html)) return null
  return worker.replace(pages[0], () => JSON.stringify(html.replace(/<style>[^<]*<\/style>/, '<style></style>')))
}

export function validAssets(assets) {
  if (!Array.isArray(assets) || !assets.length) return false
  const seen = new Set()
  for (const item of assets) {
    if (!Array.isArray(item) || item.length !== 2) return false
    const [path,hash] = item
    if (typeof path !== 'string' || !/^catalog\/(?:[\w-]+\/)*[\w-]+\.json$/.test(path)
      || seen.has(path) || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) return false
    seen.add(path)
  }
  return true
}

function valid(build) {
  return typeof build?.worker === 'string' && build.worker.length && validAssets(build.assets)
}

export function classify(paths, before, after) {
  const risk = sourceRisk(paths)
  if (risk) return risk
  if (!valid(before) || !valid(after)) return blocked('Incomplete build evidence')
  if (JSON.stringify(before.assets) !== JSON.stringify(after.assets))
    return blocked('Static paths or content changed (M2)', 'L2')
  const pageChange = paths.some(p => p.startsWith('app/'))
  if (!pageChange && before.worker === after.worker) return skip('Identical builds for non-runtime changes')
  try {
    const base = withoutStyle(before.worker)
    if (pageChange && before.worker !== after.worker && base && base === withoutStyle(after.worker))
      return { level: 'L1', status: 'CHECK', reason: 'Only page styles changed' }
  } catch {
    return blocked('Invalid embedded page')
  }
  return blocked('Unexplained Worker or page difference')
}
