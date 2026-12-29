// Institution IDs and authorship positions are local to this collection.
const regionNames=new Intl.DisplayNames(['zh-CN'],{type:'region'})
const regionName=code=>code?regionNames.of(code)+' · '+code:''
const orgText=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim()
const affiliationKeys=['institutes','regions']
const filterTitle={institutes:'机构名称',regions:'国家或地区'}
function indexAffiliations(row,collection){
 const registry=collection.institutions
 row.institutes=[...new Set((row.affiliations||[]).flatMap(a=>a?.ids||[]))]
 row.regions=[...new Set(row.institutes.map(id=>registry[id][1]).filter(Boolean))]
 row.org=orgText(row.institutes.map(id=>[registry[id][0],...registry[id].slice(2)].join(' ')).join(' ')||
  (collection.adapter==='kdd'?[...row.a.matchAll(/\(([^)]+)\)/g)].map(m=>m[1]).join(' '):''))
}
function affiliationOptions(){
 const field=$('workplaces')
 field.hidden=!activeSet.institutions
 field.replaceChildren()
 if(field.hidden)return
 const legend=document.createElement('legend')
 legend.textContent='作者机构'
 field.append(legend)
 for(const key of affiliationKeys){
  const counts=new Map()
  for(const p of papers)for(const id of p[key])counts.set(id,(counts.get(id)||0)+1)
  const choices=[...counts].map(([id,count])=>({id,count,name:key==='regions'?regionName(id):activeSet.institutions[id][0]}))
    .sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name))
  const box=document.createElement('details')
  box.id=key
  box.innerHTML='<summary>'+filterTitle[key]+'</summary><input type="search" autocomplete="off" placeholder="搜索'+filterTitle[key]+'" aria-label="搜索'+filterTitle[key]+'"><div class="choices"></div>'
  const input=box.querySelector('input'),list=box.querySelector('.choices')
  const selected=new Set()
  function draw(){
   const q=orgText(input.value)
   const options=choices.filter(x=>orgText(x.name).includes(q)||key==='institutes'&&activeSet.institutions[x.id].slice(2).some(a=>orgText(a).includes(q)))
   const visible=q?options.slice(0,12):choices.filter(x=>selected.has(x.id)).concat(choices.filter(x=>!selected.has(x.id)).slice(0,8))
   list.innerHTML=visible.map(x=>'<label><input type="checkbox" value="'+esc(x.id)+'" '+(selected.has(x.id)?'checked':'')+'><span>'+esc(x.name)+' · '+x.count+'</span></label>').join('')||
    '<small>无匹配项</small>'
   box.querySelector('summary').textContent=filterTitle[key]+(selected.size?' · '+selected.size:'')
   if(options.length>visible.length)list.insertAdjacentHTML('beforeend','<small>共匹配 '+options.length+' 项，已显示 '+visible.length+' 项，请输入更多文字缩小范围。</small>')
  }
  box.selection=selected
  box.resetSelection=values=>{
   input.value='';selected.clear();box.open=false
   for(const x of choices)if(values?.includes(x.id))selected.add(x.id)
   draw()
  }
  input.oninput=draw
  input.onkeydown=e=>{if(e.key==='Enter')e.preventDefault()}
  list.oninput=e=>{
   const el=e.target
   if(el.checked)selected.add(el.value)
   else selected.delete(el.value)
   box.querySelector('summary').textContent=filterTitle[key]+(selected.size?' · '+selected.size:'')
  }
  field.append(box)
  draw()
 }
 field.insertAdjacentHTML('beforeend','<small>同类任选其一，跨类同时满足。数量按本届论文去重。</small>')
}
function selectedAffiliations(){
 return Object.fromEntries(affiliationKeys.map(k=>[k,[...($(k)?.selection||[])]]))
}
function restoreAffiliations(saved){
 for(const key of affiliationKeys)$(key)?.resetSelection(Array.isArray(saved?.[key])?saved[key]:[])
}
function affiliationMatches(p,range){
 return affiliationKeys.every(k=>!range?.[k]?.length||range[k].some(id=>p[k].includes(id)))
}
function affiliationChips(range,chip){
 for(const k of affiliationKeys)for(const id of range?.[k]||[]){
  chip(k==='regions'?regionName(id):activeSet.institutions[id][0],()=>setTeam({...range,[k]:range[k].filter(x=>x!==id)}))
 }
}
const evidenceLink=(url,title)=>'<a target="_blank" rel="noopener noreferrer" href="'+esc(url)+'">'+esc(title)+' ↗</a>'
function showAffiliations(p){
 const source={A:'会议论文',B:'会议展示',C:'其他版本'}
 const authors=p.a.split(/;\s*/)
 const ids=p.institutes
 const labels=ids.map(id=>{
  const [name,code,...aliases]=activeSet.institutions[id]
  return esc(name)+(aliases.length?' ('+esc(aliases.join(', '))+')':'')+(code?' · '+esc(regionName(code)):'')
 })
 const refs=a=>a?.ids.length?'<sup>'+a.ids.map(id=>ids.indexOf(id)+1).join(',')+'</sup>':''
 const button=$('aff'),container=$('authors')
 const info=document.createElement('div')
 info.className='org-list'
 button.parentElement.after(info)
 function render(open){
  const limit=open||authors.length<=6?authors.length:5
  container.innerHTML=authors.slice(0,limit).map((n,i)=>highlighted(n,'a')+refs(p.affiliations[i])).join(', ')+(limit<authors.length?' 等 '+authors.length+' 人':'')
  const sources=[...new Set(p.affiliations.filter(a=>a?.ids.length).map(a=>source[a.grade]))]
  const summary=sources.length?'<small>机构来源 · '+sources.join(' / ')+'</small>':''
  info.innerHTML=labels.slice(0,open?labels.length:2).map((name,i)=>'<div><sup>'+(i+1)+'</sup> '+name+'</div>').join('')+
   (labels.length>2&&!open?'另有 '+(labels.length-2)+' 家 · ':'')+summary
  if(open){
   info.innerHTML+='<div class="org-evidence">'+authors.map((name,i)=>{
    const a=p.affiliations[i]
    if(!a)return ''
    const flags=(a.flags||[]).map(flag=>({pending:'机构归属待核',conflict:'机构冲突待核',profile:'档案不一致',overlap:'多版本部分重合'})[flag]).join('、')
    return '<div>'+esc(name)+refs(a)+' · '+evidenceLink('https://openalex.org/'+a.work,source[a.grade])+
     (a.profile?' · '+evidenceLink('https://openalex.org/'+a.profile,'OpenAlex 档案'):'')+(flags?' · '+flags:'')+'</div>'
   }).join('')+'<small>机构按作品署名匹配。国家或地区指机构所在地，其他版本仅供核对。</small></div>'
  }
  button.textContent=open?'收起':'作者与机构'
  button.setAttribute('aria-expanded',String(open))
 }
 render(false)
 button.onclick=()=>render(button.getAttribute('aria-expanded')!=='true')
}

