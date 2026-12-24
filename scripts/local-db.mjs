import {DatabaseSync} from 'node:sqlite'
import {readFileSync,readdirSync} from 'node:fs'
export function localDB(){
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync('./drizzle').filter(s=>s.endsWith('.sql')).sort())db.exec(readFileSync('./drizzle/'+f,'utf8'));
 return {
  prepare(sql){
   const q=db.prepare(sql);
   return {bind(...args){return {all:()=>({results:q.all(...args)})}}}
  },
  batch(batch){
   db.exec('BEGIN');
   try{const out=batch.map(q=>q.all());db.exec('COMMIT');return out}
   catch(err){db.exec('ROLLBACK');throw err}
  }
 }
}
