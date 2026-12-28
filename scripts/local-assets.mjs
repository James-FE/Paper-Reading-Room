// Loopback preview and tests only. Match the production binding without exposing the filesystem.
import {readFile} from 'node:fs/promises'
const index=process.argv.indexOf('--reader-assets')
const directory=index>=0?process.argv[index+1]:'dist/assets'
export const ASSETS={async fetch(request){
 const path=new URL(request.url).pathname
 if(!/^\/catalog\/(?:[a-z0-9-]+\/)+[0-9a-f]{64}\.json$/.test(path))return new Response(null,{status:404})
 try{return new Response(await readFile(directory+path),{headers:{'Content-Type':'application/json'}})}
 catch{return new Response(null,{status:404})}
}}
