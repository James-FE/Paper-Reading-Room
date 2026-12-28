// The v1 cache keys and raw DOI values remain usable by older installations.
const fetched=new Map(),blocks=new Map(),resolvedPaths=new Set();
const {manifest,legacy,lookup}=await catalogFile(document.querySelector('meta[name=catalog]').content);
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
 Object.assign(row,teamInfo(row.a,c.adapter==='kdd'));
 if(c.subgroups){
  const parents=Object.entries(c.subgroups).filter(([,keys])=>keys.some(k=>p.subjects.includes(k))).map(([key])=>key);
  row.facets=[...parents,...p.subjects];
  row.top=[row.facets.map(k=>c.tracks[k]),p.top[1]];
  row.signals=p.top[0];
 }
 if(c.collectionId==='cogsci-2026')row.slot=programSlot(p.program);
 if(c.institutions||c.adapter==='kdd')indexAffiliations(row,c)
 else row.org=''
 row.w=[row.org,row.t,row.alt,row.b,row.a,d,doi,row.z,row.zh,row.q,row.g,...row.top.flat(),...(row.signals||[]),row.program,row.slot?.id,c.cycles?.[row.c],c.venueTracks?.[p.k],...appearances(row,c).flatMap(a=>[a.label,a.en,a.info])].join('\n').toLowerCase();
 return row
}

