// Only the KDD adapter supplies parenthesized affiliations. Its list separator
// is a bare comma, while a comma followed by a space usually separates units.
function institutionKey(value){
 const parts=value.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim()
  .replace(/\buniversty\b/g,'university').split(/, +/)
 const index=parts.findIndex(s=>/\b(vinuniversity|university|universität|institute of technology|chinese academy of sciences)\b/.test(s))
 const name=index<0?parts.join(', '):parts.slice(index).join(', ')
 return name.replace(/^the /,'').replace(/^university of the chinese academy/,'university of chinese academy')
}
function teamInfo(raw,kdd){
 const authors=raw.trim().split(/;\s*/).filter(Boolean)
 const institutions=new Set(),names=[]
 let complete=kdd&&authors.length>0
 for(const author of authors){
  const entry=kdd&&author.match(/^(.+?) \((.+)\)$/)
  if(!entry){
   complete=false
   // Two KDD listings only have comma-separated names and no institutions.
   names.push(...(kdd&&authors.length===1?author.split(/,\s+/):[author]))
   continue
  }
  names.push(entry[1])
  for(const unit of entry[2].split(/,(?!\s)| and (?=University of Gothenburg)/)){
   const key=institutionKey(unit)
   if(!key||/^(unknown|none|n\/a|independent researcher|-)$/i.test(key))complete=false
   else institutions.add(key)
  }
 }
 return {byline:names.join(', '),authorCount:names.length||null,orgCount:complete?institutions.size:null}
}
function teamMatches(p,r){
 if(!r)return true
 if((r.minAuthors||r.maxAuthors)&&(!p.authorCount||p.authorCount<(r.minAuthors||1)||p.authorCount>(r.maxAuthors||Infinity)))return false
 if(r.unknown)return p.orgCount==null
 if(!r.minOrgs&&!r.maxOrgs)return true
 return p.orgCount!=null&&p.orgCount>=(r.minOrgs||1)&&p.orgCount<=(r.maxOrgs||Infinity)
}
function rangeLabel(min,max,unit){
 if(!min&&!max)return ''
 return (min&&max?(min===max?min:min+'–'+max):min?'≥'+min:'≤'+max)+' '+unit
}
function teamLabels(r){
 return r?[rangeLabel(r.minAuthors,r.maxAuthors,'位作者'),r.unknown?'机构未知':rangeLabel(r.minOrgs,r.maxOrgs,'家机构')]:['','']
}
function panelSelections(){
 const repro=Array.from($('researchGroup').querySelectorAll(':checked'),input=>input.value)
 return {...selectedAffiliations(),repro,rating:$('rating').value,venueTrack:$('venueTrack').value,cycle:activeSet.programGroups?'':$('cycle').value}
}
function activeCriteria(r){
 return r?[...teamLabels(r),r.rating,r.venueTrack,r.cycle,...(r.repro||[]),...(r.institutes||[]),...(r.regions||[])].filter(Boolean).length:0
}
const teamInputs=['minAuthors','maxAuthors','minOrgs','maxOrgs']
function teamDraft(){
 const r=panelSelections()
 if($('unknownOnly').checked&&activeSet.hasOrgs)r.unknown=true
 for(const key of teamInputs){
  const input=$(key)
  if(input.disabled)continue
  if(!input.validity.valid)return {error:'请输入大于零的整数'}
  if(input.value)r[key]=input.valueAsNumber
 }
 if(r.minAuthors>r.maxAuthors||r.minOrgs>r.maxOrgs)return {error:'最少数量不能超过最多数量'}
 return r
}
function previewTeam(){
 const unknown=$('unknownOnly').checked
 $('minOrgs').disabled=$('maxOrgs').disabled=unknown||!activeSet.hasOrgs
 const r=teamDraft()
 $('teamApply').disabled=!!r.error
 $('teamPreview').textContent=r.error||'预计命中 '+num(papers.filter(p=>match(p,r)).length)+' 篇'
}
function fillTeam(r={}){
 restoreAffiliations(r)
 for(const el of $('researchGroup').querySelectorAll('input'))el.checked=!!r.repro?.includes(el.value)
 $('rating').value=r.rating||''
 $('venueTrack').value=r.venueTrack||''
 if(!activeSet.programGroups)$('cycle').value=r.cycle||''
 for(const key of teamInputs)$(key).value=r[key]||''
 $('unknownOnly').checked=!!r.unknown&&activeSet.hasOrgs
 previewTeam()
}
function setTeam(r){
 activeSet.team=activeCriteria(r)?r:null
 $('teamBlock').open=false
}
function initTeam(){
 initResearch()
 affiliationOptions()
 activeSet.hasOrgs=papers.some(p=>p.orgCount!=null)
 $('orgFields').hidden=!activeSet.hasOrgs
 $('teamHint').textContent=activeSet.hasOrgs?'留空不限，填相同数字可精确筛选。机构数按署名估算，限定数量时排除未知。':activeSet.institutions?'机构检索包含其他版本线索。':'本届机构未知，仅筛选作者。留空不限，填相同数字可精确筛选。'
 setTeam(null)
}
