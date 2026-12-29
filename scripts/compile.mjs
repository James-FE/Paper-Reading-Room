import fs from 'node:fs'
import reading from './catalog/reading/edition.mjs'
import {facts,checked} from '../app/research-facts.js'
import {dirname} from 'node:path'
import {loadCatalog,encode,legacy,digest} from './catalog/load.mjs'
const read=f=>fs.readFileSync(f,'utf8')

// Shard names are content-addressed so a tab never joins two revisions by offset.
export function compile({collections},write,edition=reading){
 let count=0
 function emit(key,body){
  if(++count>20000||Buffer.byteLength(body)>25*1024*1024)throw Error('Static Assets limit: '+key)
  write(key,body)
  return key
 }
 function asset(dir,value){
  const text=encode(value)
  return emit('/catalog/'+dir+'/'+digest(text)+'.json',text)
 }
 const registry=new Map()
 for(const c of collections)c.ids.forEach((id,i)=>{
  if(!registry.has(id))registry.set(id,[id,c.papers[i].t,c.papers[i].doi??null,[]])
  registry.get(id)[3].push(c.collectionId)
 })
 const buckets=Array.from({length:Math.min(512,Math.ceil(registry.size/320))},()=>[])
 const hash=read('app/bucket.js')
 const bucket=new Function(hash+';return bucket')()
 for(const row of registry.values())buckets[bucket(row[0],buckets.length)].push(row)
 const lookup=buckets.map(b=>asset('lookup',b))
 const membership=buckets.map(b=>asset('members',b.map(([id,,,sets])=>[id,sets])))
 const v3=asset('legacy',collections.find(c=>c.collectionId===legacy).ids)
 const manifest=collections.map(({shards,papers,ids,guide,guideData,...meta})=>{
  if(guideData){
   const {entries,...directions}=guideData
   meta.venueTracks=meta.tracks
   Object.assign(meta,directions)
   papers=papers.map(p=>({...p,...entries[p.d]}))
  }
  const dir=meta.collectionId
  if(dir===edition.collection){
   const stamp=digest(JSON.stringify(papers.map(p=>[p.paperId??p.d,p.a])))
   if(stamp!==edition.signature)throw Error('Reading index byline mismatch')
   meta.institutions=edition.orgs
   papers=papers.map(p=>{
    const {authors,sections}=edition.papers[p.paperId??p.d]||{}
    return {...p,affiliations:authors,sections}
   })
  }
  const pages=[],details=[],search=[]
  for(let i=0;i<papers.length;i+=400){
   const group=papers.slice(i,i+400)
   pages.push(asset(dir+'/index',group.map(({b,zh,q,g,ev,sections,...p})=>({...p,sets:registry.get(p.paperId??p.d)[3]}))))
   search.push(asset(dir+'/search',group.map(p=>[p.paperId??p.d,p.b||'',p.zh||'',p.q||'',p.g||''])))
   for(let j=0;j<group.length;j+=80){
    details.push(asset(dir+'/detail',group.slice(j,j+80).map(({d,paperId,b,zh,q,g,ev,sections})=>({id:paperId??d,b,zh,q,g,ev,sections}))))
   }
  }
  const path=asset(dir+'/info',{...meta,pages,details,search,span:80})
  const {collectionId,year,venue,count,version}=meta
  return {collectionId,year,venue,count,version,path}
 })
 const root=asset('directory',{manifest,legacy,lookup})
 const html=read('app/index.html')
  .replace('/* CLOUD_STYLE */',()=>read('app/sync.css')+'\n'+read('app/backup.css')+'\n'+read('app/reproducibility.css')+'\n'+read('app/reading.css'))
  .replace('/* CLOUD_CODE */',()=>read('app/sync.js')+'\n'+read('app/backup.js'))
  .replace('/* LIBRARY */',()=>hash+'\n'+read('app/tags.js')+'\n'+read('app/team.js')+'\n'+read('app/reading.js')+'\nconst researchFacts='+encode(facts)+',researchDate='+encode(checked)+';\n'+read('app/reproducibility.js')+'\n'+read('app/cogsci-flash.js')+'\n'+read('app/library.js'))
  .replace('<!-- MANIFEST -->',()=>'<meta name="catalog" content="'+root+'">')
 new Function('return (async()=>{'+html.slice(html.lastIndexOf('<script>')+8,html.lastIndexOf('</script>'))+'})')
 return hash+'\n'+read('worker/index.js').replace("'SITE_HTML'",()=>JSON.stringify(html))
  .replace("'MEMBER_PATHS'",()=>encode(membership)).replace("'LEGACY_PATH'",()=>encode(v3)).replace("'LEGACY_ID'",()=>encode(legacy))
}

export function build(){
 const write=(key,body)=>{
  const file='dist/assets'+key
  fs.mkdirSync(dirname(file),{recursive:true})
  fs.writeFileSync(file,body)
 }
 const source=compile(loadCatalog(),write)
 fs.writeFileSync('dist/server/index.js',source)
}
if(process.argv[1]?.endsWith('compile.mjs'))build()
