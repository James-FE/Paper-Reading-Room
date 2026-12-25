import {DurableObject} from 'cloudflare:workers'
import {snapshot} from './snapshot.mjs'
import {refresh,appFolder,upload,encryptState,decryptState} from './transfer.mjs'

const chunkSize=96*1024
export class Vault extends DurableObject {
 async stage(day) {
  return this.ctx.blockConcurrencyWhile(async()=>{
   const store=this.ctx.storage,env=this.env
   if(await store.get('done:'+day)||await store.get('pending:'+day))return
   const bytes=await snapshot(env.SOURCE)
   const name='ReadingRoom-D1-'+day+'-'+crypto.randomUUID()+'.sql'
   await store.transaction(async tx=>{
     for(let i=0;i<bytes.length;i+=chunkSize)await tx.put('file:'+day+':'+i,bytes.slice(i,i+chunkSize))
     await tx.put('pending:'+day,{day,name,size:bytes.length})
   })
  })
 }
 async flush() {
  return this.ctx.blockConcurrencyWhile(async()=>{
   const store=this.ctx.storage,env=this.env
   const pending=await store.list({prefix:'pending:',limit:1})
   if(!pending.size)return 'verified'
   if(!env.GRANT_VERSION)return 'queued (OneDrive authorization pending)'
   const {day,name,size}=pending.values().next().value
   const bytes=new Uint8Array(size)
   for(let i=0;i<size;i+=chunkSize){
    const chunk=await store.get('file:'+day+':'+i)
    if(chunk?.length!==Math.min(size-i,chunkSize))throw Error('invalid pending file')
    bytes.set(chunk,i)
   }
   const slot='token:'+env.GRANT_VERSION
   const prev=await store.get(slot)
   const token=prev?await decryptState(env.STATE_KEY,prev):env.REFRESH_SEED
   const {access,next}=await refresh(env.CLIENT_ID,token)
   await store.put(slot,await encryptState(env.STATE_KEY,next))
   const folder=await appFolder(access)
   if(folder!==env.FOLDER_ID)throw Error('unexpected destination')
   await upload(access,folder,name,bytes)
   await store.transaction(async tx=>{
    await tx.put('done:'+day,{day,name,size})
    await tx.delete('pending:'+day)
    for(let i=0;i<size;i+=chunkSize)await tx.delete('file:'+day+':'+i)
   })
   return 'uploaded and verified'
  })
 }
}
export default {
 async scheduled(event,env) {
  const day=new Date(event.scheduledTime+8*3600000).toISOString().slice(0,10)
  const vault=env.VAULT.getByName('weekly')
  for(let i=0;i<3;i++) {
    try {
      await vault.stage(day)
      for(let j=0;j<3;j++){
        const status=await vault.flush()
        console.log('SQL D1 backup: '+status)
        if(status!=='uploaded and verified')break
      }
      return
    } catch(e) {
      const safe=/^(refresh|folder|upload|verify) HTTP [0-9]{3}$/.test(e.message)?e.message:'snapshot, credential or verification error'
      if(i===2)throw Error('Backup failed: '+safe)
      await new Promise(resolve=>setTimeout(resolve,4000*(i+1)))
    }
  }
 }
}
