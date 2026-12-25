import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync,readFileSync,mkdirSync,writeFileSync,rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { wranglerVersion } from '../scripts/deploy/toolchain.mjs'
import { localTrial } from '../scripts/deploy/local-trial.mjs'

const digest = value => createHash('sha256').update(value).digest('hex')
const target = 'd'.repeat(40)
const args = ['wrangler@'+wranglerVersion,'deploy','--config','wrangler.json','--keep-vars','--message',target,'--dry-run']
const config = {name:'fixture',main:'cloudflare/entry.mjs',compatibility_date:'2026-12-01',
  workers_dev:true,preview_urls:false,services:[{binding:'ASSETS',service:'catalog'}],
  d1_databases:[{binding:'DB',database_name:'fixture-db',database_id:'11111111-1111-4111-8111-111111111111'}]}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'local-trial-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const worker = readFileSync('dist/server/index.js')
  const directory = worker.toString().match(/\/catalog\/directory\/([a-f0-9]{64})\.json/)[1]
  const p = {target,entryHash:digest(readFileSync(config.main)),workerHash:digest(worker)}
  mkdirSync(join(dir,'bin'))
  writeFileSync(join(dir,'package.json'),JSON.stringify({name:'wrangler',version:wranglerVersion}))
  function cli(output,version = wranglerVersion) {
    writeFileSync(join(dir,'bin/wrangler.js'),`
      const fs = require('node:fs'), args = process.argv.slice(2)
      if (process.env.PRIVATE_MARKER || process.env.GITHUB_TOKEN || process.env.WRANGLER_SEND_METRICS !== 'false')
        throw Error('private-marker')
      if (args[0] === '--version') { console.log(${JSON.stringify(version)}); process.exit() }
      if (args[0] !== 'deploy' || !args.includes('--dry-run') || !args.includes('--keep-vars')
        || !args.includes('--outdir') || fs.existsSync('.env') || fs.existsSync('.git')
        || JSON.parse(fs.readFileSync('wrangler.json')).main !== 'cloudflare/entry.mjs'
        || !fs.existsSync('dist/server/index.js')) throw Error('private-marker')
      const dir = args[args.indexOf('--outdir')+1]
      fs.mkdirSync(dir,{recursive:true})
      fs.writeFileSync(dir+'/entry.js',${JSON.stringify(output)})
    `)
  }
  const body = worker.toString().replace('export default {','const room = {')+'\n'+
    readFileSync(config.main,'utf8').replace("import room from '../dist/server/index.js'",'')
  cli(body)
  return {p,cli,body,run:()=>localTrial(p,{config,directory},dir)}
}

test('Wrangler local trial isolates its process and hashes checked inputs and generated output',async t=>{
  const {run,p,body} = fixture(t)
  process.env.PRIVATE_MARKER = 'private-marker'
  t.after(()=>{delete process.env.PRIVATE_MARKER})
  const trial = run()
  assert.deepEqual(await trial.tool(),{version:wranglerVersion,compatible:true})
  const result = await trial.wrangler(args)
  assert.equal(result.outputHash,digest(body))
  assert.deepEqual(result.bundle,{sha:target,kind:'portable',config,entryHash:p.entryHash,workerHash:p.workerHash})
})

test('Wrangler rejects publish, extra flags, version drift, changed source and invalid bundles',async t=>{
  const {run,p,cli,body} = fixture(t)
  const rejects = (cmd=args)=>assert.rejects(run().wrangler(cmd),{message:'TRIAL_REJECTED'})
  await rejects(args.slice(0,-1))
  await rejects([...args,'--env','other'])
  cli(body,'latest')
  await rejects()
  cli('export default {}')
  await rejects()
  cli(body+' {')
  await rejects()
  cli(body)
  p.workerHash = '0'.repeat(64)
  await rejects()
})
