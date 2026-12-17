import { useState, useEffect, useRef, useSyncExternalStore } from 'react'
import QRCode from 'qrcode'
import { ArrowUpRight, ChevronLeft, Copy, Download, ExternalLink, Plus, Printer, RefreshCw, ChartColumn, Trash2, QrCode } from 'lucide-react'
import type { Env, Study, Thread } from '../shared/types'
import { api, AppError, secret, money, when, saveJSON, copy, Button, Intro, Notice, Empty, Modal } from './ui'
import { invitationHash } from '../shared/invitations.mjs'
import { Results, Responses, Comparison } from './Results'
import './studio.css'

type Detail = {study:Study,threads:Thread[]}
type Batch = {state:'issuing'|'retry',links:string[]}|{state:'ready',links:string[],invited:number}
const batches = new Map<string,Batch>()
const listeners = new Set<()=>void>()
function subscribe(fn:()=>void){
  listeners.add(fn)
  return ()=>{listeners.delete(fn)}
}
function setBatch(id:string,value?:Batch){
  if(value)batches.set(id,value)
  else batches.delete(id)
  listeners.forEach(fn=>fn())
}
export function hasPrivateLinks(){
  return batches.size>0
}
export function forgetPrivateLinks(){
  batches.clear()
  listeners.forEach(fn=>fn())
}

async function register(id:string,origin:string,count:number){
  const previous=batches.get(id)
  if(previous && previous.state!=='retry')return
  const links=previous?.links??Array.from({length:count},()=>new URL('/#join/'+secret(),origin).href)
  const current:Batch={state:'issuing',links}
  setBatch(id,current)
  try{
    // Keep the display order independent of the registration order across retries.
    const hashes=await Promise.all(links.map(link=>invitationHash(link.split('#join/')[1])))
    hashes.sort()
    for(let attempt=0;attempt<2;attempt++){
      if(batches.get(id)!==current)return
      try {
        const {invited}=await api<{invited:number}>('invite',{id,hashes})
        if(!Number.isInteger(invited))throw new Error('Unexpected registration response.')
        // Neither a delayed reply nor a retry may resurrect links after sign-out.
        if(batches.get(id)===current)setBatch(id,{state:'ready',links,invited})
        return
      } catch(e) {
        if(attempt===0 && e instanceof AppError && e.code==='NETWORK')continue
        throw e
      }
    }
  } catch(e) {
    if(batches.get(id)!==current)return
    const declined=e instanceof AppError && ['CLOSED','CAPACITY','CONFLICT','BAD_INPUT','NOT_FOUND'].includes(e.code)
    setBatch(id,declined?undefined:{state:'retry',links})
    throw e
  }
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
    <Intro title="Study archive" actions={<>
      {list.length>1 && <Button tone="soft" onClick={()=>go('compare')}><ChartColumn/> Compare studies</Button>}
      <Button onClick={()=>go('new')}><Plus/> New study</Button>
    </>}/>
    {own.length>0 && <section className="rs-examples"><h2>Your studies</h2><Shelf studies={own}/></section>}
    {examples.length>0 && <section className="rs-examples">
      <h2>Example studies</h2>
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
  const batch=useSyncExternalStore(subscribe,()=>batches.get(id))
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
    if(batch?.state==='ready' && data && data.study.invited<batch.invited){
      setData(prev=>prev && {...prev,study:{...prev.study,invited:Math.max(prev.study.invited,batch.invited)}})
      load(true)
    }
  },[batch,data?.study.invited])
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
    <div className="row rs-back"><a href="#studio"><ChevronLeft size={16}/> Studies</a></div>
    <Intro title={s.title} actions={<>
      <Button tone="ghost" disabled={!!pending} onClick={()=>load()} busy={pending==='load'}><RefreshCw/> Refresh</Button>
      <Button tone="ghost" onClick={()=>go('new/'+id)}><Copy/> Duplicate</Button>
      <Button busy={pending==='report'} disabled={!!pending} onClick={()=>run('report',async()=>{
        saveJSON('study-'+id+'.json',await api('report',{id}))
      })}><Download/> Export report</Button>
    </>}>{s.example?'Example study · ':''}{status(s)} · {s.responses} of {s.capacity} {s.capacity===1?'response':'responses'} · {money(s.reward)} each{env.mode==='sandbox'?' (simulated)':''}</Intro>
    <nav aria-label="Study" className="rs-nav ui-tabs">{Object.entries(tabs).map(([k,label])=>
      <a key={k} aria-current={active===k?'page':undefined} href={'#study/'+id+'/'+k}>{label}{k==='invite' && batch && active!==k && <span> ({batch.links.length})</span>}</a>)}
      {active==='results'&&<Button tone="ghost" onClick={()=>go('compare/'+id)}><ChartColumn/> Compare studies</Button>}
    </nav>
    {alert}
    {active==='results' && <Results study={s} threads={threads}/>}
    {active==='invite' && (batch && batch.state!=='ready' ?
      <div className="panel stack rs-block">
        {batch.state==='issuing'?<p role="status">Registering invitations… Keep this tab open.</p>:<>
          <p>Registration is unconfirmed. Keep this tab open and retry with the same links, even if all slots appear taken. Retrying won’t reserve extra slots.</p>
          <div><Button disabled={!!pending} onClick={()=>run('invite',()=>register(id,env.researchUrl,batch.links.length))}>Retry registration</Button></div>
        </>}
      </div>:
      <Invitations s={s} env={env} busy={pending} batch={batch?.links}
        clear={()=>setBatch(id)}
        generate={count=>run('invite',()=>register(id,env.researchUrl,count))}/>)}
    {active==='responses' && <Responses study={s} threads={threads} update={t=>{
      seq.current++
      setData(prev=>prev && {...prev,threads:prev.threads.map(old=>old.id===t.id?t:old)})
    }}/>}
    {active==='setup' && <div className="rs-split rs-paper">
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
  return <div className="rs-split rs-paper rs-issue">
    <section className="stack rs-block">
      <h2>{!open?'Enrollment ended':batch?'Invitation totals':'Invite participants'}</h2>
      {open && !batch && (left>0?<form className="stack" onSubmit={e=>{e.preventDefault();generate(Number(n))}}>
        <label className="between rs-quantity">How many links?
          <input type="number" min={1} max={left} value={n} required onChange={e=>setN(e.target.value)}/></label>
        <p>{left===1?'This link reserves the last slot.':'Each link reserves one of the '+left+' remaining slots.'} Save or print before reloading. Lost links can’t be replaced.</p>
        <Button type="submit" disabled={!!busy} busy={busy==='invite'}><QrCode/> Create {n==='1'?'invitation':'invitations'}</Button>
        <p className="rs-network">{local?'Local links work on the host computer or an Android phone with USB port forwarding. See docs/phone.md for setup.':'Participants need access to both the study and treasury sites.'}</p>
      </form>:<p>All links have been created. Duplicate this study to invite another cohort.</p>)}
      {!open && <p>Unused links have expired. Earned tickets keep their original deadline.</p>}
      {(s.invited>0||batch)&&<dl>{Object.entries({'Invitation slots':s.capacity,'Links created':s.invited,'Used':s.responses,'Unused links':s.invited-s.responses}).map(([key,v])=><div className="between" key={key}><dt>{key}</dt><dd>{v}</dd></div>)}</dl>}
    </section>
    {batch ? <div className="stack rs-batch">
      <div className="stack rs-controls">
        <h2>{batch.length===1?'1 invitation ready':batch.length+' shuffled invitations'}</h2>
        <p role="status">Save or print {batch.length===1?'the private link':'these private links'} before reloading. Used links can still appear here.</p>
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
    </div>:<section className="stack rs-stub">
      <h2>Distribute privately</h2>
      <p>Print and cut the shuffled invitations. Let each person draw one without recording who took which code.</p>
      <p>Anyone with a link can use it. Keep spare copies private and avoid posting codes in a group chat.</p>
      <details><summary>Can someone answer twice?</summary><p>Each link works once. Someone with two links can submit two responses.</p></details>
    </section>}
  </div>
}

