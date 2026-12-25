import {ASSETS} from './local-assets.mjs'
// Local preview only. All fixture data lives in a disposable, in-memory SQLite database.
import {createServer} from 'node:http'
import {localDB} from './local-db.mjs'
import worker from '../dist/server/index.js'
const env={ASSETS,DB:localDB()};
const preview = createServer(async(req,res)=>{
 try{
  let body='';req.setEncoding('utf8');for await(const s of req)body+=s;
  const request=new Request('http://localhost'+req.url,{method:req.method,headers:{...req.headers,'oai-authenticated-user-id':'local-preview'},body:body||undefined});
  const out=await worker.fetch(request,env);
  res.writeHead(out.status,Object.fromEntries(out.headers));res.end(Buffer.from(await out.arrayBuffer()))
 }catch{res.writeHead(500);res.end()}
}).listen(Number(process.argv.includes('--port')?process.argv[process.argv.indexOf('--port')+1]:process.env.PORT||4173),'127.0.0.1')
// E2E forks use an OS-assigned loopback port and a fresh database for each test.
if (process.send) preview.once('listening', () => process.send({port:preview.address().port}))
