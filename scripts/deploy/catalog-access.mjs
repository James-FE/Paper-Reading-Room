// Only cloudflared manages the Access session. Never forward its output to logs.
import {setTimeout as wait} from 'node:timers/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

const execute=promisify(execFile)
const jwt=/^[\w-]+\.[\w-]+\.[\w-]+$/
export function originOf(origin){
 if(!/^https:\/\/kdd2026-paper-desk\.[a-z0-9-]+\.workers\.dev$/.test(origin))throw Error('Invalid main origin')
 return origin
}

function childEnv(){
 const env={...process.env}
 for(const k of Object.keys(env))if(/TOKEN|SECRET|PASSWORD|API_KEY|SITE_SETTINGS|NODE_DEBUG/i.test(k))delete env[k]
 return env
}

export async function access(origin,stats,run=execute){
 originOf(origin)
 const env=childEnv()
 const cli=async(args,timeout)=>{
  try{
   const r=await run(process.env.CLOUDFLARED_BIN||'cloudflared',['access',...args],{env,timeout,windowsHide:false,maxBuffer:65536})
   return r.stdout.trim()
  }catch(e){
   if(e.code==='ENOENT')throw Error('Install cloudflared')
   return null
  }
 }
 const cached=()=>cli(['token','--app',origin],30000)
 let token=await cached()
 if(!jwt.test(token)){
  console.log('Complete Cloudflare Access login in your default browser.')
  stats.logins++
  if(await cli(['login','--quiet',origin],360000)===null)throw Error('Access login failed')
  token=await cached()
 }
 if(!jwt.test(token))throw Error('No Access session')
 return token
}

// Fixed arguments only. Compare deployment IDs as well as versions (including rollback).
export async function deployments(run=execute){
 const env={...childEnv(),WRANGLER_SEND_METRICS:'false',NO_COLOR:'1'}
 return Promise.all(['kdd2026-paper-desk','reading-room-catalog-static'].map(async name=>{
  const args=['--offline','wrangler@4.177.0','deployments','list','--name',name,'--json']
  const options={env,timeout:45000,windowsHide:true}
  const {stdout}=process.platform==='win32'
   ?await run('cmd.exe',['/d','/c','npx.cmd '+args.join(' ')],options)
   :await run('npx',args,options)
  const [latest]=JSON.parse(stdout).sort((a,b)=>Date.parse(b.created_on)-Date.parse(a.created_on))
  const [version]=latest.versions
  if(!latest.id||latest.versions.length!==1||!version.version_id||version.percentage!==100)
   throw Error('Uncertain deployment')
  return [latest.id,version.version_id]
 }))
}

function delay(header){
 if(header===null)return 1000
 const ms=/^\d+$/.test(header)?Number(header)*1000:Date.parse(header)-Date.now()
 if(!Number.isFinite(ms)||ms>60000)throw Error('Retry later')
 return Math.max(0,ms)
}

export function reader(origin,token,stats,request=fetch){
 originOf(origin)
 let resume=0
 return async path=>{
  if(path!=='/'&&!/^\/catalog\/(?:[a-z0-9-]+\/)+[a-f0-9]{64}\.json$/.test(path))throw Error('Invalid asset path')
  for(let attempt=0;attempt<3;attempt++){
   while(resume>Date.now())await wait(resume-Date.now())
   stats.requests++
   try{
    const response=await request(origin+path,{
     headers:{'cf-access-token':token},redirect:'manual',signal:AbortSignal.timeout(20000)
    })
    if([429,502,503,504].includes(response.status)){
     await response.body?.cancel()
     resume=Math.max(resume,Date.now()+delay(response.headers.get('retry-after')))
     continue
    }
    const type=response.headers.get('content-type')?.split(';')[0].trim()
    if(response.status!==200||type!==(path==='/'?'text/html':'application/json')){
     await response.body?.cancel()
     throw Error('Unexpected status or content type')
    }
    return Buffer.from(await response.arrayBuffer())
   }catch(e){
    if(!(e instanceof TypeError)&&e.name!=='TimeoutError')throw e
    if(attempt<2)await wait(250*(attempt+1))
   }
  }
  throw Error('Read retries exhausted')
 }
}