function Slip({link,s,sandbox,local}:{link:string,s:Study,sandbox:boolean,local:boolean}){
  const ref=useRef<HTMLCanvasElement>(null)
  const [copied,setCopied]=useState('')
  const [failed,setFailed]=useState(false)
  useEffect(()=>{QRCode.toCanvas(ref.current!,link,{width:288,margin:4}).catch(()=>setFailed(true))},[link])
  const reveal=useRef<HTMLDetailsElement>(null)
  async function copyLink(){
    try {await copy(link);setCopied('Copied')}
    catch {if(reveal.current)reveal.current.open=true;setCopied('Select the link below')}
  }
  return <article className="rs-slip">
    <div className="rs-pass">
      <div className="rs-code">
        {failed?<strong>QR unavailable</strong>:<canvas ref={ref} aria-label="Scan to join this study"/>}
      </div>
      <div className="rs-pass-body">
        <h3>{s.title}</h3>
        <p>Single use · {money(s.reward)}{sandbox?' simulated':''}</p>
        <p>Submit by {when(s.closes)}</p>
        {local&&<p className="rs-network">Local only. Use the host computer or an Android phone with USB port forwarding.</p>}
      </div>
    </div>
    <div className="rs-controls rs-private row">
      {s.status==='open' && <a className="ui-btn ui-soft" target="_blank" rel="noreferrer noopener" href={link}>Open study <ExternalLink size={16}/></a>}
      <Button tone="ghost" onClick={copyLink}><Copy/> <span role="status">{copied||'Copy link'}</span></Button>
      <details ref={reveal}><summary>Private link</summary>
        <input aria-label="Private link" readOnly value={link} onFocus={e=>e.target.select()}/>
      </details>
    </div>
  </article>
}
