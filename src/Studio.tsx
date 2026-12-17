import { useState, useEffect, useRef } from 'react'
import QRCode from 'qrcode'
import { ArrowUpRight, ChevronLeft, Copy, Download, ExternalLink, Plus, Printer, RefreshCw, ChartColumn, Shuffle, Trash2, QrCode } from 'lucide-react'
import type { Env, Study, Thread } from '../shared/types'
import { api, money, when, saveJSON, copy, Button, Intro, Notice, Empty, Modal } from './ui'
import { Results, Responses, Comparison } from './Results'
import './studio.css'

type Detail = {study:Study,threads:Thread[]}
const batches = new Map<string,string[]>()
const issuing = new Set<symbol>()
export function hasPrivateLinks(){
  return batches.size>0 || issuing.size>0
}
export function forgetPrivateLinks(){
  batches.clear()
  issuing.clear()
}
const guard = (event:BeforeUnloadEvent) => {
  if (hasPrivateLinks()) {event.preventDefault(); event.returnValue = true}
}
window.addEventListener('beforeunload',guard)
const go = (route:string) => { location.hash = route }
function status(s:Study) {
  return s.status==='closed'?'Closed':s.responses===s.capacity?'Complete':s.invited===s.capacity?'Fully invited':'Open'
}

export default function Studio({env,parts}:{env:Env,parts:string[]}) {
  const [page,id,tab] = parts
  return <div className="rs">
    {page==='study' && id ? <DetailPage key={id} id={id} tab={tab} env={env}/> : <Library key={page} compare={page==='compare'}/>}
  </div>
}

function Library({compare}:{compare:boolean}) {
  const [list,setList] = useState<Study[]>()
  const [error,setError] = useState('')
  const load = () => {setError('');api<Study[]>('studies').then(setList).catch(e=>setError(e.message))}
  useEffect(load,[])
  if(error) return <Notice kind="error">{error} <button className="link" onClick={load}>Retry</button></Notice>
  if(!list) return <p role="status">Opening studies…</p>
  if(compare) return <Comparison studies={list}/>
  const own = list.filter(s=>!s.example)
  const examples = list.filter(s=>s.example)
  return <>
    <Intro title="Your studies" actions={<>
      {list.length>1 && <Button tone="soft" onClick={()=>go('compare')}><ChartColumn/> Compare studies</Button>}
      <Button onClick={()=>go('new')}><Plus/> New study</Button>
    </>}>{own.length ? 'Open a study to invite people, read responses or ask a follow-up.' : 'Start a study from scratch'+(examples.length?' or duplicate an example.':'.')}</Intro>
    {own.length>0 && <Shelf studies={own}/>}
    {examples.length>0 && <section className="rs-examples">
      <h2>Example studies</h2><p className="muted">Explore sample responses with simulated rewards.</p>
      <Shelf studies={examples}/>
    </section>}
    {!list.length && <Empty title="Ready for your first study?">Set a task and a fixed reward for each response.</Empty>}
  </>
}

function Shelf({studies}:{studies:Study[]}) {
  return <div className="rs-shelf">{studies.map((s,i)=>
    <a key={s.id} className={'rs-folder rs-color'+(i%4)} href={'#study/'+s.id}>
      <div className="rs-tab">{status(s)}</div>
      <div className="rs-sheet" aria-hidden="true"><div/><div/><div/></div>
      <div className="rs-cover">
        <div className="rs-caption"><h2>{s.title}</h2><ArrowUpRight/></div>
        <div>
          <div className="between"><strong>{s.responses} / {s.capacity} {s.capacity===1?'response':'responses'}</strong><span>{money(s.reward)} each</span></div>
          <progress value={s.responses} max={s.capacity} aria-label="Responses"/>
          <div>{batches.has(s.id)?'Unsaved invitation links':s.status==='closed'?'Enrollment ended':'Closes '+when(s.closes)}</div>
        </div>
      </div>
    </a>)}</div>
}

