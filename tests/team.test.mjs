import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {loadCatalog} from '../scripts/catalog/load.mjs'
const {teamInfo,teamMatches}=new Function(readFileSync('app/team.js','utf8')+';return {teamInfo,teamMatches}')()

test('author counts preserve aliases and separate missing affiliations from single institutions',()=>{
 const p=teamInfo('Tsz Kwan (Emmy) Wong; Maximilian Maier',false)
 assert.equal(p.byline,'Tsz Kwan (Emmy) Wong, Maximilian Maier')
 assert.equal(p.authorCount,2)
 assert.equal(p.orgCount,null)
 assert(teamMatches(p,{maxAuthors:2,unknown:true}))
 assert(!teamMatches(p,{maxAuthors:3,maxOrgs:2}))
 assert(!teamMatches(teamInfo('',true),{maxAuthors:3}))
 assert.equal(teamInfo('A, B, C, D',true).authorCount,4)
 assert.equal(teamInfo('A (Example University); B',true).orgCount,null)
})
test('institutions deduplicate across departments and include joint affiliations',()=>{
 const p=teamInfo('A (School of Science, Example University); B (School of Arts, Example University,Other University); C (Other University)',true)
 assert.equal(p.orgCount,2)
 assert(teamMatches(p,{minAuthors:3,maxAuthors:3,maxOrgs:2}))
 assert(!teamMatches(p,{maxAuthors:2}))
 assert(!teamMatches(p,{maxOrgs:1}))
 assert.equal(teamInfo('A (University of California, Berkeley); B (University of California, San Francisco)',true).orgCount,2)
})
test('current collections use their own byline formats',()=>{
 for(const c of loadCatalog().collections){
  const kdd=c.adapter==='kdd'
  const rows=c.papers.map(p=>teamInfo(p.a,kdd))
  assert.equal(rows.filter(p=>teamMatches(p,{maxAuthors:3})).length,kdd?217:185)
  assert.equal(rows.filter(p=>teamMatches(p,{maxAuthors:3,maxOrgs:2})).length,kdd?198:0)
 }
})
