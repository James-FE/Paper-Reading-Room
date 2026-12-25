// Run only on a trusted terminal. No credentials are accepted in command arguments or printed.
import fs from 'node:fs'
import {randomBytes,randomUUID} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {appFolder,refresh} from './job/transfer.mjs'
const client=process.env.READING_ROOM_CLIENT_ID
if(!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(client??''))throw Error('Set READING_ROOM_CLIENT_ID to the registered application ID.')
if(fs.existsSync('secrets/grant.json'))throw Error('Existing grant file, refusing to overwrite.')
const scope='https://graph.microsoft.com/Files.ReadWrite.AppFolder offline_access'
const post=async (path,params)=>{
 const r=await fetch('https://login.microsoftonline.com/consumers/oauth2/v2.0/'+path,{method:'POST',redirect:'error',body:new URLSearchParams({client_id:client,...params})})
 const data=await r.json()
 return data
}
const d=await post('devicecode',{scope})
if(!d.user_code||!d.device_code||!d.verification_uri||!d.expires_in)throw Error('Failed to initiate the Microsoft device flow. Check app configuration.')
const url=new URL(d.verification_uri)
if(url.protocol!=='https:'||!['login.microsoftonline.com','www.microsoft.com','microsoft.com','microsoft.com.cn','aka.ms','login.live.com'].includes(url.hostname))throw Error('Unexpected verification destination')
const limit=Date.now()+d.expires_in*1000
let interval=Math.max(5,d.interval||5)
const pair='secrets/pair.json'
try{
 fs.writeFileSync(pair,JSON.stringify({url:d.verification_uri,code:d.user_code}),{flag:'wx',mode:0o600})
 console.log('Use the Microsoft verification page and temporary user code in the private local pairing file. Do not share it.')
 while(Date.now()<limit){
  await wait(interval*1000)
  const t=await post('token',{grant_type:'urn:ietf:params:oauth:grant-type:device_code',device_code:d.device_code})
  if(t.error==='authorization_pending')continue
  if(t.error==='slow_down'){interval+=5;continue}
  if(!t.refresh_token)throw Error('No offline grant. Check sign-in and public client settings.')
  const {next,access}=await refresh(client,t.refresh_token)
  const folder=await appFolder(access)
  fs.writeFileSync('secrets/grant.json',JSON.stringify({CLIENT_ID:client,GRANT_VERSION:randomUUID(),STATE_KEY:randomBytes(32).toString('base64'),REFRESH_SEED:next,FOLDER_ID:folder}),{flag:'wx',mode:0o600})
  console.log('OneDrive app folder and offline access verified. Deploy using the sealed Worker secrets channel.')
  break
 }
 if(!fs.existsSync('secrets/grant.json'))throw Error('Authorization expired')
}finally{fs.rmSync(pair,{force:true})}
