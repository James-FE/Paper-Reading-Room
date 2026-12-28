// Each cached record is its own offline queue item. _base is the last acknowledged
// snapshot during an edit. Untouched legacy records are merged on first connection.
const keysSync=['why','note','score','tag','read','star'];
const titlesSync={why:'兴趣理由',note:'笔记',score:'兴趣评分',read:'已读',star:'收藏',tag:'标签'};
function plain(m={}){
 return {why:m.why||'',note:m.note||'',tag:m.tag||'',star:!!m.star,read:!!m.read,score:m.score||null,time:m.time||0}
}
const different=(a,b)=>keysSync.some(k=>a[k]!==b[k]);
const pending=m=>!!m?.time&&(!m._rev||!!m._base);
function reconcile(local,row){
 if((local._rev||0)>=row.rev)return local;
 const remote={...row.m,_rev:row.rev};
 if(!pending(local))return remote;
 const mine=plain(local),base=local._base||plain(),out={...remote},issues=[];
 for(const k of keysSync){
  if(mine[k]===row.m[k])continue;
  if(mine[k]!==base[k]||local._conf?.includes(k)){
   out[k]=mine[k];
   if(row.m[k]!==base[k]||local._conf?.includes(k))issues.push(k)
  }
 }
 if(!different(out,row.m))return remote;
 out._base=plain(row.m);out.time=Math.max(mine.time,row.m.time);
 if(issues.length)out._conf=issues;
 return out
}
function commitAck(local,sent,rev){
 if(!rev||(local._rev||0)>=rev)return local;
 if((local._rev||0)!==sent.rev)return local;
 const result={...plain(local),_rev:rev};
 if(different(result,sent.m))result._base=sent.m;
 return result;
}
function editedRecord(m,fields){
 const out={...m,...fields,time:Date.now()};
 if(!out._base&&m._rev)out._base=plain(m);
 if(out._conf)out._conf=out._conf.filter(k=>out[k]!==out._base[k]);
 if(out._base&&!different(out,out._base))return {...out._base,_rev:m._rev};
 return out
}
// End pure record functions
let offset=0,after=0,connected=false,active=false,rerun=false,cloudTimer,problem='',lastOK=0,posCloud=null,firstPull=true,seed=0,interaction=false,restoring=true;
const loadLocal=k=>{try{return JSON.parse(localStorage.getItem(prefix+k))}catch{return null}};
const positions=Object.assign(Object.create(null),loadLocal('positions4')||{});
const outbox=Object.assign(Object.create(null),loadLocal('outbox4')||{});
if(!loadLocal('positionsMigrated')){
 for(const [key,target] of [['position',positions],['outgoing',outbox]]){
  const pos=loadLocal(key);
  if(pos&&collections.get(legacy).ids.has(pos.doi)&&!target[legacy])target[legacy]={...pos,collectionId:legacy}
 }
 if(store('positions4',positions)&&store('outbox4',outbox))store('positionsMigrated',true)
}
let remembered=positions[activeSet.collectionId],posQueue=Object.values(outbox)[0]||null;
const libraryRows=()=>Object.keys(M).map(d=>byId.get(d)).filter(Boolean);
const missingCount=()=>libraryRows().filter(p=>p.unresolved&&state(p).time).length;
const conflicts=()=>libraryRows().filter(p=>state(p)._conf?.length);
const queued=()=>libraryRows().filter(p=>!p.unresolved&&pending(state(p))&&!state(p)._conf?.length);
function put(d,m){M[d]=m;return store(d,m)}
function mark(m){
 if(m?._conf?.length)return '待核对';
 if(!storage)return '本机存储异常';
 if(pending(m))return '本机已存 · 待同步';
 return m?._rev?'已同步到云端':connected?'云同步已开启':'本机自动保存'
}
function paint(){
 const n=conflicts().length,q=queued().length;
 const label=n?'待核对 '+n:problem?problem:q||posQueue?'待同步':!connected?'连接中':!storage?'缓存异常':missingCount()?'缺少元数据 '+missingCount():'已同步';
 const el=$('cloud');
 el.dataset.tone=n||problem||!storage?'warn':q||posQueue||!connected?'busy':'ok';
 el.title='云端同步 · '+label;el.setAttribute('aria-label',el.title);$('cloudText').textContent=label;
 if(current)saved()
}
function plan(ms=650){
 clearTimeout(cloudTimer);cloudTimer=setTimeout(syncDesk,ms);
 if(!restoring)paint();
}
function changed(p,fields){
 const m=state(p);
 if(!Object.keys(fields).some(k=>plain(m)[k]!==fields[k]))return;
 put(p.d,editedRecord(m,fields));interaction=true;
 if(p===current)position(p);
 plan()
}
function randomOrder(s){
 seed=s>>>0;let v=seed;
 for(const p of papers){v=(Math.imul(v,1664525)+1013904223)>>>0;p.rnd=v/4294967296}
}
function position(p){
 if(restoring||!p)return;
 interaction=true;
 const at=Math.max(Date.now()+offset,(posQueue?.stamp||0)+1);
 const pos={collectionId:activeSet.collectionId,doi:p.d,stamp:at,kind,team:activeSet.team,tag:tag.slice(0,160),view,topic,order:$('order').value,seed,cycle:activeSet.programGroups?$('cycle').value:activeSet.team?.cycle||'',rating:activeSet.team?.rating||'',scope:$('scope').value,q:$('q').value.slice(0,512)};
 if(activeSet.programGroups){
  pos.programSession=activeSet.sessionId;
  if(activeSet.posterTheme)pos.cycle=activeSet.posterTheme
 }
 if(activeSet.sessions)Object.assign(pos,{venueTrack:activeSet.team?.venueTrack||'',slot:$('slot').value,session:$('session').value});
 positions[pos.collectionId]=outbox[pos.collectionId]=remembered=pos;
 posQueue=Object.values(outbox)[0];store('activeSet',pos.collectionId);
 store('positions4',positions);store('outbox4',outbox);plan(350)
}
function restorePosition(pos){
 if(!pos||!collections.get(pos.collectionId||legacy)?.lookup?.has(pos.doi))return;
 activate(pos.collectionId||legacy);
 const target=visibleIds.get(pos.doi);
 restoring=true;
 try{
  if(activeSet.sessions)setAgendaPosition(pos);
  kind=Object.hasOwn(track,pos.kind)?pos.kind:'';tag=typeof pos.tag==='string'?pos.tag:'';
  topic=Array.isArray(pos.topic)&&[0,1].includes(pos.topic[0])&&typeof pos.topic[1]==='string'?pos.topic:null;
  view=Object.hasOwn(views,pos.view)?pos.view:'lib';
  for(const id of ['order','cycle','rating','scope']){
   let el=$(id);el.value=pos[id]||'';if(el.selectedIndex===-1)el.selectedIndex=0
  }
  if(activeSet.rows){
   restoreAffiliations(pos.team);
   const r=panelSelections();
   for(const key of teamInputs)if(Number.isSafeInteger(pos.team?.[key])&&pos.team?.[key]>0&&(activeSet.hasOrgs||key.endsWith('Authors')))r[key]=pos.team?.[key];
   if(activeSet.hasOrgs&&pos.team?.unknown===true)r.unknown=true;
   r.repro=researchFacts[activeSet.collectionId]&&Array.isArray(pos.team?.repro)?Object.keys(reproLabels).filter(k=>pos.team.repro.includes(k)):[];
   setTeam(r)
  }
  if(activeSet.programGroups)restoreProgram(pos.programSession,pos.cycle);
  $('q').value=typeof pos.q==='string'?pos.q:'';
  if($('order').value==='rnd')randomOrder(pos.seed);
  const pendingSearch=refresh(target);
  if(!pendingSearch&&current!==target){clearAll();refresh(target)}
  if(mql.matches)document.body.classList.add('reading');
  $('items').querySelector('.active')?.scrollIntoView({block:'nearest'});
  remembered=pos;store('activeSet',activeSet.collectionId);store('last',target.d);
 }finally{restoring=false}
}
function repaintRemote(){
 if(!current)return refresh(null,true);
 const editing=$('note').classList.contains('open');
 const p=current,scroll=$('body').scrollTop;
 if(!editing&&!filterChanged){
  restoring=true;try{refresh(p,true);if(current===p)$('body').scrollTop=scroll}finally{restoring=false}
 }else{
  for(const [id,key] of [['memo','note'],['why','why'],['tags','tag']]){
   const el=$(id),v=state(p)[key]||'';
   if(el.value!==v)el.value=v;
  }
  side();controls();drawList();rateUI();chips();saved();filterChanged=true
 }
}
async function requestDesk(data,keep=false){
 const body=JSON.stringify(data);
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),20000);
 try{
  const res=await fetch('/api/desk',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json','X-Desk':'4'},body,cache:'no-store',credentials:'same-origin',signal:controller.signal,keepalive:keep&&new Blob([body]).size<55000});
  if([401,403,0].includes(res.status)||res.headers.get('Content-Type')?.includes('text/html'))throw new Error('登录已失效');
  if(res.status===400||res.status===413)throw new Error('请检查记录');
  if(!res.ok)throw new Error('云端暂不可用');
  return await res.json()
 }finally{clearTimeout(timeout)}
}
async function pull(){
 let more=true,dirty=false;
 try{
  while(more){
   const data=await requestDesk({act:'pull',after});
   if(!Array.isArray(data.rows))throw Error('登录已失效');
   if(typeof resolveIds==='function')await resolveIds([...data.rows.map(r=>r.doi),...(data.positions||[]).map(p=>p.doi),data.pos?.doi]);
   let cursor=after;
   for(const row of data.rows){
    if(!Number.isSafeInteger(row.rev)||row.rev<=cursor||typeof row.doi!=='string')throw Error('云端暂不可用');
    const local=M[row.doi]||{},out=reconcile(local,row);
    if(!byId.has(row.doi)&&!rememberUnknown(row.doi,out))throw Error('缓存异常');
    if(out!==local){dirty=true;if(!put(row.doi,out))throw Error('缓存异常')}
    else if(!storage&&!store(row.doi,out))throw Error('缓存异常');
    cursor=row.rev
   }
   if(data.more&&cursor<=after)throw Error('云端暂不可用');
   after=cursor;
   for(const pos of data.positions||[]){
    const id=pos.collectionId;
    if(collections.get(id)?.ids.has(pos.doi)&&(!positions[id]||positions[id].stamp<pos.stamp))positions[id]=pos
   }
   if(data.positions?.length)store('positions4',positions);
   if(data.now)offset=data.now-Date.now();
   posCloud=data.pos;more=data.more;
  }
 }finally{if(dirty)repaintRemote()}
}
function batchRows(){
 let rows=[],length=0;
 for(const p of queued()){
  const m=state(p),r={doi:p.d,rev:m._rev||0,m:plain(m)};
  const bytes=new Blob([JSON.stringify(r)]).size;
  if(rows.length&&length+bytes>220000)break;
  rows.push(r);length+=bytes;
  if(rows.length>=40)break
 }
 return rows
}
async function push(){
 const rows=batchRows(),pos=posQueue;
 if(!rows.length&&!pos)return true;
 const data=await requestDesk({act:'push',rows,pos},true);
 if(!Array.isArray(data.ack)||data.ack.length!==rows.length)throw Error('云端暂不可用');
 rows.forEach((r,i)=>{
  const m=M[r.doi],out=commitAck(m,r,data.ack[i]);if(out!==m)put(r.doi,out)
 });
 if(pos&&outbox[pos.collectionId]?.stamp===pos.stamp){
  if(!posCloud||pos.stamp>=posCloud.stamp)posCloud=pos;
  delete outbox[pos.collectionId];posQueue=Object.values(outbox)[0]||null;
  store('outbox4',outbox)
 }
 return !data.ack.includes(0)
}
async function syncDesk(){
 clearTimeout(cloudTimer);
 if(active){rerun=true;return}
 active=true;problem='';paint();
 try{
  if(navigator.onLine===false)throw Error('离线');
  // Save edits before polling except on the initial import of the legacy local cache.
  if(!firstPull&&(queued().length||posQueue))await push();
  await pull();
  if(firstPull){
   if(!interaction){
    const local=Object.values(outbox).sort((a,b)=>b.stamp-a.stamp)[0];
    const pick=local&&(!posCloud||local.stamp>posCloud.stamp)?local:posCloud;
    if(pick&&collections.has(pick.collectionId)){
     if(typeof prepareResume==='function')await prepareResume(collections.get(pick.collectionId),pick);
     else await ensureCollection(collections.get(pick.collectionId));
     if(!interaction)restorePosition(pick)
    }
    else if(last&&visibleIds.has(last)){
     const initial=remembered||{collectionId:activeSet.collectionId,doi:last,stamp:1};
     outbox[initial.collectionId]=posQueue=initial;store('outbox4',outbox)
    }
   }
   firstPull=false
  }
  for(let i=0;i<40&&(queued().length||posQueue);i++){
   const ok=await push();if(!ok)await pull();
   if(i>0&&i%4===0)paint()
  }
  lastOK=Date.now();connected=true;onSyncBackup()
 }catch(e){problem=['登录已失效','云端暂不可用','请检查记录','离线','缓存异常'].includes(e.message)?e.message:'连接中断'}
 finally{active=false;paint();if(rerun){rerun=false;plan(450)}}
}
const timeFmt=x=>x?new Date(x).toLocaleString('zh-CN',{hour12:false}):'尚未完成';
function cardField(k,v){
 return '<div class="cloudvalue"><b>'+titlesSync[k]+'</b><div>'+esc(typeof v==='boolean'?v?'是':'否':String(v||'（空）'))+'</div></div>'
}
function reviewConflict(p){
 const m=state(p),fields=m._conf;
 if(!fields?.length)return syncPanel();
 modal('核对两台设备的修改','<p>'+esc(p.z)+'</p><p>只需选择有差异的部分。其他修改会自动合并。</p>'+fields.map(k=>'<fieldset class="decision"><legend>'+titlesSync[k]+'</legend>'+['本机','云端',...(['why','note','tag'].includes(k)?['合并两份']:[])].map((label,i)=>'<label><input type="radio" name="choose'+k+'" value="'+i+'">'+label+(i<2?'<div>'+esc(String((i?m._base:m)[k]??'')||'（空）')+'</div>':'')+'</label>').join('')+'</fieldset>').join('')+'<div class="grid"><button class="btn" id="cancelReview">稍后处理</button><button class="btn solid" id="acceptReview">保存选择</button></div>');
 $('cancelReview').onclick=syncPanel;
 $('acceptReview').onclick=()=>{
  if(state(p)!==m)return reviewConflict(p);
  const final=plain(m);
  for(const k of fields){
   const c=document.querySelector('input[name="choose'+k+'"]:checked');
   if(!c){say('请为每一项选择要保留的内容');return}
   if(c.value==='1')final[k]=m._base[k];
   if(c.value==='2')final[k]=[m._base[k],m[k]].filter(Boolean).join(k==='tag'?'，':'\n\n')
  }
  const baseline={...m._base,_rev:m._rev};
  put(p.d,editedRecord(baseline,final));repaintRemote();plan(0);syncPanel()
 }
}
async function versions(p){
 modal('云端历史版本','<p>正在获取最近的版本…</p><div id="historyBox"></div>');
 let box=$('historyBox');
 try{
  const {rows}=await requestDesk({act:'history',doi:p.d});
  if(box!==$('historyBox'))return;
  modal('云端历史版本','<p>'+esc(p.z)+'</p><p>可查看最近 20 次云端保存。恢复会生成新版本。</p>'+rows.map((r,i)=>'<details class="past"><summary>'+timeFmt(r.saved)+' · '+(r.m.score?r.m.score+' 分':'未评分')+'</summary>'+keysSync.map(k=>cardField(k,r.m[k])).join('')+'<button class="btn" data-restore="'+i+'">恢复此版本</button></details>').join('')+(!rows.length?'<p>这篇论文还没有云端记录。</p>':'')+'<button class="btn" id="backSync">返回同步详情</button>');
  $('backSync').onclick=syncPanel;
  document.querySelectorAll('[data-restore]').forEach(b=>b.onclick=()=>{
   const m=rows[+b.dataset.restore].m;
   if(state(p)._conf?.length)return reviewConflict(p);
   if(!confirm('将此篇的笔记、理由、评分、标签、收藏及已读状态恢复为选中的版本？'))return;
   changed(p,Object.fromEntries(keysSync.map(k=>[k,m[k]])));repaintRemote();$('dialog').close();plan(0)
  })
 }catch{if(box===$('historyBox'))box.textContent='无法读取云端版本，请检查网络和登录状态。'}
}
function syncPanel(){
 const c=conflicts(),n=queued().length,p=current,resume=byId.get(posCloud?.doi);
 const status=problem||(!storage?'本机存储异常，请保留备份':c.length?'有不同版本需要核对':active?'正在同步':n||posQueue?'正在等待上传':'已同步');
 modal('云端同步','<section class="cloudinfo"><strong>'+status+'</strong><p>最近同步　'+timeFmt(lastOK)+'</p><p>'+libraryRows().filter(p=>state(p)._rev).length+' 篇有云端记录　·　'+n+' 篇待上传　·　'+c.length+' 篇待核对</p></section>'+
 (problem==='登录已失效'?'<p>请先导出 JSON 备份，再刷新网页并登录。</p>':'')+
 (c.length?'<h3>需要你选择的版本</h3>'+c.map((p,i)=>'<button class="conflict" data-review="'+i+'">'+esc(p.z)+'</button>').join(''):'')+
 (resume?'<h3>云端阅读位置</h3><button class="resume" id="jumpTo">'+esc(resume.z)+'</button>':'')+
 '<p>使用同一登录身份访问同一网址即可接着读。网络中断时，修改先留在浏览器里，下次联网打开会自动重试。换电脑前，请确认显示“已同步”。</p>'+
 '<div class="grid"><button class="btn solid" id="manualSync">立即同步</button><button class="btn" id="historyBtn" '+(!p?'disabled':'')+'>本篇历史版本</button></div><p>可在「导出与备份」中开启 OneDrive 每日自动备份。</p>');
 if(resume)$('jumpTo').onclick=async()=>{
  const target=posCloud;
  try{await prepareResume(collections.get(target.collectionId),target)}
  catch{say('请联网后重新加载论文集');return}
  $('dialog').close();restorePosition(target);position(current)
 };
 $('historyBtn').onclick=()=>versions(p);
 $('manualSync').onclick=async()=>{const b=$('manualSync');b.disabled=true;b.textContent='正在同步…';await syncDesk();if($('manualSync')===b)syncPanel()};
 document.querySelectorAll('[data-review]').forEach(b=>b.onclick=()=>reviewConflict(c[+b.dataset.review]))
}
$('cloud').onclick=syncPanel;
window.addEventListener('online',()=>plan(50));
window.addEventListener('offline',()=>{problem='离线';paint()});
window.addEventListener('focus',()=>plan(300));
document.addEventListener('visibilitychange',()=>{if(document.hidden){if(!active&&!firstPull&&(queued().length||posQueue))push().catch(()=>{})}else plan(100)});
window.addEventListener('storage',async e=>{
 if(!e.key?.startsWith(prefix))return;
 const d=e.key.slice(prefix.length);
 if(!byId.has(d)&&/^(10\.\d{4,9}\/|[a-z][a-z0-9-]*:)/.test(d))try{await resolveIds([d])}catch{return}
 if(!byId.has(d))return;
 const m=loadLocal(d);
 if(!m)return;
 M[d]=m;repaintRemote();plan(500)
});
setInterval(()=>{if(!document.hidden&&!active)syncDesk()},20000);
