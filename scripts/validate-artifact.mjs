import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const workerPath = resolve(projectRoot, "dist/server/index.js");
const manifestPath = resolve(projectRoot, "dist/.openai/hosting.json");

const [source, manifest] = await Promise.all([
  readFile(workerPath, "utf8"),
  readFile(manifestPath, "utf8"),
]);
JSON.parse(manifest);

// A data URL forces ESM parsing even though the generated output has no package.json.
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const workerModule = await import(moduleUrl);
assert.equal(
  typeof workerModule.default?.fetch,
  "function",
  `${pathToFileURL(workerPath)} must export default.fetch`,
);

console.log("Artifact is valid ESM and exports default.fetch");

const {readdir}=await import('node:fs/promises')
const {createHash}=await import('node:crypto')
const dir=resolve(projectRoot,'dist/assets')
const files=(await readdir(dir,{recursive:true,withFileTypes:true})).filter(f=>f.isFile())
assert(files.length>0&&files.length<=20000)
for(const file of files){
 const bytes=await readFile(resolve(file.parentPath,file.name))
 assert(bytes.length<=25*1024*1024)
 assert.equal(file.name,createHash('sha256').update(bytes).digest('hex')+'.json')
 JSON.parse(bytes)
}
console.log('Verified static files:',files.length)
