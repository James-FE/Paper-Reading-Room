// Dedicated single-user deployment. Never trust an identity header from an Internet client.
import room from '../dist/server/index.js'
const reject=()=>new Response('Access denied',{status:403,headers:{'Cache-Control':'no-store'}})
export default {
 async fetch(request,env,ctx) {
  const owner=env.OWNER_EMAIL?.trim().toLowerCase()
  if(!owner||!ctx?.access||typeof ctx.access.getIdentity!=='function')return reject()
  let identity
  try {identity=await ctx.access.getIdentity()}catch{return reject()}
  if(typeof identity?.email!=='string'||identity.email.trim().toLowerCase()!==owner)return reject()
  const h=new Headers(request.headers)
  h.set('oai-authenticated-user-id','personal-v1')
  const response=await room.fetch(new Request(request,{headers:h}),env,ctx)
  const out=new Response(response.body,response)
  out.headers.set('Cache-Control','private, no-store')
  return out
 }
}
