import './base.css'
import {useEffect, useRef, useState, type FormEvent} from 'react'
import {createRoot} from 'react-dom/client'
import {ArrowUpRight, ArrowRight} from 'lucide-react'
import type {Env} from '../shared/types'
import {api, Button, Intro, Logo, Notice, sessionName} from './ui'
import Studio, {forgetPrivateLinks, hasPrivateLinks} from './Studio'
import Treasury from './Treasury'
import Participant from './Participant'
import Builder from './Builder'
import Home from './Home'
import {Field} from './Field'

function Login({env,done}:{env:Env,done:(env:Env)=>void}){
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(busy) return
    const input = event.currentTarget.elements.namedItem('key') as HTMLInputElement
    const key = input.value.trim()
    input.value=''
    setBusy(true)
    setError('')
    try{
      const next = await api<Env>('env',{},key)
      if(!next.admin || next.role!==env.role || next.mode!==env.mode){
        setError('Check your operator key for this service and try again.')
        return
      }
      try { sessionStorage.setItem(sessionName,key) }
      catch { setError('Allow session storage for this tab to sign in.'); return }
      done(next)
    }catch{setError('Unable to sign in. Check your connection and key.')}
    finally{setBusy(false)}
  }
  return <form className="panel ui-login stack" onSubmit={submit}>
    <Intro title={env.role==='research'?'Research Studio':'Private Treasury'}>Sign in with your operator key. It stays in this tab until you sign out or close the tab.</Intro>
    <label className="field">Operator key<input type="password" name="key" autoComplete="off" required/></label>
    {error&&<Notice kind="error">{error}</Notice>}
    <Button type="submit" busy={busy}>Sign in <ArrowRight/></Button>
  </form>
}

function Sample(){
  const [error,setError]=useState('')
  const started=useRef(false)
  useEffect(()=>{
    if(started.current)return
    started.current=true
    const hash = location.hash
    api<{token:string}>('sampleInvite').then(({token})=>{
      if(location.hash===hash) location.replace('#join/'+token)
    }).catch(e=>setError(e.message))
  },[])
  return error?<Notice kind="error">{error} <a href="#studio">View studies</a></Notice>:<p role="status">Opening a sample study…</p>
}

function Shell(){
  const [env,setEnv]=useState<Env>()
  const [error,setError]=useState('')
  const [hash,setHash]=useState(location.hash)
  useEffect(()=>{
    api<Env>('env').then(current=>{
      if(!current.admin||current.mode==='sandbox'){
        try{sessionStorage.removeItem(sessionName)}catch{}
      }
      setEnv(current)
    }).catch(e=>setError(e.message))
    const sync=()=>{setHash(location.hash);window.scrollTo(0,0)}
    window.addEventListener('hashchange',sync)
    return ()=>window.removeEventListener('hashchange',sync)
  },[])
  if(!env) return <main className="ui-page"><Field/>{error?<Notice kind="error">{error} <button className="link" onClick={()=>location.reload()}>Retry</button></Notice>:<p role="status">Opening Unpaired…</p>}</main>
  const research=env.role==='research'
  const sandbox=env.mode==='sandbox'
  const parts=(hash.slice(1)||(research?'home':'treasury')).split('/')
  const page=parts[0]
  const participant=['join','pass','claim','receipt'].includes(page)
  const home=research&&page==='home'
  const studio=research&&['studio','study','new','compare','rounds','admin'].includes(page)
  const treasury=!research&&['treasury','admin'].includes(page)
  const demo=research&&sandbox&&page==='try'
  const props={env,parts}
  const operator=research?'studio':'treasury'
  const login=(studio||treasury)&&!env.admin
  function logout(){
    if(hasPrivateLinks() && !window.confirm('Sign out and discard private invitation links? Any links in this tab or still being created will be lost unless you saved them elsewhere. They cannot be recovered.')) return
    try {sessionStorage.removeItem(sessionName)}
    catch {window.alert('Unable to clear the operator key from session storage. Close this tab and clear site data.')}
    forgetPrivateLinks()
    setEnv(current=>current && {...current,admin:false})
    setHash('#admin')
    location.replace('#admin')
  }
  const money=!research||page==='claim'||page==='receipt'
  return <>
    {!home&&<Field key={money?'sun':'sky'} tone={money?'sun':'sky'}/>}
    <header className="ui-head"><div className="ui-bar">
      {participant?<Logo/>:research?<a href="#home" className="ui-brand"><Logo/></a>:
        <a href={env.researchUrl+'/#home'} target="_blank" rel="noopener noreferrer" className="ui-brand"><Logo/></a>}
      {!participant&&<nav aria-label="Workspaces" className="ui-nav">
        {research?<a href="#studio" aria-current={studio?'page':undefined}>Studio</a>:
          <a href={env.researchUrl+'/#studio'} target="_blank" rel="noopener noreferrer">Studio <ArrowUpRight/></a>}
        {!research?<a href="#treasury" aria-current={treasury?'page':undefined}>Treasury</a>:
          <a href={env.treasuryUrl+'/#treasury'} target="_blank" rel="noopener noreferrer">Treasury <ArrowUpRight/></a>}
        {sandbox?(research?<a className="ui-sample" href="#try">Try a study</a>:
          <a className="ui-sample" href={env.researchUrl+'/#try'} target="_blank" rel="noopener noreferrer">Try a study <ArrowUpRight/></a>):
          env.admin?<button onClick={logout}>Sign out</button>:!login&&<a href="#admin">Sign in</a>}
      </nav>||<span/>}
      <div className={'ui-mode ui-mode-'+env.mode}>{sandbox?<><b>Sandbox</b><span>Simulated rewards</span></>:<><b>Zcash testnet</b><span>No real funds</span></>}</div>
    </div></header>
    <main className={home||participant?'ui-wide':'ui-page'}>
      {participant?<Participant {...props}/>:home?<Home {...props}/>:demo?<Sample/>:login?
        <Login env={env} done={current=>{setEnv(current);if(page==='admin') location.replace('#'+operator)}}/>:
        treasury?<Treasury {...props}/>:studio?page==='new'?<Builder key={hash} {...props}/>:<Studio {...props}/>:
        <Notice kind="error">This link is unavailable. Open the original link on the service that issued it.</Notice>}
    </main>
  </>
}
createRoot(document.getElementById('root')!).render(<Shell/>)