async function catalogFile(path){
 if(!fetched.has(path)){
  const job=(async()=>{
   const r=await fetch(path,{credentials:'same-origin',cache:'no-store',redirect:'error'});
   if(!r.ok)throw Error('无法取得目录');
   const data=await r.arrayBuffer();
   const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
   if(!path.endsWith('/'+Array.from(hash,v=>v.toString(16).padStart(2,'0')).join('')+'.json'))throw Error('目录校验失败');
   return JSON.parse(new TextDecoder().decode(data))
  })();
  fetched.set(path,job);
  job.finally(()=>fetched.delete(path)).catch(()=>{})
 }
 return fetched.get(path)
}
async function parallel(items,fn){
 const result=[];let i=0;
 await Promise.all(Array.from({length:Math.min(4,items.length)},async()=>{
  while(i<items.length){const j=i++;result[j]=await fn(items[j],j)}
 }));
 return result
}
function register(d,t,doi,sets){
 if(!byId.has(d)||byId.get(d).unresolved)byId.set(d,{d,t,z:t,doi:doi??(d.startsWith('10.')?d:null),collections:sets});
 for(const id of sets)collections.get(id)?.ids.add(d)
}
// Resolve only saved or imported IDs from other conferences. No global title download.
async function resolveIds(ids){
 const missing=new Set(ids.filter(d=>typeof d==='string'&&!byId.has(d)));
 const paths=[...new Set([...missing].map(d=>lookup[bucket(d,lookup.length)]))];
 await parallel(paths,async path=>{
  if(resolvedPaths.has(path))return;
  const rows=await catalogFile(path);
  for(const row of rows)register(...row);
  resolvedPaths.add(path)
 })
}
async function ensureCollection(c){
 if(c.rows)return;
 if(!c.loading)c.loading=(async()=>{
  const info=await catalogFile(c.path);
  if(info.collectionId!==c.collectionId||info.count!==c.count)throw Error('目录不匹配');
  const data=(await parallel(info.pages,catalogFile)).flat();
  if(data.length!==c.count)throw Error('目录不完整');
  Object.assign(c,info);
  const rows=data.map((p,i)=>adapt(p,c,i));
  const map=new Map(rows.map(p=>[p.d,p]));
  if(map.size!==c.count)throw Error('论文标识重复');
  for(const p of rows)register(p.d,p.t,p.doi,p.sets);
  c.rows=rows;c.lookup=map
 })().finally(()=>delete c.loading);
 return c.loading
}
async function prepareResume(c,pos){
 await ensureCollection(c);
 if(pos?.q?.trim()&&['all','b',''].includes(pos.scope||'')&&!c.text)await loadSearch(c)
}
async function detailsFor(c,p){
 const n=Math.floor(p.i/c.span),path=c.details[n];
 let block=blocks.get(path);
 if(!block){
  block=await catalogFile(path);
  if(blocks.size>=6)blocks.delete(blocks.keys().next().value);
  blocks.set(path,block)
 }
 const extra=block[p.i%c.span];
 if(extra?.id!==p.d)throw Error('分片不匹配');
 return {...p,...extra}
}
async function runExport(rows,format){
 const c=activeSet;
 const targets=[...new Set(rows.map(p=>Math.floor(p.i/c.span)))];
 const grouped=new Map(targets.map(n=>[n,[]]));
 rows.forEach((p,i)=>grouped.get(Math.floor(p.i/c.span)).push([p,i]));
 const out=[];
 try{
  await parallel(targets,async n=>{
   if(c!==activeSet)throw Error();
   const group=grouped.get(n);
   await detailsFor(c,group[0][0]);
   for(const [p,i] of group)out[i]=await detailsFor(c,p)
  });
  if(c===activeSet)format(out,rows===papers)
 }catch{say('导出未完成，请检查网络并重试')}
}
function loadSearch(c){
 if(!c.loadingText)c.loadingText=parallel(c.search,async(path,i)=>{
  const data=await catalogFile(path);
  return data.map(([id,b,zh,q,g])=>({id,abstract:(b+' '+zh).toLowerCase(),full:[b,zh,q,g].join('\n').toLowerCase()}))
 }).then(parts=>{
  const text=parts.flat();
  if(text.length!==c.count||text.some((x,i)=>x.id!==c.rows?.[i].d))throw Error('搜索目录不匹配');
  c.text=text
 }).finally(()=>delete c.loadingText);
 return c.loadingText
}
async function initLibrary(){
 for(const c of manifest){
  const id=c.collectionId;
  collections.set(id,c);c.ids=new Set();
 }
 const initial=collections.get(readCache('activeSet'))||collections.get(legacy);
 await ensureCollection(initial);
 const prior=readCache('positions4')?.[initial.collectionId];
 if(prior?.q)await prepareResume(initial,prior).catch(()=>{});
 const saved=[];
 try{
  for(let i=0;i<localStorage.length;i++){
   const key=localStorage.key(i);
   if(!key?.startsWith(prefix))continue;
   const id=key.slice(prefix.length);
   if(!/^(10\.\d{4,9}\/|[a-z][a-z0-9-]*:)/.test(id))continue;
   const m=readCache(id);
   if(m){M[id]=m;saved.push(id)}
  }
 }catch{storage=false}
 const lastPos=readCache('position'),out=readCache('outgoing');
 await resolveIds([...saved,lastPos?.doi,out?.doi]);
 for(const meta of readCache('unresolved')||[]){
  const id=meta.paperId;
  if(!byId.has(id)&&M[id])rememberUnknown(id,M[id],meta)
 }
 activate(initial.collectionId);
}
function readCache(k){try{return JSON.parse(localStorage.getItem(prefix+k))}catch{return null}}
function rememberUnknown(id,m,meta={}){
 if(!byId.has(id))byId.set(id,{d:id,t:meta.title||id,z:meta.title||id,doi:meta.doi??null,collections:meta.collections||[],unresolved:true});
 M[id]=m;
 return store('unresolved',[...byId.values()].filter(p=>p.unresolved).map(p=>({paperId:p.d,title:p.t,doi:p.doi,collections:p.collections})))
}
function renderVenues(){
 const title=titleOf(activeSet)
 $('collection').textContent=$('openVenues').textContent=title
 $('openVenues').setAttribute('aria-label',title+'，切换会议与年份')
 const groups=new Map()
 for(const c of manifest){
  if(!groups.has(c.venue))groups.set(c.venue,[])
  groups.get(c.venue).push(c)
 }
 $('venues').replaceChildren()
 for(const [name,editions] of groups){
  const group=document.createElement('details'),summary=document.createElement('summary'),years=document.createElement('div')
  group.open=name===activeSet.venue
  group.classList.toggle('current',group.open)
  summary.textContent=name
  years.className='years'
  for(const c of editions.sort((a,b)=>b.year-a.year)){
   const button=document.createElement('button'),count=document.createElement('span')
   button.textContent=c.year
   button.dataset.edition=c.collectionId
   count.className='count'
   count.textContent=num(c.count)
   button.append(count)
   button.setAttribute('aria-label',titleOf(c)+'，'+num(c.count)+' 篇')
   if(c.collectionId===activeSet.collectionId){
    button.className='on'
    button.setAttribute('aria-current','true')
   }
   button.onclick=()=>switchCollection(c.collectionId)
   years.append(button)
  }
  const count=document.createElement('span')
  count.className='count'
  count.textContent=editions.length+' 届'
  summary.append(count)
  group.append(summary,years)
  $('venues').append(group)
 }
}
function activate(id){
 if(activeSet&&activeSet.collectionId!==id){
  const prev=activeSet;
  for(const row of prev.rows)if(!M[row.d]&&!resolvedPaths.has(lookup[bucket(row.d,lookup.length)])&&!collections.get(id)?.lookup?.has(row.d)){
   byId.delete(row.d);
   for(const key of row.sets)collections.get(key)?.ids.delete(row.d)
  }
  for(const key of ['rows','lookup','text','programGroups','slots'])delete prev[key]
 }
 activeSet=collections.get(id)||collections.get(legacy);
 papers=activeSet.rows;visibleIds=activeSet.lookup;
 initTeam();
 // Build reader filters from actual subjects. Legacy screening codes remain source metadata.
 const directions=activeSet.subgroups&&new Set(papers.flatMap(p=>p.facets));
 track=directions?Object.fromEntries(Object.entries(activeSet.tracks).filter(([k])=>directions.has(k))):activeSet.tracks||{};
 const provisional=activeSet.collectionId==='cogsci-2026';
 $('order').options[0].textContent=provisional?'推荐顺序':'官网顺序';
 renderVenues();
 document.title=titleOf(activeSet)+' · 论文阅览室';
 $('tracks').parentElement.hidden=!Object.keys(track).length;
 const cycles=Object.entries(activeSet.cycles||{});
 $('cycleBlock').hidden=!cycles.length;
 const heading=provisional?'官方日程':'录用批次';
 $('cycleBlock').querySelector('.caption').textContent=heading;
 $('cycle').setAttribute('aria-label',heading);
 $('cycle').replaceChildren(new Option(provisional?'全部报告类型':'全部批次',''));
 const rail=$('rail');
 rail.classList.toggle('research',!!activeSet.subgroups);
 if($('tracks').dataset.collection!==id){
  $('tracks').replaceChildren();
  $('tracks').dataset.collection=id;
  $('tracks').dataset.selection=''
 }
 setAgenda(activeSet);
 $('ratingBlock').before($('venueBlock'));
 if(!provisional)$('venueBlock').before($('cycleBlock'));
 if(activeSet.sessions)$('venues').parentElement.after($('agenda'),$('tracks').parentElement);
 else if(provisional)$('venues').parentElement.after($('cycleBlock'),$('tracks').parentElement);
 else $('teamBlock').after($('tracks').parentElement);
 $('venues').parentElement.after($('teamBlock'),$('tagsbox'));
 $('tagsbox').open=readCache('tagOpen.'+id)===true;
 if(!provisional)for(const [k,v] of cycles)$('cycle').add(new Option(v+' · '+num(papers.filter(p=>p.c===k).length)+' 篇',k));
 initProgram(activeSet)
}
async function switchCollection(id){
 if(id===activeSet.collectionId)return closeRail();
 if($('openVenues').disabled)return;
 note(false);closeRail();interaction=true;
 $('openVenues').disabled=true;
 const frame=document.querySelector('.frame');
 frame.inert=true;
 try{
  $('cloudText').textContent='加载论文…';
  await prepareResume(collections.get(id),positions[id])
 }catch{
  say('无法加载该届，请检查网络或重新登录');return
 }finally{frame.inert=false;$('openVenues').disabled=false;paint()}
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
 const filtered=tree&&hasFilters();
 const count=k=>{
  const total=papers.filter(p=>inGroup(p,k)).length;
  if(!filtered)return '<span class="count">'+total+'</span>';
  // Use the full filtered list, including papers on other pages.
  const hits=results.filter(p=>inGroup(p,k)).length;
  return '<span class="count" title="命中 '+hits+' 篇，共 '+total+' 篇">'+hits+'/'+total+'</span>'
 };
 const button=(k,label=track[k],child=false)=>'<button class="'+k+(kind===k?' on':'')+'" data-track="'+k+'" aria-pressed="'+(kind===k)+'">'+(child?'':'<i class="dot"></i>')+esc(label)+count(k)+'</button>';
 const el=$('tracks'),bar=$('facets');
 el.previousElementSibling.textContent=tree?(filtered?'研究方向 · 命中/总数':'研究方向 · 可跨组'):'会议赛道';
 bar.replaceChildren();
 agendaFacets(bar);
 $('teamState').textContent=activeSet.team?'已选 '+activeCriteria(activeSet.team)+' 项':'展开';
 if($('teamBlock').open)previewTeam();
 if(!tree){el.innerHTML=keys.map(k=>button(k)).join('');return}
 const selected=parentGroup(kind);
 const previous=el.dataset.selection;
 const opened=new Set(Array.from(el.querySelectorAll('details[open]'),d=>d.dataset.branch));
 if(selected&&previous!==kind)opened.add(selected);
 el.dataset.selection=kind;
 const branch=k=>{
  const children=tree[k].filter(key=>Object.hasOwn(track,key));
  return '<details data-branch="'+k+'" class="'+k+(selected===k?' selected':'')+'"'+(opened.has(k)?' open':'')+'>'+
   '<summary><i class="dot"></i>'+esc(track[k])+count(k)+ico('right','caret')+'</summary>'+
   '<div class="subtracks">'+button(k,'全部'+track[k],true)+children.map(key=>button(key,track[key],true)).join('')+'</div></details>'
 };
 el.innerHTML=keys.filter(k=>tree[k]||!parentGroup(k)).map(k=>tree[k]?branch(k):button(k)).join('');
 if(kind){
  if(selected&&selected!==kind){
   const parent=document.createElement('button');
   parent.textContent=track[selected];
   parent.onclick=()=>{kind=selected;refresh()};
   bar.append(parent);
   bar.insertAdjacentHTML('beforeend',ico('right','caret'))
  }
  const clear=document.createElement('button');
  clear.className='selected-topic';
  clear.setAttribute('aria-label','取消方向筛选：'+track[kind]);
  clear.innerHTML=esc(track[kind])+ico('close');
  clear.onclick=()=>{kind='';refresh()};
  bar.append(clear)
 }
}
// A program number identifies the session and, within it, the presentation.
// The handbook has both FT46.8 and FT.46.6. Keep source text intact for display.
function programSlot(code){
 if(!code)return null;
 const talk=/^(F?T)\.?(\d+)\.(\d+)$/.exec(code);
 if(talk)return {id:talk[1]+'.'+talk[2],order:Number(talk[3])};
 const poster=/^(P\d+)-[A-Z]-(\d+)$/.exec(code);
 if(poster)return {id:poster[1],order:Number(poster[2])};
 return /^[SW]\d+$/.test(code)?{id:code,order:1}:null
}
function setProgramSessions(id='',theme=''){
 const menu=$('programSession'),type=$('cycle').value,c=activeSet;
 menu.open=false;
 menu.hidden=!c.programGroups||!type||type==='unknown';
 c.sessionId='';c.posterTheme='';
 if(menu.hidden)return;
 const groups=[...c.programGroups.values()].filter(g=>g.type===type);
 const selected=groups.find(g=>g.id===id);
 const rows=selected?selected.rows:papers;
 c.sessionId=selected?.id||'';
 if(type==='post'&&theme.startsWith('post')&&rows.some(p=>p.c===theme))c.posterTheme=theme;
 const topic=c.posterTheme?c.cycles[theme].split(' · ').pop():'';
 const heading=[topic,selected?.label].filter(Boolean).join(' · ');
 const summary=menu.querySelector('summary');
 summary.textContent=heading||(type==='post'?'选择主题或海报场':'选择场次主题');
 const choices=$('programChoices');
 choices.replaceChildren();
 const option=(title,meta,key,action,pressed=false)=>{
  const b=document.createElement('button'),sub=document.createElement('small');
  b.textContent=title;b.dataset.choice=key;
  b.setAttribute('aria-pressed',String(pressed));
  sub.textContent=meta;b.append(sub);
  b.onclick=()=>{action();refresh();closeRail();if(!mql.matches)summary.focus({preventScroll:true})};
  choices.append(b)
 };
 if(heading)option('清除场次选择','保留报告类型','',()=>setProgramSessions());
 if(type==='post'){
  for(const [key,label] of Object.entries(c.cycles)){
   if(!key.startsWith('post'))continue;
   const n=rows.filter(p=>p.c===key).length;
   if(n)option(label.split(' · ').pop(),(selected?selected.label:'跨场主题')+' · '+n+' 篇',key,
    ()=>setProgramSessions(c.sessionId,key),key===c.posterTheme)
  }
 }
 for(const g of groups){
  const n=c.posterTheme?g.rows.filter(p=>p.c===c.posterTheme).length:g.rows.length;
  if(!n)continue;
  option(g.label,(topic?topic+' · ':'')+g.id+' · '+n+' 篇',g.id,
   ()=>setProgramSessions(g.id,c.posterTheme),g===selected)
 }
 $('programNote').textContent=type==='flash'?'中文主题依据手册全场题目归纳，篇数仅计本库收录。':type==='post'?'主题与海报场可交叉筛选。':'篇数仅计本库收录。'
}
const eventTopics={S3:'人机协作与混合认知',S5:'道德认知与合作建模',S6:'词汇歧义与测量',S8:'文化与认知的整合',S9:'大模型的认知评估',W2:'问题抽象与任务表征',W3:'认知基础模型',W5:'认知科学与 AI 对齐'};
const programTypes={talk:'口头报告',flash:'闪电报告',post:'海报展示',symp:'专题研讨会',workshop:'工作坊',unknown:'未匹配日程'};
function programType(k){
 return k?.startsWith('talk')?'talk':k?.startsWith('post')?'post':k
}
function initProgram(c){
 if(c.collectionId==='cogsci-2026'){
  if(!c.programGroups){
   const groups=new Map();
   for(const p of papers){
    if(!p.slot)continue;
    const id=p.slot.id,type=programType(p.c);
    const label=flashTopics[id]?.topic||eventTopics[id]||(type==='post'?'第 '+id.slice(1)+' 场海报':c.cycles[p.c].split(' · ').pop());
    if(!groups.has(id))groups.set(id,{id,type,label,rows:[]});
    groups.get(id).rows.push(p)
   }
   c.programGroups=new Map([...groups].sort(([a],[b])=>a.localeCompare(b,'en',{numeric:true})))
  }
  for(const [type,label] of Object.entries(programTypes)){
   const n=papers.filter(p=>programType(p.c)===type).length;
   if(n)$('cycle').add(new Option(label+' · '+n+' 篇',type))
  }
 }
 setProgramSessions()
}
function restoreProgram(id,cycle){
 const groups=activeSet.programGroups;
 // Older positions store talk12 or postA in cycle, or just a handbook session ID.
 const g=groups.get(id)||[...groups.values()].find(g=>g.type==='talk'&&g.rows[0].c===cycle);
 $('cycle').value=g?.type||programType(cycle)||'';
 if($('cycle').selectedIndex<0)$('cycle').value='';
 setProgramSessions(g?.id,cycle||'')
}
function enterProgram(id,cycle=''){
 resetFilters();
 restoreProgram(id,cycle);
 refresh();$('back').click()
}
function programInfo(p){
 if(activeSet.sessions)return agendaDetails(p);
 if(!activeSet.programUrl)return '';
 const label=activeSet.cycles[p.c];
 const code=p.program?.replace(/^S(?=\d)/,'Symposium ').replace(/^W(?=\d)/,'Workshop ');
 if(!p.slot)return '<div class="program">'+esc(label)+'</div>';
 const {id}=p.slot,group=activeSet.programGroups.get(id);
 const topic=flashTopics[id]?.topic||eventTopics[id];
 const title=topic?topic+' · '+label:label;
 const inTheme=id.startsWith('P')?'<button data-program="'+id+'" data-theme="'+p.c+'">同场同主题</button>':'';
 return '<div class="program"><a href="'+esc(activeSet.programUrl)+'" target="_blank" rel="noopener noreferrer">'+esc(title)+' <small>'+esc(code)+'</small>'+'</a>'+
  '<button data-program="'+id+'" title="清除其他筛选，按手册编号查看本库收录的同场记录">看整场 · '+group.rows.length+' 条 '+ico('right','caret')+'</button>'+inTheme+'</div>'
}
function subjectLinks(p){
 if(!p.subjects)return '';
 return '<div id="subjects" class="subjects">'+p.subjects.map(k=>'<button data-subject="'+k+'">'+esc([track[parentGroup(k)],track[k]].filter(Boolean).join(' · '))+'</button>').join('')+'</div>'+programInfo(p)
}

