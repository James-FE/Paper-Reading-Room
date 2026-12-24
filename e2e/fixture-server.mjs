// This separate loopback server can only serve synthetic, in-memory test data.
import {createServer} from 'node:http'
import {localDB} from '../scripts/local-db.mjs'
import {server,seed,api} from '../tests/collections-fixture.mjs'
const worker=await server(), DB=localDB()
if(process.argv.includes('--seed'))await seed(api(worker,DB))
const local=createServer(async(req,res)=>{
 try{
  let body='';req.setEncoding('utf8');for await(const s of req)body+=s
  const request=new Request('http://localhost'+req.url,{method:req.method,headers:{...req.headers,'oai-authenticated-user-id':'sample'},body:body||undefined})
  const out=await worker.fetch(request,{DB})
  res.writeHead(out.status,Object.fromEntries(out.headers));res.end(Buffer.from(await out.arrayBuffer()))
 }catch{res.writeHead(500);res.end()}
}).listen(0,'127.0.0.1',()=>process.send({port:local.address().port}))
