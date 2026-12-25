import {validateFile,loadCatalog} from './catalog/load.mjs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Check the Git index, not untracked private backups. Report paths only.
const samples = new Set(['package.json','package-lock.json','.openai/hosting.json','cloudflare/wrangler.example.json'])
export function publicProblem(path, body) {
  const catalog=path.startsWith('catalog/')
  if(catalog) {
    try { validateFile(path,body) } catch { return 'invalid public catalog' }
  }
  if (!catalog && !samples.has(path) && (
    /(^|\/)(\.env(?:\..*)?|\.dev\.vars.*|\.wrangler|private|backups?|dist|node_modules|\.sites-runtime|\.npmrc|\.ssh|wrangler\.(toml|jsonc?))($|\/)/i.test(path) ||
    /\.(db|sqlite3?|pem|key|p12|csv|jsonl?|zip|tar|gz|bak|log)(?:$|[.-])/i.test(path) ||
    (/\.sql$/i.test(path) && !/^drizzle\/[\w-]+\.sql$/.test(path)) ||
    /(^|\/)(选题笔记|阅读备份|KDD2026-阅读备份)/.test(path)
  )) return 'private or generated file'
  if (path === '.openai/hosting.json' && JSON.parse(body).project_id !== 'REPLACE_WITH_YOUR_OWN_SITES_PROJECT_ID') return 'hosting identifier'
  if (path === 'cloudflare/wrangler.example.json' && JSON.parse(body).d1_databases?.[0]?.database_id !== 'REPLACE_WITH_YOUR_D1_DATABASE_ID') return 'D1 identifier'
  if (/(?:appgprj_[a-f0-9]{24,}|gh[pousr]_[a-z0-9]{32,}|github_pat_[a-z0-9_]{30,}|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|(?:CLOUDFLARE_API_TOKEN|OWNER_EMAIL)\s*=\s*["']?[\w.@-]{8,})/i.test(body)) return 'possible credential or account identifier'
  if (/["']format["']\s*:\s*["'](?:kdd26-desk-1|reading-room-2)["']/.test(body) && /["']entries["']\s*:\s*\[/.test(body)) return 'possible personal backup'
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const git = (...args) => execFileSync('git',args,{encoding:'utf8',maxBuffer:32*1024*1024})
  if (git('rev-parse','--show-prefix').trim()) throw Error('Run from the repository root')
  const paths = git('ls-files','-z','--cached').split('\0').filter(Boolean)
  for (const name of paths) {
    const reason = publicProblem(name,git('show',':'+name))
    if (reason) {
      console.error(reason, JSON.stringify(name))
      process.exitCode = 1
    }
  }
  const {collections}=loadCatalog(path=>git('show',':catalog/'+path))
  const expected=new Set(collections.flatMap(c=>c.shards.concat(c.guide||[]).map(s=>'catalog/'+s.path)))
  for(const path of paths) if(path.startsWith('catalog/')&&path!=='catalog/manifest.json'&&!expected.has(path))throw Error('Unlisted catalog path: '+path)
  if (!process.exitCode) console.log('Public file checks passed:', paths.length)
}
