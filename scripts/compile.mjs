import fs from 'node:fs'
const read=f=>fs.readFileSync(f,'utf8')
const html=read('app/index.html').replace('/* CLOUD_STYLE */',()=>read('app/sync.css')+'\n'+read('app/backup.css')).replace('/* CLOUD_CODE */',()=>read('app/sync.js')+'\n'+read('app/backup.js'))
const papers=JSON.parse(html.split('id="raw" type="application/json">')[1].split('</script>')[0])
if(new Set(papers.map(x=>x.d)).size!==1407||!html.includes('function syncDesk('))throw Error('Incomplete build')
new Function(html.split('<script>').at(-1).split('</script>')[0])
const src=read('worker/index.js').replace("'SITE_HTML'",()=>JSON.stringify(html)).replace("['PAPER_IDS']",()=>JSON.stringify(papers.map(p=>p.d)))
fs.writeFileSync('dist/server/index.js',src)
