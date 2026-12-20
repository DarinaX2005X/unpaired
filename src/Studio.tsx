import {MemoEvidence,MemoShortcut} from './MemoEvidence'
import { useState, useEffect, useRef, useSyncExternalStore } from 'react'
import QRCode from 'qrcode'
import { ArrowRight, Search, FilePenLine, ChevronLeft, Copy, Download, ExternalLink, Plus, Printer, RefreshCw, RotateCw, ChartColumn, Trash2, QrCode } from 'lucide-react'
import type { Env, Finding, Study, Thread } from '../shared/types'
import { api, AppError, secret, money, when, saveJSON, copy, Button, Intro, Notice, Modal } from './ui'
import { invitationHash } from '../shared/invitations.mjs'
import {readDraft,readPending} from '../shared/publication.mjs'
import { Results, Responses, Comparison, useViewTask } from './Results'
import { Findings, useFindingDialogs } from './Findings'
import RoundsPage from './Rounds'
import {SummaryExport} from './SummaryExport'
import './studio.css'

type Detail = {study:Study,threads:Thread[],findings:Finding[]}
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
  const [page,id,tab,threadId] = parts
  return <div className="rs">
    {page==='study' && id ? <DetailPage key={id} id={id} tab={tab} threadId={threadId} env={env}/> :
      page==='rounds' && id ? <RoundsPage key={id} id={id}/> : <Library key={parts.join('/')} env={env} compare={page==='compare'}/>}
  </div>
}

function Library({compare,env}:{compare:boolean,env:Env}) {
  const [list,setList] = useState<Study[]>()
  const [error,setError] = useState('')
  function load(){
    setError('')
    api<Study[]>('studies').then(setList).catch(e=>setError(e.message))
  }
  useEffect(()=>{
    load()
    if(!compare){
      window.addEventListener('focus',load)
      return ()=>window.removeEventListener('focus',load)
    }
  },[compare])
  if(error) return <Notice kind="error">{error} <button className="link" onClick={load}>Retry</button></Notice>
  if(!list) return <p role="status">Opening studies…</p>
  if(compare) return <Comparison studies={list}/>
  const own = list.filter(s=>!s.example)
  const drafts=localDrafts(env.mode,list)
  const unsaved=own.filter(s=>batches.has(s.id))
  return <>
    <div className="rs-index-head between">
      <h1>Studies</h1>
      <div className="row">
        {list.length>1&&<Button tone="soft" onClick={()=>go('compare')}><ChartColumn/> Compare studies</Button>}
        <Button onClick={()=>go('new')}><Plus/> New study</Button>
      </div>
    </div>
    {!list.length&&!drafts.length&&<p className="rs-first">Start with a task and one question. You can save a draft on this device and preview it before inviting anyone.</p>}
    {unsaved.map(s=><a key={s.id} className="rs-attention" href={'#study/'+s.id+'/invite'}>
      <QrCode/> <span>{s.title} · {batches.get(s.id)?.state==='ready'?'Save your invitations before leaving':'Finish creating invitations'}</span> <ArrowRight/>
    </a>)}
    {drafts.length>0&&<section className="rs-drafts">
      <h2>Continue on this device</h2>
      {env.mode==='testnet'&&<p className="muted">Signing out leaves study drafts in this browser. Discard them in the editor before sharing the device.</p>}
      {drafts.map(d=><a key={d.href} href={d.href}><FilePenLine/><b>{d.title}</b><span>{d.pending?'Check publication':'Resume draft'} <ArrowRight/></span></a>)}
    </section>}
    {list.length>0&&<Shelf studies={list}/>}
  </>
}

function localDrafts(mode:Env['mode'],studies:Study[]){
  const drafts:{title:string,href:string,pending:boolean}[]=[]
  for(const id of ['new',...studies.flatMap(s=>[s.id,'round:'+s.id])]){
    try{
      const key='unpaired:builder:'+mode+':'+id
      const draft=readDraft(localStorage,key)
      const pending=readPending(localStorage,key)
      if(draft||pending) drafts.push({
        title:String((draft as {title?:string}|null)?.title||(pending?.setup as {title?:string}|undefined)?.title||'Untitled study'),
        href:id==='new'?'#new':id.startsWith('round:')?'#new/'+id.slice(6)+'/round':'#new/'+id,pending:!!pending
      })
    }catch{/* Private browsing or a malformed local draft must not block access to published studies. */}
  }
  return drafts
}

