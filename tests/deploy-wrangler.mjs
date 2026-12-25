import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { localTrial } from '../scripts/deploy/local-trial.mjs'
import { wranglerVersion } from '../scripts/deploy/toolchain.mjs'
import { fixture,config,args } from './deploy-trial-fixture.mjs'

test('official pinned Wrangler builds the guarded entry and verifies the catalog offline',async t=>{
  const {p,directory} = fixture(t)
  const trial = localTrial(p,{config,directory},join(process.env.RUNNER_TEMP,'node_modules','wrangler'))
  assert.deepEqual(trial.tool(),{version:wranglerVersion,compatible:true})
  const result = await trial.wrangler(args)
  assert.equal(result.ok,true)
  assert.equal(result.version,wranglerVersion)
  assert.deepEqual(result.bundle.config,config)
  assert.match(result.outputHash,/^[a-f0-9]{64}$/)
})
