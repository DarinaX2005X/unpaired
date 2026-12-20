// A fresh worker per visit, never connected to the IndexedDB workspace.
export function createRoleBrowser() {
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), {type:'module'})
  const pending = new Map()
  let next = 0
  let disposed = false
  worker.onmessage = ({data}) => {
    const job = pending.get(data.id)
    if(!job) return
    pending.delete(data.id)
    if(data.error) job.reject(Error(data.error))
    else job.resolve(data.result)
  }
  function failAll(error) {
    for(const job of pending.values()) job.reject(error)
    pending.clear()
  }
  function dispose() {
    if(disposed) return
    disposed = true
    worker.terminate()
    failAll(Error('Walkthrough closed.'))
  }
  worker.onerror = () => dispose()
  function call(action, body={}) {
    return new Promise((resolve,reject)=>{
      if(disposed) {reject(Error('Walkthrough closed.'));return}
      const id = ++next
      pending.set(id,{resolve,reject})
      worker.postMessage({walkthrough:true,id,action,body})
    })
  }
  return {call, dispose}
}
