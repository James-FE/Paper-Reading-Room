// Offline screening. No API requests, generated classifications or abstracts enter the production catalog.
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync, renameSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { digest } from './load.mjs'

const entities = {amp:'&',nbsp:' ',lt:'<',gt:'>',quot:'"',apos:"'",ndash:'–',mdash:'—',rsquo:'’'}
export function plain(text) {
  return (text ?? '').replace(/<\/?(?:p|div|br|li|blockquote)\b[^>]*>/gi, ' ')
    .replace(/<\/?(?:i|b|em|strong|u|span|a|sup|sub|small|font)\b[^>]*>/gi, '')
    .replace(/&(#[0-9]+|#x[\da-f]+|[a-z]+);/gi, (token,key)=>{
      if (!key.startsWith('#')) return entities[key] ?? token
      const n=Number(key.slice(1).replace(/^x/i,'0x'))
      return n>0 && n<=0x10ffff ? String.fromCodePoint(n) : token
    }).normalize('NFC').replace(/\s+/g,' ').trim()
}
const signals = [
  ['语言模型', /\b(?:[a-z]?llms?|large language models?|language models?|chatgpt|gpt[- ]?[2345]\w*|claude|llama|gemini|bert|nlp|natural language processing)\b/i],
  ['视觉与多模态', /\b(?:vlms?|vision[- ]language|vision transformers?|multimodal (?:large |foundation )?models?|computer vision|stable diffusion|image generation|clip model)\b/i],
  ['神经网络', /\b(?:neural (?:networks?|nets?)|deep learning|transformers?|rnns?|cnns?|lstms?|autoencoders?|deep neural|diffusion models?|deep reinforcement learning|self-supervised learning)\b/i],
  ['人工智能', /\b(?:artificial intelligence|generative ai|genai|chatbots?|foundation models?|machine learning|artificial agents?|intelligent agents?|neuro.symbolic|generative models?|deep learning systems?|ai agents?|artificial life|support vector machines?|random forests?|robot(?:s|ics)?)\b/i],
  ['模型评测与学习', /\b(?:in-context learning|fine-tuning|prompt engineering|mechanistic interpretability|word embeddings?|retrieval-augmented generation|chain.of.thought|multi-agent systems?|machine translation)\b/i]
]
const borderline=/\b(?:reinforcement learning|q-learning|agent.based model\w*|multi.agent|computational model\w*|bayesian model\w*|human.computer interaction|computer science|embeddings?|classification algorithm|model.based planning|representation learning|symbolic reasoning)\b/i
export function screen(title,abstract,keywords) {
  const hit=[]
  for(const [field,text] of [['标题',title],['摘要',abstract],['关键词',keywords.join(' ')]]){
    for (const [topic,re] of signals) {
      const m=re.exec(text)
      if(m) hit.push({field,topic,term:m[0]})
    }
    if (/\bAI\b/.test(text)) hit.push({field,topic:'人工智能',term:'AI'})
  }
  const explicit=hit.some(h=>h.field==='标题') ||
    (hit.some(h=>h.field==='摘要') && hit.some(h=>h.field==='关键词')) ||
    new Set(hit.filter(h=>h.field==='摘要').map(h=>h.topic)).size>=2
  const clue=borderline.exec([title,abstract,...keywords].join(' '))?.[0]
  return {tier:explicit?'优先核对':hit.length?'可能相关':clue?'边界复核':'未命中',hit,clue:clue??null}
}

export function normalize(items,expected) {
  assert.equal(items.length,expected,'Check coverage against API total')
  const seen=new Set(),titles=new Map()
  const records=items.map(x=>{
    const key=/^ark:\/13030\/qt([a-z0-9]{8})$/.exec(x.id)?.[1]
    assert(key && x.permalink==='https://escholarship.org/uc/item/'+key,'Invalid eScholarship identifier')
    assert(!seen.has(x.id),'Duplicate ARK')
    seen.add(x.id)
    assert(x.volume==='48' && x.issue==='0' && /^2026-/.test(x.published) && x.status==='PUBLISHED','Unexpected publication')
    assert.equal(x.authors.nodes.length,x.authors.total,'Incomplete author list')
    const title=plain(x.title), abstract=plain(x.abstract), keywords=(x.keywords??[]).map(plain)
    assert(title,'Missing title')
    const authors=x.authors.nodes.map(a=>plain(a.name))
    const normalized=title.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
    titles.set(normalized,(titles.get(normalized)??0)+1)
    const paperId='escholarship:'+key
    return {paperId,ark:x.id,title,authors,abstract,keywords,url:x.permalink,rights:x.rights,
      published:x.published,updated:x.updated,volume:x.volume,issue:x.issue,
      pageEvidence:[x.fpage,x.lpage,x.pagination],lengthStatus:'待核实',
      fingerprint:digest(JSON.stringify([title,authors,abstract,keywords,x.rights])),
      ...screen(title,abstract,keywords),normalized}
  })
  return records.map(({normalized,...r})=>({...r,titleCollision:titles.get(normalized)>1}))
}