// KDD has two independent appearances per paper. A poster number is unique only within a night.
function slotKey(id,s){return id[0]+s.day+'-'+s.hours.slice(0,5)}
function slotTitle(id,s){return '8/'+s.day+' '+(id[0]==='o'?'口头':'海报')+' '+s.hours}
function appearances(p,c=activeSet){
 return [p.talk,p.poster].filter(Boolean).map(([id,n])=>{
  const s=c.sessions[id],oral=id[0]==='o';
  const time=oral?n:s.hours;
  const info='8/'+s.day+' '+time+' · '+s.room+(oral?'':' · 展板 '+n);
  return {id,label:(oral?'口头':'海报')+' · '+s.name,info,en:s.en}
 })
}
function setAgenda(c){
 $('agenda').hidden=$('venueBlock').hidden=!c.sessions;
 $('venueTrack').replaceChildren(new Option('全部赛道',''));
 $('slot').replaceChildren(new Option('全部时段',''));
 $('session').replaceChildren(new Option('全部场次与主题',''));
 if(!c.sessions)return;
 for(const [k,v] of Object.entries(c.venueTracks)){
  $('venueTrack').add(new Option(v+' · '+papers.filter(p=>p.k===k).length+' 篇',k))
 }
 c.slots=new Map();
 const counts=new Map();
 for(const p of papers)for(const a of [p.poster,p.talk])if(a)counts.set(a[0],(counts.get(a[0])||0)+1);
 for(const [id,s] of Object.entries(c.sessions)){
  const key=slotKey(id,s);
  if(!c.slots.has(key))c.slots.set(key,{label:slotTitle(id,s),items:[],total:0});
  const block=c.slots.get(key);
  block.items.push([id,s,counts.get(id)]);
  block.total+=counts.get(id)
 }
 for(const [key,b] of c.slots){
  const option=new Option(b.label,key);
  option.title=b.label+' · '+b.total+' 篇';
  $('slot').add(option)
 }
 const missing=papers.filter(p=>!p.poster&&!p.talk).length;
 if(missing)$('slot').add(new Option('日程待核实 · '+missing+' 篇','unknown'));
 $('posterSource').href=c.posterUrl;
 $('talkSource').href=c.programUrl;
 setSessions()
}
function setSessions(){
 const slot=$('slot').value,select=$('session');
 select.replaceChildren(new Option('全部场次与主题',''));
 select.disabled=slot==='unknown';
 for(const [key,block] of activeSet.slots){
  if(slot&&key!==slot)continue;
  const group=document.createElement('optgroup');
  group.label=block.label;
  for(const [id,s,count] of block.items){
   const opt=new Option(s.name+' · '+count+' 篇'+(id[0]==='o'?' · '+s.room:''),id);
   opt.title=s.en;
   group.append(opt)
  }
  select.append(group)
 }
}
function setAgendaPosition(pos={}){
 const pick=(id,k)=>{const el=$(id);el.value=k||'';if(el.selectedIndex<0)el.selectedIndex=0};
 pick('venueTrack',pos.venueTrack||pos.kind);
 pick('slot',pos.slot);
 setSessions();
 pick('session',pos.session)
}
function agendaMatch(p){

 const slot=$('slot').value,id=$('session').value;
 if(slot==='unknown')return !p.talk&&!p.poster;
 if(!slot&&!id)return true;
 const a=(id||slot)[0]==='o'?p.talk:p.poster;
 return !!a&&(id?a[0]===id:slotKey(a[0],activeSet.sessions[a[0]])===slot)
}
function agendaFacets(bar){
 function chip(title,onRemove){
  const b=document.createElement('button');
  b.innerHTML=esc(title)+ico('close');
  b.setAttribute('aria-label','取消筛选：'+title);
  b.onclick=()=>{onRemove();refresh()};
  bar.append(b)
 }
 if(tag)chip('# '+tag,()=>{tag=''});
 const [authors,orgs]=teamLabels(activeSet.team);
 if(authors)chip(authors,()=>setTeam({...activeSet.team,minAuthors:null,maxAuthors:null}));
 if(orgs)chip(orgs,()=>setTeam({...activeSet.team,minOrgs:null,maxOrgs:null,unknown:false}));
 const r=activeSet.team;
 affiliationChips(r,chip)
 for(const k of r?.repro||[])chip(reproLabels[k],()=>setTeam({...r,repro:r.repro.filter(v=>v!==k)}));
 if(r?.rating)chip('评分 · '+Array.from($('rating').options).find(o=>o.value===r.rating).textContent,()=>setTeam({...r,rating:''}));
 if(r?.venueTrack)chip(activeSet.venueTracks[r.venueTrack],()=>setTeam({...r,venueTrack:''}));
 if(r?.cycle)chip(activeSet.cycles[r.cycle],()=>setTeam({...r,cycle:''}));
 if(!activeSet.sessions&&!activeSet.programGroups)return;
 if(activeSet.programGroups){
  const {sessionId:id,posterTheme:theme}=activeSet,type=$('cycle').value;
  if(id)chip(activeSet.programGroups.get(id).label,()=>restoreProgram('',theme));
  if(theme)chip(activeSet.cycles[theme],()=>restoreProgram(id,''));
  if(type&&!id&&!theme)chip(programTypes[type],()=>restoreProgram('',''));
  return
 }
 const id=$('session').value,slot=$('slot').value,s=activeSet.sessions[id];
 if(slot||id){
  const label=s?s.name+' · '+slotTitle(id,s)+' · '+s.room:activeSet.slots.get(slot)?.label||'日程待核实';
  chip(label,()=>{$('slot').value='';setSessions()})
 }

}
function agendaDetails(p){
 const items=appearances(p);
 if(!items.length)return '<div class="program">日程待核实</div>';
 return '<div class="agenda-links">'+items.map(a=>'<button data-session="'+a.id+'" title="'+esc(a.en)+'"><span>'+esc(a.label)+'<small>'+esc(a.info)+' · 韩国时间</small></span><strong>看整场 '+ico('right','caret')+'</strong></button>').join('')+'</div>'
}
function enterSession(id){
 const s=activeSet.sessions[id];
 resetFilters();
 setAgendaPosition({slot:slotKey(id,s),session:id});
 refresh();$('back').click()
}
