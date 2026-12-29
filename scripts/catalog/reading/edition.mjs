import reading from '../../../app/reading-index.js'
import pointers from '../../../app/translation-index.js'
import {digest} from '../load.mjs'

// Keep the English edition immutable so its original directory can be rebuilt.
const edition=structuredClone(reading)
for(const paper of Object.values(edition.papers))for(const section of paper.sections||[]){
 if(!section.hash||!Object.hasOwn(pointers,section.hash))continue
 const translation=pointers[section.hash]
 if(!/^[a-f0-9]{64}$/.test(translation))throw Error('Invalid translation pointer')
 section.translation=translation
}
export default edition

export function checkTranslation(body,source,translation){
 const {paragraphs}=translation
 if(translation.id!==body.id||translation.paperId!==body.paperId||translation.source!==source||
    !paragraphs||typeof paragraphs!=='object'||Array.isArray(paragraphs)||!Object.keys(paragraphs).length)
  throw Error('Translation source mismatch')
 const seen=new Map(),ids=new Set()
 for(const text of body.paragraphs){
  const h=digest(text)
  seen.set(h,(seen.get(h)||0)+1)
  ids.add(h+'-'+seen.get(h))
 }
 for(const [key,text] of Object.entries(paragraphs)){
  if(!ids.has(key)||typeof text!=='string'||!text.trim())throw Error('Translation paragraph mismatch')
 }
}
