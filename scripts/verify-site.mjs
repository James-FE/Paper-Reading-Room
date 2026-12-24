import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
const local = realpathSync(fileURLToPath(new URL('..',import.meta.url)))
const other = process.argv[2]
if (!other || realpathSync(resolve(other)) === local) throw Error('Supply a separate, freshly built hosted checkout')
const inventory = root => {
  const paths = ['server/index.js', ...readdirSync(join(root,'dist','drizzle')).filter(f=>f.endsWith('.sql')).sort().map(f=>'drizzle/'+f)]
  const manifest = JSON.parse(readFileSync(join(root,'dist','.openai','hosting.json'),'utf8'))
  if (manifest.d1 !== 'DB') throw Error('Unexpected database binding')
  return paths.map(path => [path, createHash('sha256').update(readFileSync(join(root,'dist',path))).digest('hex')])
}
const a = inventory(local), b = inventory(other)
if (JSON.stringify(a) !== JSON.stringify(b)) throw Error('Worker or SQL mismatch. Reconcile source changes before release.')
console.log('Worker and migrations match. Worker SHA-256', a[0][1])