function Shelf({studies}:{studies:Study[]}) {
  const [filter,setFilter]=useState('')
  const [group,choose]=useState('All')
  const term=filter.toLowerCase().trim()
  const projects=new Map<string,Study[]>()
  for(const study of studies){
    const id=study.round.projectId
    if(!projects.has(id))projects.set(id,[])
    projects.get(id)!.push(study)
  }
  // A team can start a real round from a seeded project. Keep the original
  // project title and previous-round link, but separate the two data sources.
  function section(example:boolean){
    const entries=[...projects.entries()].flatMap(([id,rounds])=>{
      const title=rounds.find(s=>s.id===id)?.title??rounds.at(-1)!.title
      const shown=rounds.filter(s=>s.example===example&&
        (group==='All'||(group==='Replies'?s.replies:(group==='Open')===(s.status==='open'&&s.responses<s.capacity)))&&
        (s.title.toLowerCase().includes(term)||title.toLowerCase().includes(term)))
      return shown.length?[{id,title,shown,multiple:rounds.length>1}]:[]
    })
    if(!entries.length)return null
    return <section className="rs-collection">
      {example?<div className="rs-source"><h2>Sample studies</h2></div>:
        <h2 className="rs-source">Your studies</h2>}
      <div className="rs-shelf">{entries.map(({id,title,shown,multiple})=>{
        const latest=shown.find(s=>s.round.previousId)
        return <article className="rs-project" key={id}>
          {multiple&&<header className="rs-project-title">
            <div><h3>{example&&title==='Payment preview · Original'?'Payment preview':title}</h3>{latest&&<p>{latest.round.changeNote}</p>}</div>
            {latest&&<a className="ui-btn ui-soft" href={'#rounds/'+latest.id}><ChartColumn/>Compare rounds</a>}
          </header>}
          {shown.map(s=><StudyRow key={s.id} study={s} project={multiple?title:undefined} compare={!!s.round.previousId&&s!==latest}/>)}
        </article>
      })}</div>
    </section>
  }
  const own=section(false)
  const examples=section(true)
  return <div className="rs-library">
    {(studies.length>5||filter||group!=='All')&&<div className="rs-tools between">
      <label className="rs-search"><Search/><input type="search" aria-label="Find a study" placeholder="Find a study" value={filter} onChange={e=>setFilter(e.target.value)}/></label>
      <div className="ui-toggle" role="group" aria-label="Study filter">{['All','Open','Ended','Replies'].map(k=>
        <button key={k} aria-pressed={group===k} onClick={()=>choose(k)}>{k}</button>)}
      </div>
    </div>}
    {!own&&!examples&&<p>No studies match. <button className="link" onClick={()=>{choose('All');setFilter('')}}>Reset filters</button></p>}
    {own}
    {examples}
  </div>
}

function StudyRow({study:s,project,compare}:{study:Study,project?:string,compare:boolean}){
  const open=s.status==='open'&&s.responses<s.capacity
  const invite=open&&(batches.has(s.id)||!s.responses)
  const response=s.replies?'/responses':invite?'/invite':'/results'
  const label=s.replies?'Review '+s.replies+(s.replies===1?' reply':' replies'):invite?(s.invited?'View invitations':'Invite people'):'See results'
  return <div className="rs-study">
    <div className="rs-description">
      <a href={'#study/'+s.id} className="rs-name">
        {project?'Round '+s.round.ordinal+(s.example&&project==='Payment preview · Original'&&s.title.startsWith('Payment preview · ')?
          s.title.slice('Payment preview'.length):s.title===project?'':' · '+s.title):s.title}
      </a>
      <p><a href={'#study/'+s.id+'/invite'}>{status(s)} · {s.invited} invited</a>
        {open&&<> · Closes {when(s.closes)}</>}</p>
      {compare&&<a className="link" href={'#rounds/'+s.id}>Compare rounds <ArrowRight size={16}/></a>}
    </div>
    <a className="rs-count" href={'#study/'+s.id+'/responses'}><b>{s.responses} of {s.capacity}</b> responses
      <span className="rs-track"><span style={{width:(s.responses/s.capacity*100)+'%'}}/></span>
    </a>
    <a className="rs-next ui-btn ui-soft" href={'#study/'+s.id+response}>{label} <ArrowRight/></a>
  </div>
}