const tabs = {results:'Results',invite:'Invitations',responses:'Responses',setup:'Study details'}
function DetailPage({id,tab,env}:{id:string,tab?:string,env:Env}) {
  const [data,setData] = useState<Detail>()
  const [error,setError] = useState('')
  const [pending,setPending] = useState('')
  const [confirm,setConfirm] = useState(false)
  const [batch,setBatch] = useState(batches.get(id))
  const seq=useRef(0)
  async function run(action:string,fn:()=>Promise<void>) {
    setPending(action);setError('')
    try {await fn()} catch(e){setError((e as Error).message)}
    finally{setPending('')}
  }
  function load(silent=false) {
    const n=++seq.current
    const task=async()=>{
      const detail=await api<Detail>('results',{id})
      if(n===seq.current)setData(detail)
    }
    if(silent)void task().catch(()=>{})
    else void run('load',task)
  }
  useEffect(()=>{load()},[id])
  useEffect(()=>{
    const refresh=()=>{if(!pending && !document.hidden)load(true)}
    window.addEventListener('focus',refresh)
    return ()=>window.removeEventListener('focus',refresh)
  },[pending])
  const alert=error && <Notice kind="error">{error} <button className="link" onClick={()=>load()}>Refresh study</button></Notice>
  if(!data) return <>{alert || <p role="status">Opening study…</p>}</>
  const {study:s,threads} = data
  const active=tab && Object.hasOwn(tabs,tab)?tab:batch||(!s.invited && s.status==='open')?'invite':'results'
  const open=s.status==='open'
  function replaceStudy(study:Study) {seq.current++;setData(prev=>prev && {...prev,study})}
  return <>
    <div className="row rs-back"><a href="#studio"><ChevronLeft size={16}/> Studies</a>
      {s.example && <span className="chip">Example</span>}<span className="chip">{status(s)}</span>
    </div>
    <Intro title={s.title} actions={<>
      <Button tone="soft" disabled={!!pending} onClick={()=>load()} busy={pending==='load'}><RefreshCw/> Refresh</Button>
      <Button tone="soft" onClick={()=>go('new/'+id)}><Copy/> Duplicate</Button>
      <Button busy={pending==='report'} disabled={!!pending} onClick={()=>run('report',async()=>{
        saveJSON('study-'+id+'.json',await api('report',{id}))
      })}><Download/> Export report</Button>
    </>}>{s.responses} of {s.capacity} {s.capacity===1?'response':'responses'} · {money(s.reward)} each{env.mode==='sandbox'?' (simulated)':''}</Intro>
    <nav aria-label="Study" className="rs-nav">{Object.entries(tabs).map(([k,label])=>
      <a key={k} aria-current={active===k?'page':undefined} href={'#study/'+id+'/'+k}>{label}{k==='invite' && batch?' •':''}</a>)}</nav>
    {alert}
    {active==='results' && <Results study={s} threads={threads}/>}
    {active==='invite' && <Invitations s={s} env={env} busy={pending} batch={batch}
      clear={()=>{batches.delete(id);setBatch(undefined)}}
      generate={count=>run('invite',async()=>{
        const operation=Symbol()
        issuing.add(operation)
        let tokens:string[]
        try {
          const issued=await api<{tokens:string[]}>('invite',{id,count})
          // A reply arriving after sign-out must never restore private links.
          if(!issuing.has(operation))return
          tokens=issued.tokens
        } finally {issuing.delete(operation)}
        for(let i=tokens.length-1;i>0;i--){
          const j=Math.floor(crypto.getRandomValues(new Uint32Array(1))[0]/4294967296*(i+1))
          ;[tokens[i],tokens[j]]=[tokens[j],tokens[i]]
        }
        const links=tokens.map(t=>new URL('/#join/'+t,env.researchUrl).href)
        batches.set(id,links);setBatch(links)
        replaceStudy({...s,invited:s.invited+count})
        load(true)
      })}/>}
    {active==='responses' && <Responses study={s} threads={threads} update={t=>{
      seq.current++
      setData(prev=>prev && {...prev,threads:prev.threads.map(old=>old.id===t.id?t:old)})
    }}/>}
    {active==='setup' && <div className="rs-split">
      <div className="panel rs-block stack">
        <h2>Participant brief</h2><p>{s.intro}</p><h3>Task</h3><p>{s.task}</p>
        {s.questions.map((q,i)=><div className="rs-rule" key={q.id}><strong>{i+1}. {q.prompt}</strong>
          <p className="muted">{q.type==='rating'?'Rating from 1 to 5':q.type==='choice'?'Single choice':'Written response'} · {q.required?'Required':'Optional'}</p>
          {q.options && <ul>{q.options.map(o=><li key={o}>{o}</li>)}</ul>}</div>)}
      </div>
      <div className="panel rs-block stack">
        <h2>Study terms</h2>
        <dl>{Object.entries({'Published':when(s.created),'Scheduled close':when(s.closes),'Budget':money(s.capacity*s.reward),'Claims open':when(s.claimOpens),'Claim deadline':when(s.claimExpires),'Optional memo task':s.memoTest?'Included':'Off'}).map(([name,v])=>
          <div key={name} className="between"><dt>{name}</dt><dd>{v}</dd></div>)}</dl>
        <p className="muted">Duplicate this study to change its questions or run a new cohort. The report includes written answers and aggregate counts. Review free text before sharing.</p>
        {open && <Button tone="danger" onClick={()=>setConfirm(true)}>Close enrollment</Button>}
      </div>
    </div>}
    {confirm && <Modal title="Close enrollment?" onClose={()=>!pending && setConfirm(false)}>
      <div className="stack"><p>Unused links will stop working. Anyone still taking the study will lose the chance to submit. Earned rewards and conversations stay available. You can’t reopen this study.</p>
      <Button tone="danger" busy={pending==='close'} disabled={!!pending} onClick={()=>run('close',async()=>{
        try{replaceStudy(await api<Study>('close',{id}))}finally{setConfirm(false)}
      })}>Close enrollment</Button></div>
    </Modal>}
  </>
}


