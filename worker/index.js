// Catalog access is behind the same identity gate as the reader.
const page = 'SITE_HTML';
const memberPaths='MEMBER_PATHS',legacyPath='LEGACY_PATH',legacy='LEGACY_ID';
const indexCache=new Map();
async function readIndex(request,assets,path){
 if(indexCache.has(path))return indexCache.get(path);
 const res=await assets.fetch(new Request(new URL(path,request.url)));
 if(!res.ok)throw Error('Catalog index unavailable');
 const rows=await res.json();
 const index=path===legacyPath?rows:new Map(rows);
 if(indexCache.size>=16)indexCache.delete(indexCache.keys().next().value);
 indexCache.set(path,index);
 return index
}
const json=(o,status=200)=>Response.json(o,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const validInt=x=>Number.isSafeInteger(x)&&x>=0;
function validRecord(m){
 return m&&validInt(m.time)&&typeof m.read==='boolean'&&typeof m.star==='boolean'&&
 [m.why,m.note,m.tag].every(t=>typeof t==='string'&&t.length<=100000)&&
 (m.score===null||validInt(m.score)&&m.score>=1&&m.score<=10)&&Object.keys(m).length===7;
}
const unpack=r=>({doi:r.doi,rev:r.rev,saved:r.saved,m:JSON.parse(r.body)});
async function api(request,db,user,assets){
 if(!user)return json({error:'sign_in'},401);
 const protocol=request.headers.get('x-desk'),modern=protocol==='4';

 // Filter before LIMIT, including backup watermarks. Newer records stay readable
 // in v4 even if metadata has not arrived or was removed from this build.
 const where=(alias='')=>modern?'':(' AND '+alias+'doi IN (SELECT value FROM json_each(?))');
 const bind=(sql,...args)=>db.prepare(sql).bind(...args,...(modern?[]:[oldJSON]));
 if(request.method!=='POST'||!['3','4'].includes(protocol)||request.headers.get('content-type')!=='application/json'||['cross-site','same-site'].includes(request.headers.get('sec-fetch-site')))return json({error:'origin'},403);
 if(Number(request.headers.get('content-length'))>1800000)return json({error:'size'},413);
 const raw=await request.text();
 if(raw.length>1700000)return json({error:'size'},413);
 let o;try{o=JSON.parse(raw)}catch{return json({},400)}
 const old=modern?null:await readIndex(request,assets,legacyPath);
 const oldJSON=modern?null:JSON.stringify(old);
 const dois=new Set(old),membership=new Map();
 if(modern&&(o?.act==='push'||o?.act==='history')){
  if(o.act==='push'&&(!Array.isArray(o.rows)||o.rows.length>40))return json({},400);
  const keys=o.act==='history'?[o.doi]:[...o.rows.map(r=>r?.doi),...(o.pos?[o.pos.doi]:[])];
  if(keys.some(id=>typeof id!=='string'))return json({},400);
  const groups=new Map();
  for(const id of keys){
   const path=memberPaths[bucket(id,memberPaths.length)];
   if(!groups.has(path))groups.set(path,[]);
   groups.get(path).push(id)
  }
  await Promise.all([...groups].map(async([path,ids])=>{
   const index=await readIndex(request,assets,path);
   for(const id of ids)if(index.has(id)){dois.add(id);membership.set(id,index.get(id))}
  }))
 }
 if(o?.act==='backupDays'&&validInt(o.after)){
  // Only the three substantive fields trigger a backup. A revision can clear a previous value.
  // Read the high-water mark and the changed days from a single snapshot of this owner.
  const [mark,changed]=await db.batch([
   bind('SELECT COALESCE(MAX(rev),0) AS head FROM desk_history WHERE owner=?'+where(),user),
   bind(`SELECT date(h.saved / 1000,'unixepoch','+8 hours') AS day, MAX(h.rev) AS rev
      FROM desk_history h LEFT JOIN desk_history p
        ON p.owner=h.owner AND p.rev=(SELECT MAX(b.rev) FROM desk_history b
          WHERE b.owner=h.owner AND b.doi=h.doi AND b.rev<h.rev)
      WHERE h.owner=? AND h.rev>? AND (
       COALESCE(json_extract(h.body,'$.why'),'') != COALESCE(json_extract(p.body,'$.why'),'') OR
       COALESCE(json_extract(h.body,'$.note'),'') != COALESCE(json_extract(p.body,'$.note'),'') OR
       json_extract(h.body,'$.score') IS NOT json_extract(p.body,'$.score'))
      ${where('h.')} GROUP BY day ORDER BY rev`,user,o.after)
  ]);
  return json({head:mark.results[0].head,days:changed.results});
 }
 if(o?.act==='backupSnapshot'&&validInt(o.rev)&&validInt(o.after)){
  // Pin all pages to the same revision, even if new edits arrive on another device mid-export.
  const {results}=await bind(`SELECT h.rev,h.doi,h.saved,h.body FROM desk_history h
   WHERE h.owner=? AND h.rev>? AND h.rev<=?
    AND NOT EXISTS (SELECT 1 FROM desk_history n WHERE n.owner=h.owner AND n.doi=h.doi AND n.rev>h.rev AND n.rev<=?)
    ${where('h.')} ORDER BY h.rev LIMIT 60`,user,o.after,o.rev,o.rev).all();
  return json({rows:results.map(unpack),more:results.length===60});
 }
 if(o?.act==='history'&&dois.has(o.doi)){
  const {results}=await db.prepare('SELECT * FROM desk_history WHERE owner=? AND doi=? ORDER BY rev DESC LIMIT 20').bind(user,o.doi).all();
  return json({rows:results.map(unpack)});
 }
 if(o?.act==='pull'&&validInt(o.after)){
  // Page by revision, not by paper. A concurrent write will be included on this or a later page.
  const [list,pos,sets]=await db.batch([
   bind('SELECT doi,rev,body,saved FROM desk_history AS h WHERE owner=? AND rev>? AND NOT EXISTS (SELECT 1 FROM desk_history AS n WHERE n.owner=h.owner AND n.doi=h.doi AND n.rev>h.rev) '+where('h.')+' ORDER BY rev LIMIT 80',user,o.after),
   db.prepare('SELECT body FROM desk_position WHERE owner=?').bind(user),
   ...(modern?[db.prepare('SELECT body FROM desk_collection_position WHERE owner=? ORDER BY stamp DESC,collection_id').bind(user)]:[])
  ]);
  const fallback=pos.results.length?JSON.parse(pos.results[0].body):null;
  const positions=sets?.results.map(r=>JSON.parse(r.body))||[];
  if(modern&&fallback&&!positions.some(p=>p.collectionId===legacy))positions.push({...fallback,collectionId:legacy});
  return json({now:Date.now(),rows:list.results.map(unpack),more:list.results.length===80,
    pos:modern?(positions[0]||null):fallback,...(modern?{positions}:{})});
 }
 if(o?.act!=='push'||!Array.isArray(o.rows)||o.rows.length>40||(!o.rows.length&&!o.pos))return json({},400);
 const seen=new Set(),batch=[];
 const now=Date.now();
 for(const r of o.rows){
  if(!r||!dois.has(r.doi)||seen.has(r.doi)||!validInt(r.rev)||!validRecord(r.m))return json({},400);
  seen.add(r.doi);
  // Compare-and-append in one statement. Stale updates never erase newer versions.
  batch.push(db.prepare('INSERT INTO desk_history (owner,doi,body,saved) SELECT ?,?,?,? WHERE COALESCE((SELECT MAX(rev) FROM desk_history WHERE owner=? AND doi=?),0)=? RETURNING rev').bind(user,r.doi,JSON.stringify(r.m),now,user,r.doi,r.rev));
 }
 if(o.pos){
  let p=o.pos;
  if(!dois.has(p.doi)||!validInt(p.stamp)||JSON.stringify(p).length>6000)return json({},400);
  p.stamp=Math.min(p.stamp,now+30000);
  if(modern){
   if(typeof p.collectionId!=='string'||!membership.get(p.doi)?.includes(p.collectionId))return json({},400);
   batch.push(db.prepare('INSERT INTO desk_collection_position(owner,collection_id,stamp,body) VALUES(?,?,?,?) ON CONFLICT(owner,collection_id) DO UPDATE SET stamp=excluded.stamp,body=excluded.body WHERE excluded.stamp>desk_collection_position.stamp').bind(user,p.collectionId,p.stamp,JSON.stringify(p)));
  }else batch.push(db.prepare('INSERT INTO desk_position(owner,stamp,body) VALUES(?,?,?) ON CONFLICT(owner) DO UPDATE SET stamp=excluded.stamp, body=excluded.body WHERE excluded.stamp>desk_position.stamp').bind(user,p.stamp,JSON.stringify(p)));
 }
 const result=await db.batch(batch);
 return json({ack:o.rows.map((r,i)=>result[i].results[0]?.rev||0),saved:now});
}
export default {
 async fetch(request,env){
  const u=new URL(request.url);
  if(request.method==='GET'&&u.pathname.startsWith('/catalog/')){
   if(!request.headers.get('oai-authenticated-user-id'))return json({error:'sign_in'},401);
   const file=await env.ASSETS.fetch(new Request(u));
   if(file.status!==200)return new Response(null,{status:404});
   return new Response(file.body,{headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}})
  }
  if(u.pathname==='/api/desk'){
   try{return await api(request,env.DB,request.headers.get('oai-authenticated-user-id'),env.ASSETS)}
   catch(e){console.error('desk storage unavailable',e.name);return json({error:'storage'},503)}
  }
  if(u.pathname==='/'||u.pathname==='/index.html')return new Response(page,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
  return new Response('Not found',{status:404});
 }
};
