// A separate synthetic judge workspace per browser profile. The regular web
// application never loads this adapter and keeps its HTTP origins separate.
let runner,seq=0
const key='unpaired.local-demo.v1'
let db
function openWorkspace(){
  db ??= new Promise((resolve,reject)=>{
    const req=indexedDB.open(key,1)
    req.onupgradeneeded=()=>req.result.createObjectStore('trial')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
  return db
}
async function state(value) {
  const storage=await openWorkspace()
  return new Promise((resolve,reject)=>{
    const tx=storage.transaction('trial',value?'readwrite':'readonly')
    const s=tx.objectStore('trial')
    const job=value?s.put(value,'db'):s.get('db')
    tx.oncomplete=()=>resolve(job.result)
    tx.onabort=()=>reject(tx.error)
  })
}
const jobs=new Map()
function work(data){
  return new Promise((resolve,reject)=>{
    if(!runner){
      runner=new Worker(new URL('./worker.mjs',import.meta.url),{type:'module'})
      runner.onmessage=({data})=>{ jobs.get(data.id)?.resolve(data);jobs.delete(data.id) }
      runner.onerror=()=>{for(const {reject} of jobs.values())reject(Error('Worker failed'));jobs.clear();runner.terminate();runner=null}
    }
    const id=++seq
    jobs.set(id,{resolve,reject})
    runner.postMessage({...data,id})
  })
}
export async function trial(verb,body) {
  const role=location.pathname.startsWith('/treasury')||/^#(claim|receipt|wallet|treasury)(\/|$)/.test(location.hash)?'treasury':'research'
  if(verb==='env')return {result:{role,mode:'sandbox',admin:true,researchUrl:location.origin,treasuryUrl:location.origin+'/treasury'}}
  const run=async ()=>{
    const res=await work({role,verb,body,snapshot:await state()})
    if(res.snapshot)await state(res.snapshot)
    return res
  }
  return navigator.locks.request(key,run)
}
