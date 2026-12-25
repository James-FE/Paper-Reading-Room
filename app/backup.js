// The only OS capability stored here is a user-selected directory handle. It stays
// in IndexedDB in this browser. No directory path or file contents go to the server.
function backupName(day){return 'ReadingRoom-v2-每日-'+day+'.json'}
async function backupPayload(day,rev,call,library){
 let after=0,entries=[],seen=new Set(),saved=0;
 for(;;){
  const {rows,more}=await call({act:'backupSnapshot',rev,after});
  if(typeof resolveIds==='function')await resolveIds(rows.map(r=>r.doi));
  if(!rows.length&&more)throw Error('incomplete');
  for(const row of rows){
   const paper=library.get(row.doi);
   if(seen.has(row.doi)||row.rev<=after||row.rev>rev||!row.m.time)throw Error('incomplete');
   seen.add(row.doi);after=row.rev;saved=row.saved;
   entries.push(recordEntry(paper||{d:row.doi,t:row.doi},row.m))
  }
  if(!more)break;
 }
 if(after!==rev||!entries.length||new Date(saved+28800000).toISOString().slice(0,10)!==day)throw Error('incomplete');
 return JSON.stringify({format:'reading-room-2',scope:'all',collections:[...new Set(entries.flatMap(e=>e.collections))],daily:{day,rev,saved,timezone:'Asia/Shanghai'},entries},null,2)
}
async function saveDay(folder,day,rev,payload,allowed){
 const name=backupName(day);
 let file,existed=true;
 try{file=await folder.getFileHandle(name)}
 catch(e){if(e.name!=='NotFoundError')throw e;existed=false}
 const read=async()=>await (await file.getFile()).text();
 let previous='',data=await payload(day,rev);
 if(existed){
  const existing=await file.getFile();
  if(existing.size>32000000)throw Error('foreign');
  previous=await existing.text();
  if(previous===data)return {name,rev};
  if(previous){
   let old;
   try{old=JSON.parse(previous)}catch{throw Error('foreign')}
   if(old?.format!=='reading-room-2'||old?.daily?.day!==day||!Number.isSafeInteger(old.daily.rev)||old.daily.rev<=0)throw Error('foreign');
   // Only replace a snapshot if it still matches the owner's original historical data.
   // Fail closed if someone edited it, renamed another file, or the cloud has diverged.
   if(previous!==await payload(day,old.daily.rev))throw Error('foreign');
   if(old.daily.rev>=rev)return {name,rev:old.daily.rev}
  }
 }
 if(!allowed())throw Error('paused');
 if(!file)file=await folder.getFileHandle(name,{create:true});
 const writer=await file.createWritable({mode:'exclusive'});
 try{
  if(await read()!==previous)throw Error('race');
  await writer.write(data);
  if(!allowed())throw Error('paused');
  await writer.close()
 }catch(e){await writer.abort().catch(()=>{});throw e}
 if(await read()!==data)throw Error('verify');
 return {name,rev}
}
// End backup primitives
const backupSupported=!!(window.isSecureContext&&window.showDirectoryPicker&&window.indexedDB);
let backupDb,backupConfig=null,backupError='',backupBusy=false,backupLoaded=false,backupTimer,backupRepeat=false,backupHint='',backupNext=0;
const backupMode={mode:'readwrite'};
function backupDB(){
 if(!backupDb)backupDb=new Promise((resolve,reject)=>{
  const op=indexedDB.open('kdd26-local-backup',1);
  op.onupgradeneeded=()=>op.result.createObjectStore('preferences');
  op.onerror=()=>reject(op.error);
  op.onsuccess=()=>resolve(op.result)
 });
 return backupDb
}
async function prefs(v){
 const db=await backupDB();
 return new Promise((resolve,reject)=>{
  const t=db.transaction('preferences',v===undefined?'readonly':'readwrite'),s=t.objectStore('preferences');
  const r=v===undefined?s.get('daily4'):s.put(v,'daily4');
  if(v===undefined)r.onsuccess=()=>{
   if(r.result!==undefined)return;
   const old=s.get('daily');
   old.onsuccess=()=>{if(old.result)inherited={...old.result,after:0,file:'',written:0}}
  };
  let inherited=null;
  t.oncomplete=()=>resolve(r.result||inherited||null);
  t.onabort=()=>reject(t.error||Error('storage'));
 })
}
const backupErrorText=e=>{
 if(e?.name==='NotAllowedError'||e?.name==='SecurityError'||e?.message==='permission')return '浏览器需要你重新允许写入。请点击「重新授权」。';
 if(e?.name==='NotFoundError')return '文件夹不可用。请检查 OneDrive，或重新选择备份文件夹。';
 if(e?.message==='foreign')return '发现同名文件且内容不匹配，已保留原文件。请移走它或改用空文件夹。';
 if(e?.message==='incomplete'||e?.message==='verify')return '备份校验未通过，进度未推进。请重试。';
 if(e?.name==='QuotaExceededError')return '存储空间不足。请检查浏览器或 OneDrive 可用空间。';
 if(e?.message==='登录已失效')return '登录已失效，请刷新并重新登录后再试。';
 return '尚未完成备份，将自动重试。请检查网络、文件夹权限和 OneDrive 状态。'
};
function showBackup(){
 const alert=!!backupError;
 $('backup').dataset.alert=alert?'yes':'no';$('backup').title=alert?'OneDrive 备份待处理':'导出与备份';
 const box=$('autoBackup');if(!box)return;
 const c=backupConfig,ready=!!c,enabled=ready&&!c.paused;
 const flag=alert?'待处理':!backupSupported?'当前环境不支持':!backupLoaded?'检查中':!ready?'未开启':c.paused?'已暂停':backupBusy?'正在备份':'已开启';
 const button=(id,text,solid=false)=>'<button class="btn '+(solid?'solid':'')+'" id="'+id+'" '+(backupBusy?'disabled':'')+'>'+text+'</button>';
 const open=box.querySelector('details')?.open;
 box.innerHTML='<div class="btitle"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 19H6a5 5 0 0 1-.9-9.9 7 7 0 0 1 13.5.2A5 5 0 0 1 18 19h-1M12 20V10m-4 4 4-4 4 4"/></svg><strong>OneDrive 自动备份</strong><span class="bflag '+(alert?'warn':enabled?'done':'')+'">'+flag+'</span></div>'+
 (!backupSupported?'<p>请在 Windows 的 Chrome 或 Edge 中直接打开在线版阅览室。</p>':
 ready?'<p>本机目录　'+esc(c.folder.name)+'<br>'+(c.file?'上次写入　'+esc(timeFmt(c.written))+'<br>'+esc(c.file):'尚未写入文件')+'</p>':
 '<p>在 OneDrive 下新建一个专用子文件夹，选择它并允许读写。建议只在一台常用电脑上开启。无需输入微软密码。</p>')+
 (alert?'<p class="msg">'+esc(backupError)+'</p>':enabled&&backupHint?'<p>'+esc(backupHint)+'</p>':'')+
 (backupSupported&&backupLoaded?'<div class="bktools">'+
 (!ready?button('bkConnect','选择 OneDrive 文件夹',true):
 (enabled?(alert?button('bkGrant','重新授权',true):'')+button('bkNow','立即检查',!alert)+button('bkPause','暂停'):button('bkGrant','继续备份',true))+
 button('bkConnect','更换目录')+button('bkForget','断开'))+'</div>':'')+
 '<details '+(open?'open':'')+'><summary>备份时间与恢复方式</summary><p>按北京时间，以云端保存日期为准。笔记、兴趣理由或评分有变动的日期各保留一个完整 JSON，后续修改更新同一份。仅浏览、收藏或标记已读不触发。只包含已同步的记录，冲突请先核对。</p><p>网页关闭时无法写本机文件。下次在已授权浏览器打开并联网后自动补齐，首次启用也会补齐历史日期。文件写入后由 OneDrive 客户端上传，请在 OneDrive 查看上传状态。</p><p>文件是可读的个人笔记，请勿选共享目录。用下方「导入 JSON 备份」恢复。断开后不再写入，保留已有文件。</p></details>';
 if($('bkConnect'))$('bkConnect').onclick=()=>enableBackup(true);
 if($('bkGrant'))$('bkGrant').onclick=()=>enableBackup(false);
 if($('bkNow'))$('bkNow').onclick=async()=>{backupHint='正在核对云端记录…';showBackup();await syncDesk();queueBackup(0)};
 if($('bkPause'))$('bkPause').onclick=()=>configureBackup({...c,paused:true});
 if($('bkForget'))$('bkForget').onclick=()=>configureBackup(null)
}
async function configureBackup(c){
 try{
  if(navigator.locks)await navigator.locks.request('kdd26-backup',()=>prefs(c));else await prefs(c);
  backupConfig=c;backupError='';backupHint='';clearTimeout(backupTimer);
  store('folderUpdate',Date.now());
  if(c&&!c.paused)queueBackup(0)
 }catch(e){backupError='浏览器未能保存目录设置，请检查网站存储权限。'}
 showBackup()
}
async function enableBackup(choose){
 try{
  const folder=choose?await window.showDirectoryPicker({id:'kdd26-backup',mode:'readwrite'}):backupConfig.folder;
  if(await folder.requestPermission(backupMode)!=='granted')throw Error('permission');
  await configureBackup(choose?{folder,paused:false,after:0,file:'',written:0,id:crypto.randomUUID()}:{...backupConfig,paused:false})
 }catch(e){if(e.name!=='AbortError'){backupError=backupErrorText(e);showBackup()}}
}
function onSyncBackup(){
 if(!backupConfig||backupConfig.paused)return;
 if(backupBusy){if(after>backupConfig.after)backupRepeat=true;return}
 if((after>backupConfig.after&&!backupError)||Date.now()>=backupNext)queueBackup(1000)
}
function queueBackup(ms){
 if(!backupConfig||backupConfig.paused)return;
 clearTimeout(backupTimer);backupTimer=setTimeout(runBackups,ms)
}
async function runBackups(){
 if(backupBusy){backupRepeat=true;return}
 if(!backupConfig||backupConfig.paused)return;
 backupBusy=true;backupError='';backupHint='正在检查云端记录…';showBackup();
 try{
  const execute=async()=>{
   const c=await prefs();backupConfig=c;
   if(!c||c.paused)return;
   if(!connected||problem){backupHint='等待云端同步成功后补备份。';return}
   const allowed=()=>backupConfig?.id===c.id&&!backupConfig.paused;
   if(await c.folder.queryPermission(backupMode)!=='granted')throw Error('permission');
   const {head,days}=await requestDesk({act:'backupDays',after:c.after});
   if(!Number.isSafeInteger(head)||head<c.after||!Array.isArray(days))throw Error('incomplete');
   const payload=(day,rev)=>backupPayload(day,rev,requestDesk,byId);
   for(const {day,rev} of days){
    backupHint='正在写入 '+day;showBackup();
    const {name}=await saveDay(c.folder,day,rev,payload,allowed);
    if(!allowed())return;
    c.written=Date.now();c.file=name;c.after=rev;await prefs(c)
   }
   if(c.after!==head){c.after=head;await prefs(c)}
   backupHint=days.length?'已写入并校验 '+days.length+' 个日期的本机文件。上传状态请查看 OneDrive。':c.file?'没有待备份的新修改。':'暂无已同步的笔记或评分。';
   if(conflicts().length)backupHint+=' 有冲突的本机修改请先核对。';
   backupNext=Date.now()+300000
  };
  if(navigator.locks)await navigator.locks.request('kdd26-backup',execute);else await execute()
 }catch(e){
  backupError=backupErrorText(e);backupNext=Date.now()+45000
 }finally{backupBusy=false;showBackup();if(backupRepeat){backupRepeat=false;queueBackup(700)}}
}
if(backupSupported){
 window.addEventListener('storage',e=>{
  if(e.key===prefix+'folderUpdate')prefs().then(c=>{backupConfig=c;backupError=backupHint='';showBackup()}).catch(()=>{})
 });
 prefs().then(c=>{
  backupConfig=c;backupLoaded=true;showBackup();
  if(connected)queueBackup(250)
 }).catch(()=>{backupLoaded=true;backupError='本浏览器无法保存自动备份设置，请检查网站存储权限。';showBackup()});
}