const endpoint='https://escholarship.org/graphql'
const source='https://escholarship.org/uc/cognitivesciencesociety/48/0'
const unit='cognitivesciencesociety'
const fields='id title permalink published updated volume issue status type fpage lpage pagination rights isPeerReviewed keywords abstract authors{total nodes{name}}'
export function query(args) {
  return '{unit(id:"'+unit+'"){name items('+args+'){total more nodes{'+fields+'}}}}'
}
export function mergeBatches(batches,expected) {
  const all=new Map()
  for(const batch of batches){
    for(const row of batch) {
      if(row.volume!=='48'||row.issue!=='0')continue
      const old=all.get(row.id)
      if(old) {
        for(const name of fields.split(' ').slice(0,-1).concat('authors')){
          assert.deepEqual(old[name],row[name],'Conflicting upstream field '+name+' for '+row.id)
        }
      }
      all.set(row.id,row)
    }
  }
  const records=normalize([...all.values()],expected).sort((a,b)=>a.ark<b.ark?-1:1)
  const counts=Object.fromEntries(Object.entries(Object.groupBy(records,x=>x.tier)).map(([k,v])=>[k,v.length]))
  return {format:'cogsci-screening-1',source,endpoint,unit,expected,counts,records}
}

// The date-filtered cursor can return HTTP 500. Use dates for the control count,
// then traverse the unfiltered addition timeline, keeping only volume 48 issue 0.
export async function collect(get) {
  const [probe,first]=await get('start',
    '{unit(id:"'+unit+'"){year:items(first:1,after:"2026-01-01",before:"2027-01-01",order:PUBLISHED_DESC){total} '+
    'items(first:500,order:ADDED_DESC){more nodes{'+fields+'}}}}')
  const expected=probe.total
  assert(Number.isSafeInteger(expected) && expected>0,'Invalid count')
  const pages=[], ids=new Set(), cursors=new Set()
  let page=first
  while(true) {
    pages.push(page.nodes)
    for(const r of page.nodes) if(r.volume==='48'&&r.issue==='0') ids.add(r.id)
    if(ids.size>=expected) break
    assert(page.more && page.nodes.length && !cursors.has(page.more) && pages.length<8,
      'Incomplete snapshot. Inspect upstream count and cursor.')
    cursors.add(page.more)
    const [,next]=await get('page-'+pages.length,query('more:'+JSON.stringify(page.more)))
    page=next
  }
  return mergeBatches(pages,expected)
}

async function main() {
  const label=process.argv[2]
  assert(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(label??''),'Pass a snapshot name, e.g. 2026-12-24')
  const root=fileURLToPath(new URL('../../private/cogsci-2026/',import.meta.url))
  const dir=resolve(root,label)
  mkdirSync(dir,{recursive:true})
  const stamp=resolve(root,'last-request')
  const data=await collect(async (name,q)=>{
    const path=resolve(dir,name+'.json')
    let unitData
    if(existsSync(path)){
      const saved=JSON.parse(readFileSync(path,'utf8'))
      assert.equal(saved.query,q,'Snapshot changed. Use a fresh name.')
      unitData=saved.unit
    }else{
      if(existsSync(stamp))await delay(Math.max(0,statSync(stamp).mtimeMs+32000-Date.now()))
      writeFileSync(stamp,'')
      const res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({query:q}),signal:AbortSignal.timeout(90000)})
      if(!res.ok)throw Error('API status '+res.status+'. Retry later with the same snapshot name.')
      const result=await res.json()
      assert(!result.errors && result.data?.unit?.items?.nodes,'Invalid GraphQL response')
      unitData=result.data.unit
      writeFileSync(path+'.tmp',JSON.stringify({query:q,unit:unitData}))
      renameSync(path+'.tmp',path)
    }
    return [unitData.year,unitData.items]
  })
  const path=resolve(dir,'screening.json')
  const result=JSON.stringify({...data,notice:'Source titles and abstracts converted to plain text. Screening labels are local estimates. See authors, url and rights per record.'},null,2)+'\n'
  if(existsSync(path)) assert.equal(digest(readFileSync(path)),digest(result),'Output differs. Use a fresh snapshot name.')
  else writeFileSync(path,result,{flag:'wx'})
  console.log(data.records.length,data.counts,path)
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url))await main()
