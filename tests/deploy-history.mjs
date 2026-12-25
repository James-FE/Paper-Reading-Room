import test from 'node:test'
import assert from 'node:assert/strict'
import { plan } from '../scripts/deploy/plan.mjs'
const stable = 'cb41eefb18625b76208549f7016e3cbb2a82122d'
const target = '2d578bde65a97e6bf2fb6a9b67324c6a466ddfa1'

test('A01 same known commit skips without building or issuing any remote operation', () => {
  const result = plan(stable, stable)
  assert.equal(result.status, 'SKIPPED')
  assert.equal(result.level, 'L0')
  assert.equal(result.workerHash, undefined)
})

test('A02 fixed README history produces identical clean builds and keeps stable SHA', () => {
  const result = plan(stable, target)
  assert.equal(result.status, 'SKIPPED', result.reason)
  assert.equal(result.level, 'L0')
  assert.equal(result.stable, stable)
  assert.equal(result.target, target)
  assert.match(result.workerHash, /^[a-f0-9]{64}$/)
  for (const part of ['directory','members','lookup','legacy'])
    assert.ok(result.assets.some(([path]) => path.startsWith('catalog/' + part + '/')))
})
