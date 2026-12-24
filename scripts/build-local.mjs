import { mkdirSync, copyFileSync, cpSync } from 'node:fs'
mkdirSync('dist/server',{recursive:true})
mkdirSync('dist/.openai',{recursive:true})
copyFileSync('.openai/hosting.json','dist/.openai/hosting.json')
cpSync('drizzle','dist/drizzle',{recursive:true})
await import('./compile.mjs')
