import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const fields = ['why', 'note', 'tag', 'score', 'read', 'star']
export function records(obj, validDOIs) {
  if (obj?.format !== 'kdd26-desk-1' || !Array.isArray(obj.entries)) throw Error('备份格式不符')
  const map = new Map()
  for (const [i, row] of obj.entries.entries()) {
    if (!validDOIs.has(row?.doi) || map.has(row.doi) ||
        !Number.isSafeInteger(row.time) || row.time <= 0 ||
        !(row.score === null || (Number.isInteger(row.score) && row.score >= 1 && row.score <= 10)) ||
        !['why','note','tag'].every(k => typeof row[k] === 'string' && row[k].length <= 100000) ||
        !['read','star'].every(k => typeof row[k] === 'boolean')) {
      throw Error('记录无效、DOI 未知或重复，序号 ' + (i + 1))
    }
    map.set(row.doi, row)
  }
  return map
}
export function compare(old, current) {
  const issues = []
  for (const [doi, row] of old) {
    const next = current.get(doi)
    if (!next) issues.push(doi + ' 缺失')
    else {
      const diff = fields.filter(k => row[k] !== next[k])
      if (diff.length) issues.push(doi + ' 不同字段 ' + diff.join(', '))
    }
  }
  for (const doi of current.keys()) if (!old.has(doi)) issues.push(doi + ' 新增')
  return issues
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const files = process.argv.slice(2)
    if (![1,2].includes(files.length)) throw Error('用法 node scripts/verify-migration.mjs before.json [after.json]')
    if (files.length === 2 && resolve(files[0]) === resolve(files[1])) throw Error('请选择两份不同的导出文件')
    const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8')
    const ids = new Set(JSON.parse(html.split('id="raw" type="application/json">')[1].split('</script>')[0]).map(p => p.d))
    const maps = files.map(f => records(JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, '')), ids))
    for (const m of maps) {
      const rows = [...m.values()]
      console.log('有效记录', rows.length, '评分', rows.filter(r=>r.score!==null).length, '有理由或笔记', rows.filter(r=>r.why||r.note).length)
      if (!rows.length) throw Error('空备份，请检查同步情况')
    }
    if (maps.length === 2) {
      const issues = compare(...maps)
      if (issues.length) {
        console.error(issues.join('\n'))
        process.exitCode = 1
      } else console.log('两份备份中的 DOI 和六项阅读数据完全一致')
    }
  } catch (e) {
    console.error(e instanceof SyntaxError ? 'JSON 无法解析' : e.message)
    process.exitCode = 2
  }
}
