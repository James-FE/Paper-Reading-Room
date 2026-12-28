// Local, opt-in staging only. Never put a chapter into the public/CI build.
import fs from 'node:fs'
import {join,resolve,relative,isAbsolute} from 'node:path'
import {homedir} from 'node:os'
import {compile} from '../../compile.mjs'
import {digest,loadCatalog} from '../load.mjs'
import edition from '../../../app/reading-index.js'

const home=process.env.PAPER_TOOLKIT_HOME||join(homedir(),'Paper-Toolkit')
const base=resolve(home,'reports','M1.9-C-dev')
const rel=relative(process.cwd(),base)
if(!rel||(!rel.startsWith('..')&&!isAbsolute(rel)))throw Error('Use an external research directory')
const files=new Map()
const source=compile(loadCatalog(),(path,data)=>files.set(path,data))
if(source!==fs.readFileSync('dist/server/index.js','utf8'))throw Error('Run npm run build first')
const directory=[...files.keys()].find(path=>path.startsWith('/catalog/directory/')).split('/').pop().slice(0,64)
let count=0
for(const [id,p] of Object.entries(edition.papers))for(const s of p.sections||[]){
 if(!s.hash)continue
 if(!['cc-by','https://creativecommons.org/licenses/by/4.0/'].includes(s.license)||!/^[a-f0-9]{64}$/.test(s.hash))throw Error('Unapproved section')
 const bytes=fs.readFileSync(join(base,'bodies',s.hash+'.json'))
 const data=JSON.parse(bytes)
 if(digest(bytes)!==s.hash||data.paperId!==id||data.id!==id+'/'+s.kind||!data.paragraphs.length||
   data.fingerprint!==digest(data.paragraphs.join('\n\n')))throw Error('Inconsistent section: '+id)
 files.set('/catalog/reading/'+s.hash+'.json',bytes)
 count++
}
if(!count)throw Error('No licensed sections')
const target=join(base,'assets-'+directory)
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
 fs.mkdirSync(resolve(file,'..'),{recursive:true})
 if(!fs.existsSync(file))fs.writeFileSync(file,value,{flag:'wx'})
 size+=Buffer.byteLength(value)
 if(!key.endsWith('/'+digest(fs.readFileSync(file))+'.json'))throw Error('Bad digest')
}
for(const path of fs.readdirSync(target,{recursive:true})){
 const file=join(target,path)
 if(fs.lstatSync(file).isSymbolicLink()||fs.statSync(file).isFile()&&!files.has('/'+path.replaceAll('\\','/')))throw Error('Unexpected private file')
}
console.log({target,sections:count,files:files.size,bytes:size})
