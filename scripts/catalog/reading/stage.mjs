// Local, opt-in staging only. Never put a chapter into the public/CI build.
import fs from 'node:fs'
import {join,resolve,relative,isAbsolute} from 'node:path'
import {parseArgs} from 'node:util'
import {homedir} from 'node:os'
import {compile} from '../../compile.mjs'
import {digest,loadCatalog} from '../load.mjs'
import edition from '../../../app/reading-index.js'

const {values:{verify,previous}}=parseArgs({options:{verify:{type:'string'},previous:{type:'string'}}})
if(verify===''||previous==='')throw Error('Expected a non-empty option')
const home=process.env.PAPER_TOOLKIT_HOME||join(homedir(),'Paper-Toolkit')
const base=resolve(home,'reports','M1.9-C-dev')
const rel=relative(process.cwd(),base)
if(!verify&&(!rel||(!rel.startsWith('..')&&!isAbsolute(rel))))throw Error('Use an external research directory')
const files=new Map()
const source=compile(loadCatalog(),(path,data)=>files.set(path,data))
if(!verify&&source!==fs.readFileSync('dist/server/index.js','utf8'))throw Error('Run npm run build first')
const directory=[...files.keys()].find(path=>path.startsWith('/catalog/directory/')).split('/').pop().slice(0,64)
// For the first reading migration only. Recreate the pre-reading catalog
// from unchanged source data, and require the independently recorded old hash.
if(previous){
 const prior=new Map()
 compile(loadCatalog(),(path,data)=>prior.set(path,data),{})
 if(!/^[a-f0-9]{64}$/.test(previous)||!prior.has('/catalog/directory/'+previous+'.json'))throw Error('Previous catalog does not match')
 for(const [path,data] of prior)files.set(path,data)
}
const target=verify?resolve(verify):join(base,'assets-'+directory+(previous?'-with-'+previous:''))
let count=0
for(const [id,p] of Object.entries(edition.papers))for(const s of p.sections||[]){
 if(!s.hash)continue
 if(!['cc-by','https://creativecommons.org/licenses/by/4.0/'].includes(s.license)||!/^[a-f0-9]{64}$/.test(s.hash))throw Error('Unapproved section')
 const key='/catalog/reading/'+s.hash+'.json'
 const bytes=fs.readFileSync(verify?join(target,key):join(base,'bodies',s.hash+'.json'))
 const data=JSON.parse(bytes)
 if(digest(bytes)!==s.hash||data.paperId!==id||data.id!==id+'/'+s.kind||!Array.isArray(data.paragraphs)||
   !data.paragraphs.length||data.paragraphs.some(p=>typeof p!=='string'||!p.trim())||
   data.fingerprint!==digest(data.paragraphs.join('\n\n')))throw Error('Inconsistent section: '+id)
 files.set(key,bytes)
 count++
}
if(!count)throw Error('No licensed sections')
if(fs.existsSync(target)){
 if(fs.lstatSync(target).isSymbolicLink())throw Error('Invalid output')
 for(const path of fs.readdirSync(target,{recursive:true})){
  const file=join(target,path)
  if(fs.lstatSync(file).isSymbolicLink())throw Error('Link in output')
  if(!fs.statSync(file).isFile())continue
  const expected=files.get('/'+path.replaceAll('\\','/'))
  if(!expected||!fs.readFileSync(file).equals(Buffer.from(expected)))throw Error('Unexpected or modified asset')
 }
}
let size=0
for(const [key,value] of files){
 const file=join(target,key)
 if(!verify){
  fs.mkdirSync(resolve(file,'..'),{recursive:true})
  if(!fs.existsSync(file))fs.writeFileSync(file,value,{flag:'wx'})
 }
 size+=Buffer.byteLength(value)
 if(!key.endsWith('/'+digest(fs.readFileSync(file))+'.json'))throw Error('Bad digest')
}
for(const path of fs.readdirSync(target,{recursive:true})){
 const file=join(target,path)
 if(fs.lstatSync(file).isSymbolicLink()||fs.statSync(file).isFile()&&!files.has('/'+path.replaceAll('\\','/')))throw Error('Unexpected private file')
}
console.log({target,directory,previous,sections:count,files:files.size,bytes:size})
