const graph='https://graph.microsoft.com/v1.0/me/drive'
const appScope='https://graph.microsoft.com/Files.ReadWrite.AppFolder offline_access'
const text=new TextEncoder()
async function check(res,phase) {
 if(!res.ok) throw Error(phase+' HTTP '+res.status)
 return res
}
export async function refresh(client,token) {
 const response=await fetch('https://login.microsoftonline.com/consumers/oauth2/v2.0/token',{
  method:'POST',redirect:'manual',body:new URLSearchParams({client_id:client,grant_type:'refresh_token',refresh_token:token,scope:appScope})})
 const reply=await (await check(response,'refresh')).json()
 if(!reply.access_token||!reply.refresh_token||!reply.scope?.toLowerCase().split(' ').some(s=>s.split('/').at(-1)==='files.readwrite.appfolder'))throw Error('missing app folder grant or refresh token')
 return {access:reply.access_token,next:reply.refresh_token}
}
export async function appFolder(access) {
 const resp=await fetch(graph+'/special/approot',{redirect:'manual',headers:{Authorization:'Bearer '+access}})
 const info=await (await check(resp,'folder')).json()
 if(!info.folder||!info.id) throw Error('invalid folder')
 return info.id
}
export async function upload(access,folder,name,bytes) {
 const auth={Authorization:'Bearer '+access}
 const base=graph+'/items/'+encodeURIComponent(folder)+':/'+encodeURIComponent(name)+':/content'
 const put=await fetch(base+'?@microsoft.graph.conflictBehavior=fail',{method:'PUT',body:bytes,redirect:'manual',headers:{...auth,'Content-Type':'application/octet-stream'}})
 const receipt=put.status===409?await fetch(base.slice(0,-9),{headers:auth,redirect:'manual'}):put
 const item=await (await check(receipt,'upload')).json()
 if(!item.id || item.size!==bytes.byteLength || item.name!==name)throw Error('upload receipt mismatch')
 let read=await fetch(graph+'/items/'+encodeURIComponent(item.id)+'/content',{redirect:'manual',headers:auth})
 if([301,302,303,307,308].includes(read.status)){
   const dest=new URL(read.headers.get('Location'))
   if(dest.protocol!=='https:'||dest.username||dest.password)throw Error('download redirect rejected')
   read=await fetch(dest.href,{redirect:'follow'})
 }
 const received=new Uint8Array(await (await check(read,'verify')).arrayBuffer())
 if(received.length!==bytes.length||!received.every((v,i)=>v===bytes[i]))throw Error('ciphertext mismatch')
 return received
}
async function stateKey(key) {
 return crypto.subtle.importKey('raw',Uint8Array.from(atob(key),c=>c.charCodeAt(0)),'AES-GCM',false,['encrypt','decrypt'])
}
export async function encryptState(key,value) {
 const iv=crypto.getRandomValues(new Uint8Array(12))
 return {iv,cipher:await crypto.subtle.encrypt({name:'AES-GCM',iv},await stateKey(key),text.encode(value))}
}
export async function decryptState(key,{iv,cipher}) {
 return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv},await stateKey(key),cipher))
}