function mountSections(pane,p){
 for(const s of p.sections||[]){
  const block=document.createElement('details')
  block.className='english-section'
  block.dataset.kind=s.kind
  const version={conference:'会议原文',preprint:'预印本',unspecified:'版本待核'}[s.version]
  const url=s.url+(s.locator.startsWith('PDF')?'#page='+s.locator.match(/\d+/)[0]:'')
  block.innerHTML='<summary>'+esc(s.title)+'<small>'+(s.hash?'英文原文':'原文定位')+'</small></summary>'+
   '<div class="origin">'+evidenceLink(url,version)+' · '+esc(s.locator)+(s.work?' · '+evidenceLink('https://openalex.org/'+s.work,'OpenAlex'):'')+'</div><div class="paragraphs" lang="en"></div>'
  pane.append(block)
  const target=block.querySelector('.paragraphs')
  if(!s.hash){
   target.textContent=s.reason==='license'?'展示许可或版本待核，请查阅来源。':'章节边界或格式待核，请查阅来源。'
   continue
  }
  const credit=document.createElement('div')
  credit.className='origin'
  credit.innerHTML=esc(p.t)+' · '+esc(p.a)+' · '+evidenceLink(s.license==='cc-by'?'https://creativecommons.org/licenses/by/4.0/':s.license,'CC BY')+' · 自动节选并调整排版，公式和引用请核对原文。'
  block.append(credit)
  const label=block.querySelector('small')
  let body,translations,loading=false
  const language=async()=>{
   label.textContent=!s.translation||lang==='en'?'英文原文':lang==='both'?'中英对照 · 机器翻译':'中文 · 机器翻译'
   if(!block.open||loading)return
   loading=true
   if(!body)target.textContent='正在读取正文…'
   try{
    if(!body){
     const data=await catalogFile('/catalog/reading/'+s.hash+'.json')
     if(data.paperId!==p.d||data.id!==p.d+'/'+s.kind||!data.paragraphs?.length)throw Error('section mismatch')
     const seen=new Map()
     const hashes=await Promise.all(data.paragraphs.map(async text=>{
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
      return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
     }))
     body=data.paragraphs.map((text,i)=>{
      const hash=hashes[i]
      seen.set(hash,(seen.get(hash)||0)+1)
      return {text,id:hash+'-'+seen.get(hash)}
     })
    }
    if(s.translation&&lang!=='en'&&!translations){
     try{
      const part=await catalogFile('/catalog/reading/'+s.translation+'.json')
      if(part.source===s.hash&&part.paperId===p.d&&part.id===p.d+'/'+s.kind)translations=part.paragraphs
     }catch{ /* Keep the verified English text available. */ }
    }
    target.replaceChildren(...body.map(({id,text})=>{
     const pair=document.createElement('div')
     pair.dataset.paragraph=id
     function append(value,language){
      const node=document.createElement('p')
      node.lang=language
      node.textContent=value
      pair.append(node)
     }
     const zh=translations?.[id]
     const available=typeof zh==='string'&&zh.trim()
     if(lang!=='en'){
      if(available)append(zh,'zh-CN')
      else{
       const note=document.createElement('small')
       note.textContent='暂无可用译文 · 显示英文原文'
       note.lang='zh-CN'
       pair.append(note)
      }
     }
     if(!available||lang!=='zh')append(text,'en')
     return pair
    }))
    if(lang!=='en'&&!translations)label.textContent='英文原文'
   }catch{target.textContent='当前目录未提供此节或校验失败。请查阅来源，或收起后重试。'}
   finally{loading=false}
  }
  block.ontoggle=()=>{if(block.open)language()}
  block.refreshLanguage=language
  language()
 }
 pane.refreshLanguage=async()=>{
  const body=$('body')
  const top=body.getBoundingClientRect().top
  const anchor=[...pane.querySelectorAll('details[open] [data-paragraph]')].find(el=>el.getBoundingClientRect().bottom>top)
  const offset=anchor?.getBoundingClientRect().top
  pane.querySelector('.abstract').innerHTML=abstracts(p)
  await Promise.all([...pane.querySelectorAll('.english-section')].map(el=>el.refreshLanguage?.()))
  if(anchor&&offset<body.getBoundingClientRect().bottom&&pane.isConnected){
   const match=pane.querySelector('details[open] [data-paragraph="'+anchor.dataset.paragraph+'"]')
   if(match)body.scrollTop+=match.getBoundingClientRect().top-offset
  }
 }
}
