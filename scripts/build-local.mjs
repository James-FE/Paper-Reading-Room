import { mkdirSync, copyFileSync, cpSync, rmSync } from 'node:fs'
rmSync('dist',{force:true,recursive:true})
mkdirSync('dist/server',{recursive:true})
mkdirSync('dist/.openai',{recursive:true})
copyFileSync('.openai/hosting.json','dist/.openai/hosting.json')
cpSync('drizzle','dist/drizzle',{recursive:true})
const {build}=await import('./compile.mjs');build()
