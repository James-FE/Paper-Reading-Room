import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname,join,resolve } from 'node:path'
import { isDeepStrictEqual as equal,stripVTControlCharacters } from 'node:util'
import { safeConfig } from './preflight.mjs'
import { checkCatalog } from './site-reader.mjs'
import { wranglerVersion as version } from './toolchain.mjs'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const entry = 'cloudflare/entry.mjs', worker = 'dist/server/index.js'

// Use an already installed, reviewed official package. No npx, package manager,
// shell, inherited project files, authentication state or credential environment.
function isolated(packageDir,action) {
  const cwd = mkdtempSync(join(tmpdir(),'room-trial-'))
  try {
    const pkg = JSON.parse(readFileSync(join(packageDir,'package.json'),'utf8'))
    if (pkg.name !== 'wrangler' || pkg.version !== version || !/^\d+\.\d+\.\d+$/.test(version)) throw Error()
    const cli = resolve(packageDir,'bin/wrangler.js')
    const env = {HOME:cwd,USERPROFILE:cwd,XDG_CONFIG_HOME:cwd,APPDATA:cwd,LOCALAPPDATA:cwd,
      TMP:cwd,TEMP:cwd,TMPDIR:cwd,PATH:dirname(process.execPath),CI:'true',NO_COLOR:'1',
      WRANGLER_SEND_METRICS:'false',WRANGLER_LOG_PATH:join(cwd,'tool.log'),npm_config_offline:'true'}
    if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot
    // A production trial must run without network access. Never fall back to the host.
    const protectedRun = process.env.DEPLOY_TARGET === 'production'
    const binary = protectedRun ? '/usr/bin/unshare' : process.execPath
    const prefix = protectedRun ? ['--user','--map-root-user','--net','--',process.execPath] : []
    const node = (args,input) => execFileSync(binary,[...prefix,...args],
      {cwd,env,input,stdio:'pipe',encoding:'utf8',timeout:60000,windowsHide:true})
    const reported = node([cli,'--version']).trim()
    if (![version,'wrangler '+version,'⛅️ wrangler '+version].includes(reported)) throw Error()
    return action(cwd,cli,node)
  } catch {
    throw Error('TRIAL_REJECTED')
  } finally {
    rmSync(cwd,{recursive:true,force:true})
  }
}

export function localTrial(plan,{config,directory},packageDir) {
  function inputs(cwd) {
    if (!safeConfig(config) || !/^[a-f0-9]{40}$/.test(plan.target)) throw Error('INVALID_CONFIG')
    const source = readFileSync(entry), generated = readFileSync(worker)
    const entryHash = digest(source), workerHash = digest(generated)
    if (entryHash !== plan.entryHash || workerHash !== plan.workerHash) throw Error('INPUT_DRIFT')
    if (cwd) {
      for (const [path,bytes] of [[entry,source],[worker,generated],['wrangler.json',JSON.stringify(config)]]) {
        mkdirSync(dirname(join(cwd,path)),{recursive:true})
        writeFileSync(join(cwd,path),bytes,{flag:'wx',mode:0o600})
      }
    }
    return {sha:plan.target,kind:'portable',config,entryHash,workerHash}
  }

  return {
    tool:()=>isolated(packageDir,()=>({version,compatible:true})),
    bundle:()=>inputs(),
    async wrangler(command) {
      // The preflight message pins the SHA internally. Wrangler deploy rejects --message.
      const args = ['deploy','--config','wrangler.json','--keep-vars']
      if (!equal(command,['wrangler@'+version,...args,'--message',plan.target,'--dry-run'])) throw Error('TRIAL_REJECTED')
      return isolated(packageDir,(cwd,cli,node)=>{
        const bundle = inputs(cwd)
        const report = stripVTControlCharacters(node([cli,...args,'--dry-run','--outdir','out']))
          .split(/\r?\n/).map(line=>line.trim().replace(/\s+/g,' '))
        const bindings = report.filter(line=>line.startsWith('env.')).sort()
        if (!report.includes('--dry-run: exiting now.') || !equal(bindings,[
          'env.ASSETS ('+config.services[0].service+') Worker',
          'env.DB ('+config.d1_databases[0].database_name+') D1 Database'
        ])) throw Error()
        const modules = readdirSync(join(cwd,'out'),{withFileTypes:true,recursive:true})
          .filter(file=>file.name !== 'README.md' && !file.name.endsWith('.map'))
        if (modules.length !== 1 || !modules[0].isFile() || modules[0].name !== 'entry.js') throw Error()
        const bytes = readFileSync(join(cwd,'out',modules[0].name))
        node(['--check','--input-type=module'],bytes)
        checkCatalog(bytes.toString(),directory)
        for (const part of ['OWNER_EMAIL','getIdentity','oai-authenticated-user-id','Access denied',
          '/api/desk']) if (!bytes.includes(part)) throw Error()
        return {ok:true,version,bundle,outputHash:digest(bytes)}
      })
    }
  }
}
