import fs from 'node:fs'
import { loadCatalog,encode,legacy,digest } from './catalog/load.mjs'
const read=f=>fs.readFileSync(f,'utf8')
export function compile({collections}=loadCatalog()) {
  const index=Object.fromEntries(collections.map(c=>[c.collectionId,c.ids]))
  const chunks={}
  const manifest=collections.map(({shards,papers,ids,guide,guideData,...meta})=>{
    // Enrich the authenticated chunk at build time. The archived KDD rows remain unchanged.
    if(guideData){
      const {entries,...directions}=guideData
      meta.venueTracks=meta.tracks
      Object.assign(meta,directions)
      papers=papers.map(p=>({...p,...entries[p.d]}))
    }
    const data=encode(papers)
    const path='/catalog/'+meta.collectionId+'/'+digest(data)+'.json'
    chunks[path]=data
    return {...meta,path,items:papers.map((p,i)=>[ids[i],p.t,p.doi??null])}
  })
  const html=read('app/index.html')
    .replace('/* CLOUD_STYLE */',()=>read('app/sync.css')+'\n'+read('app/backup.css'))
    .replace('/* CLOUD_CODE */',()=>read('app/sync.js')+'\n'+read('app/backup.js'))
    .replace('/* LIBRARY */',()=>read('app/library.js'))
    .replace('<!-- MANIFEST -->',()=>'<script id="manifest" type="application/json">'+encode({legacy,manifest})+'</script>')
  if(!html.includes('function syncDesk(')||!html.includes('id="manifest"'))throw Error('Incomplete build')
  new Function(html.slice(html.lastIndexOf('<script>')+8,html.lastIndexOf('</script>')))
  return read('worker/index.js').replace("'SITE_HTML'",()=>JSON.stringify(html)).replace("'PAPER_CHUNKS'",()=>JSON.stringify(chunks)).replace("'COLLECTION_IDS'",()=>encode(index)).replace("'LEGACY_ID'",()=>encode(legacy))
}
if (process.argv[1]?.endsWith('compile.mjs')) fs.writeFileSync('dist/server/index.js',compile())
