// Keep the existing per-paper tag field for sync, history and exports.
function splitTags(value){
 return [...new Set((value||'').split(/[,，;；\n]/).map(t=>t.trim()).filter(Boolean))]
}
function renderTags(){
 const counts=new Map()
 for(const p of papers)for(const t of tags(p))counts.set(t,(counts.get(t)||0)+1)
 alltags=[...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a)||a.localeCompare(b,'zh'))
 $('tagCount').textContent=tag?'筛选中 · '+alltags.length:alltags.length+' 个'
 $('tagEdit').disabled=!current
 $('taglist').innerHTML=alltags.map((t,i)=>
  '<div class="tagRow"><button data-tag="'+i+'" aria-pressed="'+(tag===t)+'" class="'+(tag===t?'on':'')+'">'+ico('tag')+
  '<span class="tagname">'+esc(t)+'</span><span class="count">'+counts.get(t)+'</span></button>'+
  '<button data-delete="'+i+'" aria-label="从本届删除标签 '+esc(t)+'" title="从本届删除标签">'+ico('close')+'</button></div>'
 ).join('')||'<p>本届还没有标签。选中论文后，给它添加第一个标签。</p>'
}
function finishTags(p){
 $('dialog').close()
 if(tag&&!papers.some(row=>tags(row).includes(tag)))tag=''
 const y=$('body').scrollTop
 refresh(p,true)
 if(p&&current===p)$('body').scrollTop=y
}
function editTags(){
 const p=current,c=activeSet
 if(!p)return
 const before=tags(p),chosen=new Set(before)
 const choices=[...new Set([...before,...alltags,...Object.values(M).flatMap(m=>splitTags(m.tag))])]
 modal('为论文添加标签','<div class="tagEditor"><strong>'+esc(p.z||p.t)+'</strong>'+
  '<form id="tagForm"><label for="tagInput">新标签</label><input id="tagInput" maxlength="1000" placeholder="如 复现候选，公开数据" autocomplete="off">'+
  '<p>多个标签用逗号分隔。'+(choices.length?'可复用其他会议的标签，取消选中只会从这篇论文移除。':'')+'</p>'+
  '<div id="tagOptions"></div><p id="tagError" role="alert"></p><button class="btn tagSave">保存标签</button></form></div>')
 choices.forEach(t=>{
  const b=document.createElement('button')
  b.type='button'
  function paintChoice(){
   b.setAttribute('aria-pressed',String(chosen.has(t)))
   b.textContent=(chosen.has(t)?'✓ ':'+ ')+t
  }
  b.onclick=()=>{if(chosen.has(t))chosen.delete(t);else chosen.add(t);paintChoice()}
  paintChoice()
  $('tagOptions').append(b)
 })
 $('tagForm').onsubmit=e=>{
  e.preventDefault()
  if(c!==activeSet||p!==current)return $('dialog').close()
  const added=splitTags($('tagInput').value)
  if(added.some(t=>t.length>160))return $('tagError').textContent='每个新标签最多 160 个字符。'
  const next=new Set(tags(p))
  for(const t of before)if(!chosen.has(t))next.delete(t)
  for(const t of [...chosen,...added])if(!before.includes(t)||added.includes(t))next.add(t)
  const value=[...next].join('，')
  if(value.length>100000)return $('tagError').textContent='标签过长，请缩短后重试。'
  if(value!==tags(p).join('，'))update(p,{tag:value})
  finishTags(p)
 }
 $('tagInput').focus()
}
function deleteTag(t){
 const c=activeSet,affected=papers.filter(p=>tags(p).includes(t))
 if(!affected.length)return
 modal('删除本届标签','<div class="tagEditor"><p>从 '+esc(titleOf(c))+' 的 <strong>'+affected.length+' 篇</strong>论文移除「'+esc(t)+'」？包括当前筛选之外的论文。</p><p>其他会议的同名标签、笔记和评分都会保留。</p><div class="flex"><button class="btn" id="keepTag">取消</button><button class="btn" id="deleteTag">确认删除</button></div></div>')
 $('keepTag').onclick=()=>$('dialog').close()
 $('keepTag').focus()
 $('deleteTag').onclick=()=>{
  if(activeSet!==c)return $('dialog').close()
  for(const p of affected){
   const now=tags(p)
   if(now.includes(t))update(p,{tag:now.filter(v=>v!==t).join('，')})
  }
  finishTags(current)
 }
}
function listTags(p){
 const labels=tags(p)
 return labels.length?'<div class="listTags">'+esc(labels.map(t=>'# '+t).join('　'))+'</div>':''
}