function Invitations({s,env,busy,batch,clear,generate}:{s:Study,env:Env,busy:string,batch?:string[],clear:()=>void,generate:(n:number)=>void}){
  const left=s.capacity-s.invited
  const [n,setN]=useState('1')
  const [confirm,setConfirm]=useState(false)
  const open=s.status==='open'
  const local=['127.0.0.1','localhost','[::1]'].includes(new URL(env.researchUrl).hostname)
  return <div className="rs-split">
    <section className="stack panel rs-block">
      <h2>{open?'Invite participants':'Enrollment ended'}</h2>
      <dl>{Object.entries({'Invitation slots':s.capacity,'Links created':s.invited,'Used once':s.responses,'Unused links':s.invited-s.responses}).map(([key,v])=><div className="between" key={key}><dt>{key}</dt><dd>{v}</dd></div>)}</dl>
      {open && !batch && (left>0?<form className="stack" onSubmit={e=>{e.preventDefault();generate(Number(n))}}>
        <label className="field">How many links? ({left} available)
          <input type="number" min={1} max={left} value={n} required onChange={e=>setN(e.target.value)}/></label>
        <p>Each link reserves one slot. Save or print it before reloading. Lost links can’t be replaced.</p>
        <Button type="submit" disabled={!!busy} busy={busy==='invite'}><QrCode/> Create {n==='1'?'invitation':'invitations'}</Button>
      </form>:<p>All links have been created. Duplicate this study to invite another cohort.</p>)}
      {!open && <p>Unused links have expired. Earned tickets keep their original deadline.</p>}
      {open && !batch && <Notice>{local?'Local links and QR codes work only on the host computer or on an Android phone with USB port forwarding. See docs/phone.md for setup.':'Participants need network access to both the study and treasury sites.'}</Notice>}
    </section>
    {batch ? <div className="stack">
      <div className="stack rs-controls">
        <h2>{batch.length} shuffled {batch.length===1?'invitation':'invitations'}</h2>
        <Notice>Save or print these private links now. They disappear on reload. A link can still appear here after use.</Notice>
        <div className="row">
          <Button onClick={()=>window.print()}><Printer/> Print QR codes</Button>
          <Button tone="soft" onClick={()=>saveJSON('private-invitations.json',{study:s.title,links:batch})}><Download/> Save links</Button>
          <Button tone="ghost" onClick={()=>setConfirm(true)}><Trash2/> Clear links</Button>
        </div>
      </div>
      <div className="rs-print">{batch.map(link=><Slip key={link} link={link} s={s} local={local} sandbox={env.mode==='sandbox'}/>)}</div>
      {confirm && <Modal title="Clear these links?" onClose={()=>setConfirm(false)}>
        <div className="stack"><p>Saved copies will still work until used or enrollment ends. You won’t be able to display these links again.</p>
        <Button tone="danger" onClick={()=>{clear();setConfirm(false);setN('1')}}>Clear from this page</Button></div>
      </Modal>}
    </div>:<section className="panel rs-block stack">
      <Shuffle size={30}/><h2>One person, one draw</h2>
      <p>Print and cut the shuffled invitations. Let each person draw one without recording who took which code.</p>
      <p>Anyone with the link can use it. Keep spare copies private and avoid sending codes in a group chat.</p>
      <p className="muted">A link limits submissions to one per invitation. It can’t prevent someone from using two different invitations.</p>
    </section>}
  </div>
}

function Slip({link,s,sandbox,local}:{link:string,s:Study,sandbox:boolean,local:boolean}){
  const ref=useRef<HTMLCanvasElement>(null)
  const [copied,setCopied]=useState('')
  const [failed,setFailed]=useState(false)
  useEffect(()=>{QRCode.toCanvas(ref.current!,link,{width:288,margin:4}).catch(()=>setFailed(true))},[link])
  return <article className="rs-slip">
    {failed?<strong>QR unavailable</strong>:<canvas ref={ref} aria-label="Scan to join this study"/>}
    <div className="stack">
      <div><h3>{s.title}</h3><p>Single use · {money(s.reward)}{sandbox?' simulated':''}</p><p className="muted">Submit by {when(s.closes)}</p></div>
      {local && <strong>Local link and QR code. Use the host computer or an Android phone with USB port forwarding.</strong>}
      <div className="row rs-controls">
        {s.status==='open' && <a className="rs-open" target="_blank" rel="noreferrer noopener" href={link}>Open study <ExternalLink size={16}/></a>}
        <Button tone="soft" onClick={async()=>{try{await copy(link);setCopied('Copied')}catch{setCopied('Select the link below')}}}><Copy/> {copied||'Copy link'}</Button>
      </div>
      <input className="rs-controls" aria-label="Private link" readOnly value={link} onFocus={e=>e.target.select()}/>
    </div>
  </article>
}


