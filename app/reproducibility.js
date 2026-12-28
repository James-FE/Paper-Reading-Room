// Only public facts enumerated in the build. The reader never contacts a source on its own.
const reproLabels={code:'有官方代码',data:'有公开数据',materials:'有公开实验材料',priority:'优先调查候选',barrier:'存在明确复现障碍'}
const studyFor=p=>researchFacts[activeSet.collectionId]?.[p.d]
function researchMatch(study,filters){
 return !filters?.length||!!study&&filters.every(k=>k==='data'?study.dataScope!=='examples'&&study.data?.some(([,url])=>url):k==='materials'?study.materialLink:study[k])
}
function initResearch(){
 const group=$('researchGroup')
 group.hidden=!researchFacts[activeSet.collectionId]
 group.innerHTML='<legend>复现条件</legend>'+Object.entries(reproLabels).map(([id,label])=>
  '<label><input type="checkbox" name="repro" value="'+id+'">'+label+'</label>').join('')
}
function researchDetail(p){
 const s=studyFor(p)
 if(!s)return ''
 const link=(url,title)=>/^https:\/\//.test(url)?'<a target="_blank" rel="noopener noreferrer" href="'+esc(url)+'">'+esc(title)+' ↗</a>':esc(title)
 const row=(label,body)=>'<dt>'+label+'</dt><dd>'+body+'</dd>'
 const list=items=>items?.map(esc).join('、')
 const status=s.barrier?'存在明确障碍':s.priority?'优先调查':s.pdf?'已查预印本':'已查摘要'
 const types=s.types||[]
 const behavioral=types.includes('行为实验')
 const trainingNA=behavioral&&types.length===1&&!s.entries?.some(e=>e.startsWith('训练'))
 const deps=[...s.needs||[],...s.dependencies||[]]
 const needs=s.recruit?'重做被试实验需招募并核对伦理要求。':behavioral?'若需重新采集，先核实被试招募与伦理要求。':''
 const advice=s.barrier||s.caution||(s.priority?'先核对数据划分、许可与运行环境。':s.materialLink?'先核对刺激版本、实验流程与分析方法。':types.includes('语言模型')?'先核对模型版本、提示词与接口权限。':behavioral?'先确认能否复用原始数据与实验材料。':'先核对方法、输入数据与代码版本。')
 const code=s.code?link(s.code,s.partial?'作者代码 · 部分公开':'作者代码 · 已确认'):s.project?link(s.project,'作者链接，代码待核'):'未知'
 const data=s.data?.map(([name,url])=>url?link(url,name):esc(name)+'（获取待核）').join('、')
 const materials=s.materialLink?link(s.materialLink,list(s.materials)||'公开材料'):s.materials?.length?list(s.materials)+'（公开性待核）':'未知'
 const compute=list(s.compute)||(trainingNA?'行为任务本身不适用训练要求，分析环境待核':'未知')
 return '<details id="repro"><summary>复现条件<small>'+status+'</small></summary><dl>'+
 (types.length?row('研究线索',list(types)):'' )+
 row('代码',code)+(s.entries?.length?row('入口线索',list(s.entries)):'')+
 row('数据',(data||'未知')+(s.behavior?' · 涉及行为数据':''))+row('实验材料',materials)+
 row('算力',compute)+(deps.length?row('依赖线索',list(deps)):'')+
 row('建议',esc([needs,advice].filter(Boolean).join(' ')))+
 row('证据',link(p.url,'论文页面')+(s.pdf?' · '+link(s.pdf,'预印本'):'')+(s.resource?' · '+link(s.resource,'补充资源'):'')+' · '+esc(s.date||researchDate))+
 '</dl><p>仅供初筛。公开文件仅能部分确认资源，未知表示证据不足。设备配置不代表最低要求。</p></details>'
}
