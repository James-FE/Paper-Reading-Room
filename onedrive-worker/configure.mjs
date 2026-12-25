import fs from 'node:fs'
const db=JSON.parse(fs.readFileSync('secrets/db.json'))
const [name,source]=process.argv.slice(2)
if(!name || !source || name===source)throw Error('Provide separate backup Worker and D1 names')
if(db.name!==source||!db.uuid)throw Error('Wrong source')
const config={name,main:'job/worker.mjs',compatibility_date:'2026-11-01',
 observability:{enabled:true},workers_dev:false,preview_urls:false,
 d1_databases:[{binding:'SOURCE',database_name:db.name,database_id:db.uuid}],
 durable_objects:{bindings:[{name:'VAULT',class_name:'Vault'}]},
 migrations:[{tag:'v1',new_sqlite_classes:['Vault']}],
 triggers:{crons:['0 19 * * SAT']}}
fs.writeFileSync('wrangler.json',JSON.stringify(config,null,2))
