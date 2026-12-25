export function localTrial() {
  return {tool:()=>({compatible:false}),wrangler:async()=>{throw Error('TRIAL_REJECTED')}}
}
