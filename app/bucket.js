// Identical deterministic routing on the client, server and build machine.
// Equality is always checked against the full paper ID inside the bucket.
function bucket(id,count){
 let h=0
 for(let i=0;i<id.length;i++)h=Math.imul(h,31)+id.charCodeAt(i)|0
 return (h>>>0)%count
}
