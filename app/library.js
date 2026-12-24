// The v1 cache keys and raw DOI values remain usable by older installations.
const {manifest,legacy}=JSON.parse($('manifest').textContent);
const collections=new Map(), byId=new Map(), M=Object.create(null), prefix='kdd26.desk.v1:',size=40;
const views={lib:'全部论文',unread:'未读',read:'已读',star:'我的收藏',note:'有笔记'};
let activeSet,papers,track,visibleIds;
const titleOf=c=>c.venue+' '+c.year;
function adapt(p,c,i){
 const d=p.paperId??p.d,doi=p.doi??(d.startsWith('10.')?d:null);
 const url=p.url||(doi?'https://doi.org/'+doi:null);
 const source=c.adapter==='kdd'?(p.s?'https://www.semanticscholar.org/paper/'+p.s:'https://api.openalex.org/works/'+url):p.sourceUrl||url;
 const sourceName=c.adapter==='kdd'?(p.s?'Semantic Scholar':'OpenAlex'):p.sourceName||c.venue;
 const hint=c.adapter==='kdd'&&d==='10.1145/3770855.3828560'?'官网标注因调整作者顺序而撤回旧编号 10.1145/3770855.3818478，此处为正式条目。':'';
 const row={a:'',b:'',alt:'',k:'',c:'',zh:'',q:'',g:'',ev:[],top:[[],[]],...p,d,doi,url,source,sourceName,hint,i};
 if(c.subgroups){
  const parents=Object.entries(c.subgroups).filter(([,keys])=>keys.some(k=>p.subjects.includes(k))).map(([key])=>key);
  row.tier=p.k==='games'?'priority':p.k;
  row.facets=[...parents,...p.subjects,row.tier];
  row.top=[row.facets.slice(0,-1).map(k=>c.tracks[k]),p.top[1]];
  row.signals=p.top[0];
 }
 row.w=[row.t,row.alt,row.b,row.a,d,doi,row.z,row.zh,row.q,row.g,...row.top.flat(),...(row.signals||[]),row.program,c.cycles?.[row.c]].join('\n').toLowerCase();
 return row
}
async function ensureCollection(c){
 if(c.rows)return;
 const res=await fetch(c.path,{credentials:'same-origin',cache:'no-store',redirect:'error'});
 if(!res.ok)throw Error('加载失败');
 const data=await res.json();
 if(data.length!==c.count||data.some((p,i)=>(p.paperId??p.d)!==c.items[i][0]))throw Error('目录不匹配');
 c.rows=data.map((p,i)=>adapt(p,c,i));
 c.lookup=new Map(c.rows.map(p=>[p.d,p]))
}
async function initLibrary(){
 for(const c of manifest){
  const id=c.collectionId;
  collections.set(id,c);
  $('collection').add(new Option(titleOf(c),id));
  c.ids=new Set();
  for(const [d,t,doi] of c.items){
   c.ids.add(d);
   if(!byId.has(d))byId.set(d,{d,t,z:t,doi:doi??(d.startsWith('10.')?d:null),collections:[]});
   byId.get(d).collections.push(id)
  }
 }
 for(const [id] of byId) M[id]=readCache(id)||{};
 for(const meta of readCache('unresolved')||[]){
  const id=meta.paperId;
  if(!byId.has(id)&&readCache(id))rememberUnknown(id,readCache(id),meta)
 }
 const initial=collections.get(readCache('activeSet'))||collections.get(legacy);
 await ensureCollection(initial);
 activate(initial.collectionId);
 $('collection').onchange=()=>switchCollection($('collection').value)
}
function readCache(k){try{return JSON.parse(localStorage.getItem(prefix+k))}catch{return null}}
function rememberUnknown(id,m,meta={}){
 if(!byId.has(id))byId.set(id,{d:id,t:meta.title||id,z:meta.title||id,doi:meta.doi??null,collections:meta.collections||[],unresolved:true});
 M[id]=m;
 return store('unresolved',[...byId.values()].filter(p=>p.unresolved).map(p=>({paperId:p.d,title:p.t,doi:p.doi,collections:p.collections})))
}
function activate(id){
 activeSet=collections.get(id)||collections.get(legacy);
 papers=activeSet.rows;track=activeSet.tracks||{};visibleIds=activeSet.lookup;
 $('collection').value=activeSet.collectionId;
 const provisional=activeSet.collectionId==='cogsci-2026';
 $('tracks').previousElementSibling.textContent=provisional?'研究方向 · 可交叉':'会议赛道';
 $('order').options[0].textContent=provisional?'推荐顺序':'官网顺序';
 $('venues').replaceChildren(...manifest.map(c=>{
  const button=document.createElement('button'),count=document.createElement('span');
  button.textContent=titleOf(c);
  count.textContent=num(c.count);
  count.className='count';
  button.append(count);
  button.classList.toggle('on',id===c.collectionId);
  button.setAttribute('aria-pressed',String(id===c.collectionId));
  button.onclick=()=>switchCollection(c.collectionId);
  return button
 }));
 $('venues').parentElement.hidden=manifest.length<2;
 document.title=titleOf(activeSet)+' · 论文阅览室';
 $('tracks').parentElement.hidden=!Object.keys(track).length;
 const cycles=Object.entries(activeSet.cycles||{});
 $('cycleBlock').hidden=!cycles.length;
 const heading=provisional?'官方日程':'录用批次';
 $('cycleBlock').querySelector('.caption').textContent=heading;
 $('cycle').setAttribute('aria-label',heading);
 $('cycle').replaceChildren(new Option(provisional?'全部场次与主题':'全部批次',''));
 const rail=$('rail');
 rail.classList.toggle('research',provisional);
 if(provisional)$('venues').parentElement.after($('tracks').parentElement,$('cycleBlock'));
 else $('rating').closest('section').after($('tracks').parentElement,$('cycleBlock'));
 for(const [k,v] of cycles)$('cycle').add(new Option(v+' · '+num(papers.filter(p=>p.c===k).length)+' 篇',k))
}
async function switchCollection(id){
 if(id===activeSet.collectionId)return;
 note(false);closeRail();interaction=true;
 $('collection').disabled=true;
 const frame=document.querySelector('.frame');
 frame.inert=true;
 try{
  $('cloudText').textContent='加载论文…';
  await ensureCollection(collections.get(id))
 }catch{
  $('collection').value=activeSet.collectionId;
  say('无法加载该届，请检查网络或重新登录');return
 }finally{frame.inert=false;$('collection').disabled=false;paint()}
 const target=positions[id];
 restoring=true;
 try{activate(id);clearAll();if(target)restorePosition(target)}finally{restoring=false}
 position(current);paint()
}
function sourceInfo(){
 const c=activeSet;
 modal('数据来源与说明','<p><a href="'+esc(c.source)+'" target="_blank" rel="noopener noreferrer">'+esc(titleOf(c))+'</a> · '+num(c.count)+' 篇 · '+esc(c.asOf)+'</p><p>'+esc(c.scope)+'</p>'+(c.notes||[]).map(n=>'<p>'+esc(n)+'</p>').join(''))
}
function recordEntry(p,m) {
 return {paperId:p.d,doi:p.doi??(p.d.startsWith('10.')?p.d:null),title:p.t,collections:p.collections||[],...plain(m)}
}
function exportDesk(scope='all'){
 const entries=(scope==='all'?[...byId.values()]:papers.map(p=>byId.get(p.d))).filter(p=>state(p).time).map(p=>recordEntry(p,state(p)));
 return {format:'reading-room-2',scope,collections:manifest.map(({collectionId,venue,year,version})=>({collectionId,venue,year,version})),entries}
}
function dump(scope='all'){
 const obj=exportDesk(scope);
 download('阅读备份-'+new Date().toISOString().slice(0,10)+'.json',JSON.stringify(obj,null,2),'application/json',scope==='all'?'全库':scope)
}
function parseBackup(obj,library){
 const modern=obj?.format==='reading-room-2';
 if(!modern&&obj?.format!=='kdd26-desk-1'||!Array.isArray(obj.entries))throw Error('format');
 if(modern&&(typeof obj.scope!=='string'||!Array.isArray(obj.collections)))throw Error('scope');
 const seen=new Set();
 return obj.entries.map(x=>{
  const id=modern?x.paperId:x.doi;
  if(typeof id!=='string'||! /^(10\.\d{4,9}\/|[a-z][a-z0-9-]*:)[^\s<>"]+$/.test(id)||seen.has(id))throw Error('id');
  seen.add(id);
  if(!Number.isSafeInteger(x.time)||x.time<=0||!(x.score==null||Number.isInteger(x.score)&&x.score>=1&&x.score<=10))throw Error('value');
  for(const k of ['why','tag','note'])if((modern||k in x)&&(typeof x[k]!=='string'||x[k].length>100000))throw Error('text');
  for(const k of ['read','star'])if((modern||k in x)&&typeof x[k]!=='boolean')throw Error('flag');
  if(modern&&(!('score' in x)||!Array.isArray(x.collections)||!x.collections.every(v=>typeof v==='string')||typeof x.title!=='string'||x.doi!=null&&typeof x.doi!=='string'))throw Error('metadata');
  const p=library.get(id);
  if(!modern&&(!p||p.unresolved||!p.collections.includes(legacy)))throw Error('legacy id');
  return {id,p,x}
 })
}

// Membership is a set per paper. A paper in two leaf topics counts once in the parent.
function inGroup(p,key){return p.facets?p.facets.includes(key):p.k===key}
function parentGroup(key){
 const tree=activeSet.subgroups||{};
 return Object.keys(tree).find(k=>k===key||tree[k].includes(key))
}
function groupButtons(){
 const tree=activeSet.subgroups,keys=Object.keys(track);
 const pool=tree?papers.filter(p=>match(p,'')):papers;
 const count=k=>pool.filter(p=>inGroup(p,k)).length;
 const button=k=>'<button class="'+k+(kind===k||parentGroup(kind)===k?' on':'')+'" data-track="'+k+'" aria-pressed="'+(kind===k||parentGroup(kind)===k)+'"><i class="dot"></i>'+esc(track[k])+'<span class="count">'+count(k)+'</span></button>';
 const el=$('tracks'),bar=$('facets');
 bar.replaceChildren();
 if(!tree){el.innerHTML=keys.map(button).join('');return}
 const main=Object.keys(tree),secondary=keys.filter(k=>!parentGroup(k)&&!['priority','possible'].includes(k));
 const expanded=el.querySelector('details')?.open||secondary.includes(kind)||['priority','possible'].includes(kind);
 el.innerHTML=main.map(button).join('')+'<details '+(expanded?'open':'')+'><summary>更多方向与初筛</summary>'+secondary.map(button).join('')+'<div class="caption">AI 相关性初筛</div>'+button('priority')+button('possible')+'</details>';
 const parent=parentGroup(kind);
 if(parent){
  for(const k of [parent,...tree[parent]]){
   const chip=document.createElement('button');
   chip.dataset.group=k;
   chip.setAttribute('aria-pressed',String(kind===k));
   chip.textContent=(k===parent?'全部'+track[k]:track[k])+' '+count(k);
   chip.onclick=()=>{kind=k===kind?parent:k;refresh()};
   bar.append(chip)
  }
 }
}
function programInfo(p){
 if(!activeSet.programUrl)return '';
 const label=activeSet.cycles[p.c];
 const code=p.program?.replace(/^S(?=\d)/,'Symposium ').replace(/^W(?=\d)/,'Workshop ');
 return '<div class="program">'+(code?'<a href="'+esc(activeSet.programUrl)+'" target="_blank" rel="noopener noreferrer">'+esc(label)+' · '+esc(code)+'</a>':esc(label))+'<span>'+esc(track[p.tier])+'</span></div>'
}
function subjectLinks(p){
 if(!p.subjects)return '';
 return '<div id="subjects" class="subjects">'+p.subjects.map(k=>'<button data-subject="'+k+'">'+esc([track[parentGroup(k)],track[k]].filter(Boolean).join(' · '))+'</button>').join('')+'</div>'+programInfo(p)
}
