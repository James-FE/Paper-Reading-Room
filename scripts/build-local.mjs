import { existsSync, mkdirSync, copyFileSync, cpSync, rmSync } from 'node:fs'
if(existsSync('dist/assets/catalog/reading'))throw Error('Private chapters staged. Move the verified dist/assets directory outside the repository before rebuilding.')
rmSync('dist',{force:true,recursive:true})
mkdirSync('dist/server',{recursive:true})
mkdirSync('dist/.openai',{recursive:true})
copyFileSync('.openai/hosting.json','dist/.openai/hosting.json')
cpSync('drizzle','dist/drizzle',{recursive:true})
const {build}=await import('./compile.mjs');build()