const tabs = {results:'Results',invite:'Invitations',responses:'Responses',setup:'Study details'}
function DetailPage({id,tab,threadId,env}:{id:string,tab?:string,threadId?:string,env:Env}) {
  const beginExport=useViewTask(tab)
  const [data,setData] = useState<Detail>()
  const [error,setError] = useState('')
  const [pending,setPending] = useState('')
  const [confirm,setConfirm] = useState(false)
  const batch=useSyncExternalStore(subscribe,()=>batches.get(id))
  const seq=useRef(0)
  const [recorded,setRecorded] = useState(false)
  const dialogs=useFindingDialogs(data?.study,data?.threads??[],f=>{
    seq.current++
    setRecorded(true)
    setData(prev=>prev && {...prev,findings:prev.findings.some(x=>x.id===f.id)?prev.findings.map(x=>x.id===f.id?f:x):[...prev.findings,f]})
  })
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
  const {study:s,threads,findings} = data
  const round=s.round
  const replies=threads.filter(t=>t.messages.at(-1)?.from==='participant'&&!t.messages.at(-1)?.declined).length
  const active=tab && Object.hasOwn(tabs,tab)?tab:batch||(!s.invited && s.status==='open')?'invite':'results'
  const open=s.status==='open'
  const navigation=<nav aria-label="Study" className="rs-nav"><div className="ui-tabs">{Object.entries(tabs).map(([k,label])=>
      <a key={k} aria-current={active===k?'page':undefined} href={'#study/'+id+'/'+k}>{label}{k==='responses'&&replies>0&&<span className="rs-waiting" aria-label="Participant replied">{replies}</span>}{k==='invite' && batch && active!==k && <span> ({batch.links.length})</span>}</a>)}</div>
      {active==='results'&&<div className="row rs-tools-results">{s.memoTest&&<MemoShortcut/>}
        <Button tone="ghost" onClick={()=>go('compare/'+id)}><ChartColumn/> Compare studies</Button>
      </div>}
    </nav>
  function replaceStudy(study:Study) {seq.current++;setData(prev=>prev && {...prev,study})}
  return <>
    <div className="row rs-back"><a href="#studio"><ChevronLeft size={16}/> Studies</a></div>
    <Intro title={s.title} actions={<>
      <Button tone="ghost" disabled={!!pending} onClick={()=>load()} busy={pending==='load'}><RefreshCw/> Refresh</Button>
      {active==='responses'?
        (round.previousId||round.nextId)&&<a className="ui-btn ui-soft" href={'#rounds/'+(round.previousId?id:round.nextId)}>Compare rounds <ArrowRight/></a>:<>
      <Button tone="ghost" onClick={()=>go('new/'+id)}><Copy/> Duplicate</Button>
      {active==='results'&&<span className="rs-download">
      <Button tone="soft" title="Private report including raw answers and findings" busy={pending==='report'} disabled={!!pending} onClick={()=>run('report',async()=>{
        const current=beginExport()
        const report=await api('report',{id}).catch(error=>{if(current())throw error})
        if(current())saveJSON('private-study-'+id+'.json',report)
      })}><Download/> Export report</Button>
      <small>Private · raw answers</small></span>}
      {active==='results'&&<SummaryExport study={s} threads={threads} mode={env.mode}/>}
      </>}
    </>}>{s.example?'Example study · ':''}{round.nextId||round.previousId?'Round '+round.ordinal+' · ':''}{status(s)} · {s.responses} of {s.capacity} {s.capacity===1?'response':'responses'} {active!=='responses'&&<span className="rs-reward">{money(s.reward)} each</span>}</Intro>
    {active!=='responses'&&navigation}
    {alert}
    {active==='results' && <>
      {round.previousId&&<a className="rs-round" href={'#rounds/'+id}>
        <span><b>What changed in round {round.ordinal}</b><span>{round.changeNote}</span></span>
        <span className="rs-round-go">Compare these rounds<ArrowRight/></span>
      </a>}
      {round.nextId&&<a className="rs-round" href={'#rounds/'+round.nextId}>
        <span><b>This study ran again after a change</b><span>See whether the findings below still hold in the next round.</span></span>
        <span className="rs-round-go">Compare the rounds<ArrowRight/></span>
      </a>}
      <Findings study={s} findings={findings} dialogs={dialogs} removed={fid=>{seq.current++;setData(prev=>prev && {...prev,findings:prev.findings.filter(f=>f.id!==fid)})}}/>
      <Results study={s} threads={threads} record={findings.length<20?(threadId,text)=>dialogs.record({threadId,text}):undefined}/>
      <MemoEvidence groups={[s]}/>
    </>}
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
    {active==='responses' && recorded && <Notice kind="success">Finding saved. <a href={'#study/'+id+'/results'}>See it with the results</a></Notice>}
    {active==='responses' && <Responses navigation={navigation} study={s} threads={threads} threadId={threadId} findings={findings} edit={dialogs.edit} quote={q=>dialogs.record(q)} update={t=>{
      seq.current++
      setData(prev=>prev && {...prev,threads:prev.threads.map(old=>old.id===t.id?t:old)})
    }}/>}
    {active==='setup' && <div className="rs-split rs-details">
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
        <p className="muted">Run the study again after a change to compare the two rounds, or duplicate it to start a separate study. Export report downloads raw answers and findings. Keep it private. Participants can identify themselves in free text.</p>
        <div className="row">
          <a className="ui-btn ui-soft" href={'#new/'+id+'/round'}><RotateCw/>Run again after a change</a>
          {open && <Button tone="danger" onClick={()=>setConfirm(true)}>Close enrollment</Button>}
        </div>
      </div>
    </div>}
    {dialogs.dialog}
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
  return <div className="rs-split rs-issue">
    <section className="stack rs-block">
      <h2>{!open?'Enrollment ended':batch?'Invitation totals':'Invite participants'}</h2>
      {open && !batch && (left>0?<form className="stack" onSubmit={e=>{e.preventDefault();generate(Number(n))}}>
        <label className="between rs-quantity">How many links?
          <input type="number" min={1} max={left} value={n} required onChange={e=>setN(e.target.value)}/></label>
        <p>{left===1?'This link reserves the last slot.':'Each link reserves one of the '+left+' remaining slots.'} Save or print before reloading. Lost links can’t be replaced.</p>
        <Button type="submit" disabled={!!busy} busy={busy==='invite'}><QrCode/> Create {n==='1'?'invitation':'invitations'}</Button>
        <p className="rs-network">{import.meta.env.MODE==='review'?'In this preview, open the invitation in another tab of this browser. Other devices have separate data.':local?'These local links work on this computer. An Android phone needs USB port forwarding.':'Participants need access to both the study and treasury sites.'}</p>
      </form>:<p>All invitations have been created. Check your saved or printed links. Lost links can’t be reissued.</p>)}
      {!open && <p>Unused links have expired. Earned tickets keep their original deadline.</p>}
      {(s.invited>0||batch)&&<dl>{Object.entries({'Invitation slots':s.capacity,'Links created':s.invited,'Used':s.responses,'Unused links':s.invited-s.responses}).map(([key,v])=><div className="between" key={key}><dt>{key}</dt><dd>{v}</dd></div>)}</dl>}
      {s.responses>0&&<a className="link" href={'#study/'+s.id+'/responses'}>Read the answers <ArrowRight size={16}/></a>}
    </section>
    {batch ? <div className="stack rs-batch">
      <div className="stack rs-controls">
        <h2>{batch.length===1?'1 invitation ready':batch.length+' shuffled invitations'}</h2>
        <p role="status">Save or print {batch.length===1?'the private link':'these private links'} before reloading. Previously used links remain visible.</p>
        <div className="row">
          <Button onClick={()=>window.print()}><Printer/> Print QR codes</Button>
          <Button tone="soft" onClick={()=>saveJSON('private-invitations.json',{study:s.title,links:batch})}><Download/> Save links</Button>
          <Button tone="ghost" onClick={()=>setConfirm(true)}><Trash2/> Clear links</Button>
        </div>
      </div>
      <div className="rs-print">{batch.map((link,i)=><Slip key={link} index={i+1} total={batch.length} link={link} s={s} local={local} sandbox={env.mode==='sandbox'}/>)}</div>
      {confirm && <Modal title="Clear these links?" onClose={()=>setConfirm(false)}>
        <div className="stack"><p>Saved copies will still work until used or enrollment ends. You won’t be able to display these links again.</p>
        <Button tone="danger" onClick={()=>{clear();setConfirm(false);setN('1')}}>Clear from this page</Button></div>
      </Modal>}
    </div>:<section className="stack rs-stub">
      <h2>One link per person</h2>
      <p>Print and cut the shuffled invitations. Let each person draw one without recording who took which code.</p>
      <p>Anyone with a link can use it. Keep spare copies private and avoid posting codes in a group chat.</p>
      <details><summary>Can someone answer twice?</summary><p>Each link works once. Someone with two links can submit two responses.</p></details>
    </section>}
  </div>
}

function Slip({link,s,sandbox,local,index,total}:{link:string,s:Study,sandbox:boolean,local:boolean,index:number,total:number}){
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
        {total>1&&<span className="rs-controls">Link {index} of {total}</span>}
        <p>Single use · {money(s.reward)}{sandbox?' simulated':' testnet'}</p>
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
