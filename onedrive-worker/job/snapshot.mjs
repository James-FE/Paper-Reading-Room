// D1 reads run inside one batch transaction. Reject unexpected schema instead of silently omitting data.
const schema = "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' AND name <> '_cf_KV' ORDER BY type DESC, name"
const ident = s=>'"'+s.replaceAll('"','""')+'"'
function literal(v) {
 if(v===null)return 'NULL'
 if(typeof v==='string' && !v.includes('\0'))return "'"+v.replaceAll("'","''")+"'"
 if(Number.isSafeInteger(v))return String(v)
 throw Error('unsupported value')
}
export async function snapshot(db) {
 const spec={desk_history:['rev','owner','doi','body','saved'],desk_position:['owner','stamp','body'],desk_collection_position:['owner','collection_id','stamp','body']}
 const tables=Object.keys(spec)
 const [structure,...data]=await db.batch([schema,...tables.map(t=>'SELECT * FROM '+ident(t)+' ORDER BY 1,2'),"SELECT name,seq FROM sqlite_sequence WHERE name='desk_history'"].map(q=>db.prepare(q)))
 if(![structure,...data].every(r=>r.success))throw Error('snapshot failed')
 const objects=structure.results
 const defs=objects.filter(x=>x.type==='table')
 if(defs.length!==tables.length||defs.some(x=>!tables.includes(x.name)))throw Error('unexpected database layout')
 const statements=['PRAGMA defer_foreign_keys=TRUE;', ...defs.map(o=>o.sql+';')]
 for(const [i,t] of tables.entries()){
   for(const row of data[i].results){
     if(Object.keys(row).join()!==spec[t].join())throw Error('unexpected columns')
     statements.push('INSERT INTO '+ident(t)+' ('+spec[t].map(ident).join(',')+') VALUES ('+spec[t].map(k=>literal(row[k])).join(',')+');')
   }
 }
 for(const r of data.at(-1).results){
   statements.push("DELETE FROM sqlite_sequence WHERE name='desk_history';","INSERT INTO sqlite_sequence(name,seq) VALUES('desk_history',"+literal(r.seq)+");")
 }
 for(const o of objects)if(o.type!=='table')statements.push(o.sql+';')
 return new TextEncoder().encode(statements.join('\n')+'\n')
}
