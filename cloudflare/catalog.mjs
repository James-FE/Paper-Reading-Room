// No public route. Only the authenticated reader calls this service.
// It receives a fresh request without the user's cookies, headers, or notes.
export default {
 async fetch(request,env){
  const {pathname}=new URL(request.url)
  if(request.method!=='GET'||!/^\/catalog\/(?:[a-z0-9-]+\/)+[0-9a-f]{64}\.json$/.test(pathname)){
   return new Response(null,{status:404})
  }
  return env.FILES.fetch(new Request('https://catalog.invalid'+pathname))
 }
}
