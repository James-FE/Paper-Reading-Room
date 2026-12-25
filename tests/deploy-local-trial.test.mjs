import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { wranglerVersion } from '../scripts/deploy/toolchain.mjs'
import { fixture,config,args } from './deploy-trial-fixture.mjs'
const digest = value => createHash('sha256').update(value).digest('hex')
const target = 'd'.repeat(40)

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
  await rejects(args.map(v=>v===target?'b'.repeat(40):v))
  cli(body,wranglerVersion,'env.DB (other) D1 Database\nenv.ASSETS (catalog) Worker')
  await rejects()
  cli(body,'latest')
  await rejects()
  cli('export default {}')
  await rejects()
  cli(body+' {')
  await rejects()
  cli(body.replace('meta[name=catalog]','meta[name=unused]'))
  await rejects()
  cli(body)
  p.workerHash = '0'.repeat(64)
  await rejects()
})
