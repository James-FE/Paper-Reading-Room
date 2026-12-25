// Only the separate workspace preview lacks a native ASSETS binding.
// Keep its private project config and self-contained entry, never use this adapter on Cloudflare.
import {readFileSync,writeFileSync,readdirSync,copyFileSync} from 'node:fs'
import {join,relative,sep} from 'node:path'
const manifest=JSON.parse(readFileSync('dist/.openai/hosting.json','utf8'))
if(manifest.project_id==='REPLACE_WITH_YOUR_OWN_SITES_PROJECT_ID')process.exit(0)
const root='dist/assets',entry='dist/server/index.js'
const catalog={}
for(const item of readdirSync(root,{recursive:true,withFileTypes:true})){
 if(!item.isFile())continue
 if(!/^[a-f0-9]{64}\.json$/.test(item.name))throw Error('Unexpected resource')
 const path=join(item.parentPath,item.name)
 catalog['/'+relative(root,path).split(sep).join('/')]=readFileSync(path,'utf8')
}
copyFileSync(entry,'dist/server/core.js')
const code=readFileSync(entry,'utf8').replace('export default {','const reader = {')
writeFileSync(entry,code+'\nconst catalog='+JSON.stringify(catalog)+`;
const previewAssets={fetch(request){
 const body=catalog[new URL(request.url).pathname];
 return new Response(body,{status:body?200:404})
}};
export default {fetch(request,env,ctx){return reader.fetch(request,{DB:env.DB,ASSETS:previewAssets},ctx)}};
`)
