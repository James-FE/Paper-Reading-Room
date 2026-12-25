import { preflight } from './preflight.mjs'
import { wranglerVersion } from './toolchain.mjs'

// Offline site fixture only. No production credentials, shell or HTTP adapter.
export async function simulate(p,baseline,mode,ciSha,getMain) {
  const config = {
    name:'fixture-reader', main:'cloudflare/entry.mjs', compatibility_date:'2026-12-01',
    workers_dev:true, preview_urls:false,
    d1_databases:[{binding:'DB',database_name:'fixture-db',database_id:'22222222-2222-4222-8222-222222222222'}],
    services:[{binding:'ASSETS',service:'fixture-catalog'}]
  }
  const directory = p.assets.find(([path]) => path.startsWith('catalog/directory/'))?.[1]
  const registration = {...baseline,config,directory,domain:'reader.example.invalid',account:'a'.repeat(32)}
  const bundle = {sha:p.target,kind:'portable',config,entryHash:p.entryHash,workerHash:p.workerHash}
  const position = {owner:'fixture',stamp:1,body:'{"doi":"sample","stamp":1}'}
  const bookmark = 'fixture-only'
  let release
  return preflight(p,registration,mode,{
    quality:()=>({sha:ciSha,passed:ciSha === p.target}),
    permissions:()=>({readD1:true,bookmark:true,inspect:true,updateWorker:mode === 'publish'}),
    tool:()=>({version:wranglerVersion,compatible:true}),
    bundle:()=>bundle,
    site:async()=>({
      main:await getMain(),account:registration.account,domain:registration.domain,config,directory,
      traffic:[{version:release?.version ?? baseline.version,percent:100}],release,
      access:'owner-only',secrets:{OWNER_EMAIL:'secret_text'},catalogPrivate:true,
      triggersUnchanged:true,protectionsUnchanged:true
    }),
    mark:()=>({bookmark,counts:{desk_history:0,desk_position:1,desk_collection_position:0}}),
    page:(_,table,offset)=>({bookmark,offset,done:true,rows:table === 'desk_position' ? [position] : []}),
    anonymous:()=>({status:403,body:''}),
    wrangler(command) {
      const reply = {version:wranglerVersion,ok:true,bundle}
      if (command.includes('--dry-run')) return reply
      if (mode !== 'publish' || release) throw Error()
      release = {version:'33333333-3333-4333-8333-333333333333',previous:baseline.version,
        sha:p.target,workerHash:p.workerHash,entryHash:p.entryHash}
      return {...reply,versionId:release.version}
    }
  })
}
