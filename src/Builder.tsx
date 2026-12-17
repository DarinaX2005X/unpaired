import {useEffect, useRef, useState} from 'react'
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Eye, Plus, Wallet, Presentation, File, Info, Trash2, X} from 'lucide-react'
import type {Env, Question, Study, Setup} from '../shared/types'
import {api, Button, Intro, Modal, money, Notice, when} from './ui'
import {createPublisher, readDraft, type Outcome} from '../shared/publication.mjs'
import './builder.css'

type Brief = Pick<Setup,'title'|'intro'|'task'|'questions'>
type Draft = Brief & {
  capacity:string; reward:string; memoTest:boolean; closes:string; starts:'now'|'close'|'later'
  opens:string; expires:string
}
type Props = {env:Env;parts:string[]}
const steps = ['Brief','Questions','Rewards']
const templates = ['Wallet test','Workshop','Blank']
const day = 86400000
// Reaches localStorage lazily, so blocked storage fails inside the caller's try.
const local = {
  getItem:(key:string)=>localStorage.getItem(key),
  setItem:(key:string,value:string)=>localStorage.setItem(key,value),
  removeItem:(key:string)=>localStorage.removeItem(key)
}

function question(type:Question['type']='text',prompt='',options?:string[],required=type!=='text'):Question {
  return {id:crypto.randomUUID(),type,prompt,required,options}
}
function template(index:number):Brief {
  if(index===0) return {
    title:'Finding your shielded address',
    intro:'We’re testing how easy it is to receive a payment in a wallet. We’d like to hear where you got stuck, even if you couldn’t finish.',
    task:'Open your test wallet and look for a shielded address you could share to receive a payment. Stop when you find it or after two minutes. Keep the address private and don’t send funds.',
    questions:[
      question('choice','Did you find a shielded address?',['Yes','No','I wasn’t sure']),
      question('rating','How easy was it to find? Rate from 1 (very hard) to 5 (very easy).'),
      question('text','What did you try first? Leave out addresses, names and recovery words.',undefined,false)
    ]
  }
  if(index===1) return {
    title:'A look back at the workshop',
    intro:'Your feedback will help us choose what to cover next. Please leave out names and contact details.',
    task:'Think of one exercise you tried during the workshop. Tell us how it went, even if you stopped partway through.',
    questions:[
      question('rating','How confident would you feel trying it again on your own? Rate from 1 (unsure) to 5 (very confident).'),
      question('choice','How did the pace feel?',['Too slow','About right','Too fast']),
      question('text','What would you change for the next group?',undefined,false)
    ]
  }
  return {title:'',intro:'',task:'',questions:[question()]}
}
function localTime(ms:number) {
  return new Date(ms-new Date(ms).getTimezoneOffset()*60000).toISOString().slice(0,16)
}
function initial(env:Env,source?:Study):Draft {
  const now=Date.now()
  const brief:Brief=source ? {
    title:source.title.slice(0,83).replace(/[\uD800-\uDBFF]$/,'').trimEnd()+' (copy)',intro:source.intro,task:source.task,questions:source.questions
  } : template(2)
  return {...brief,capacity:String(source?.capacity??10),reward:source?(source.reward/1e8).toFixed(8).replace(/\.?0+$/,''):'0.01',
    memoTest:false,closes:localTime(now+7*day),starts:env.mode==='sandbox'?'now':'close',
    opens:localTime(now+8*day),expires:localTime(now+14*day)}
}
function zats(amount:string) {
  if(!/^(?:\d+\.?\d{0,8}|\.\d{1,8})$/.test(amount)) return 0
  const z=Math.round(Number(amount)*1e8)
  return z>=10000 && z<=1e8 ? z : 0
}
function slots(n:string) {
  return /^\d+$/.test(n) && Number(n)<=200 ? Number(n) : 0
}
function setup(d:Draft):Setup {
  const closes=Date.parse(d.closes)
  return {
    title:d.title.trim(),intro:d.intro.trim(),task:d.task.trim(),
    questions:d.questions.map(({id,type,prompt,required,options})=>({
      id,type,prompt:prompt.trim(),required,...(type==='choice'?{options:options?.map(v=>v.trim())}:{})
    })),
    reward:zats(d.reward),capacity:slots(d.capacity),memoTest:d.memoTest,closes,
    claimOpens:d.starts==='now'?0:d.starts==='close'?closes:Date.parse(d.opens),
    claimExpires:Date.parse(d.expires)
  }
}
function issue(s:Setup):[number,string,string]|undefined {
  if(!s.title) return [0,'title','Give the study a title.']
  if(!s.intro) return [0,'intro','Tell participants why you’re asking.']
  if(!s.task) return [0,'task','Describe the task.']
  for(const [i,q] of s.questions.entries()){
    if(!q.prompt) return [1,q.id,`Write a prompt for question ${i+1}.`]
    if(q.options){
      const bad=q.options.findIndex((v,j,a)=>!v||a.indexOf(v)!==j)
      if(bad>=0) return [1,q.id+'-'+bad,`Give each choice in question ${i+1} a different label.`]
    }
  }
  if(!s.capacity) return [2,'capacity','Choose between 1 and 200 participants.']
  if(!s.reward) return [2,'reward','Enter 0.0001 to 1 TAZ with up to eight decimal places.']
  if(!(s.closes>Date.now())) return [2,'closes','Choose a future closing date.']
  if(s.claimOpens!==0 && !(s.claimOpens>=s.closes)) return [2,'opens','Claims must open at or after closing.']
  if(!(s.claimExpires>Math.max(s.closes,s.claimOpens))) return [2,'expires','Tickets must expire after closing and after claims open.']
}
const plate = <svg className="ub-plate" viewBox="-100 -100 200 200" aria-hidden>
  <g stroke="currentColor" fill="none">
    {Array.from({length:64},(_,i)=><ellipse key={i} rx="26" ry="69" cy="26" transform={`rotate(${i*360/64})`} strokeWidth=".65"/>)}
    {[39,42,72,89].map(r=><circle key={r} r={r} strokeWidth="1"/>)}
  </g>
  <circle r="36" fill="var(--ink)"/>
  <path stroke="var(--yellow)" fill="none" strokeWidth="6" d="M0-23V-14M-14-14H12L-12 14H14M0 14V23"/>
</svg>
function Summary({draft:d,env,step}:{draft:Draft;env:Env;step:number}){
  const s=setup(d)
  return <div className="ub-preview">
    <div className="ub-slip">
      <strong>{env.mode==='sandbox'?'Simulated reward':'Testnet reward'}</strong>
      <b>{s.reward?money(s.reward):'—'}</b>
      {plate}
    </div>
    <div className="ub-sheet">
      <h2>{s.title||'Untitled study'}</h2>
      {step===0 && <>
        {s.intro&&<p>{s.intro}</p>}
        {s.task&&<><h3>Your task</h3><p>{s.task}</p></>}
        <div className="ub-facts"><span>{s.questions.length} {s.questions.length===1?'question':'questions'}</span><span>{s.questions.filter(q=>q.required).length} required</span></div>
      </>}
      {step===2 && <>
        <dl className="ub-terms">{[['Submit by',s.closes],['Claim from',s.claimOpens],['Claim by',s.claimExpires]].map(([name,t])=><div key={name}>
          <dt>{name}</dt><dd>{Number.isFinite(t)?when(Number(t)):'Choose a date'}</dd>
        </div>)}</dl>
        <p>You earn the reward when you submit, whatever your answers.</p>
        {d.memoTest && <p>After payment you can try finding a phrase in your wallet. This is optional.</p>}
      </>}
      {step===1 && d.questions.map(q=><div className="ub-preview-q" key={q.id} id={'ub-preview-'+q.id}>
        <strong>{q.prompt||'Your question'}</strong>{!q.required&&<small> (optional)</small>}
        {q.type==='text'?<div className="ub-answer">Your answer</div>:q.type==='rating'?
          <div className="ub-scale">{[1,2,3,4,5].map(n=><span key={n}>{n}</span>)}</div>:
          q.options?.map((opt,j)=><div className="ub-option" key={j}>{opt||'Choice '+(j+1)}</div>)}
      </div>)}
    </div>
  </div>
}

export default function Builder({env,parts}:Props){
  const id=parts[1]
  return <Load key={env.mode+':'+id} env={env} id={id}/>
}
function Load({env,id}:{env:Env;id?:string}){
  const storage='unpaired:builder:'+env.mode+':'+(id||'new')
  const [saved]=useState(()=>{
    try {
      const value=readDraft(local,storage)
      if(value){setup(value);return value as Draft}
    } catch { /* Editing without storage is supported. */ }
  })
  const [start,setStart]=useState(()=>saved||(!id?initial(env):null))
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    if(start||failed) return
    let ignore=false
    api<Study[]>('studies').then(list=>{
      const source=list.find(s=>s.id===id)
      if(!ignore) source?setStart(initial(env,source)):setFailed(true)
    }).catch(()=>{if(!ignore)setFailed(true)})
    return ()=>{ignore=true}
  },[start,failed,id,env])
  if(failed) return <div className="stack"><Notice kind="error">Couldn’t open the original study. Check your access or choose another study.</Notice><div className="row"><Button onClick={()=>setFailed(false)}>Try again</Button><a href="#studio">All studies</a></div></div>
  if(!start) return <p role="status">Loading study…</p>
  return <Editor {...{env,storage,start}} copied={!!id} restored={!!saved}/>
}

function Editor({env,storage,start,copied,restored}:{env:Env;storage:string;start:Draft;copied:boolean;restored:boolean}){
  const [d,setDraft]=useState(start)
  const [step,setStep]=useState(0)
  const [status,setStatus]=useState(restored?'Draft restored. It stays in this browser after sign-out.':'')
  const [replace,setReplace]=useState<number>()
  const [help,setHelp]=useState(false)
  const [discard,setDiscard]=useState(false)
  const [preview,setPreview]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const top=useRef<HTMLDivElement>(null)
  const paper=useRef<HTMLDivElement>(null)
  const lock=useRef(false)
  const [publisher]=useState(()=>createPublisher({storage:local,scope:storage,post:body=>api<Study>('publish',body)}))
  const budget=zats(d.reward)*slots(d.capacity)
  // A publish interrupted by a reload is repeated with its own ID before anything else is sent.
  useEffect(()=>{
    if(lock.current||!publisher.pending()) return
    const route=location.hash
    lock.current=true
    setBusy(true)
    void publisher.resume(setup(d)).then(outcome=>finish(outcome,route))
  },[])
  function edit(patch:Partial<Draft>){
    const next={...d,...patch}
    setDraft(next)
    setError('')
    try {
      localStorage.setItem(storage,JSON.stringify(next))
      setStatus('Draft saved in this browser, even after sign-out.')
    } catch {setStatus('Storage unavailable. Keep this tab open.')}
  }
  function focus(id:string){
    requestAnimationFrame(()=>document.getElementById('ub-'+id)?.focus())
  }
  function go(n:number){
    setStep(n)
    setError('')
    paper.current?.scrollTo(0,0)
    if(top.current && top.current.getBoundingClientRect().top<0) top.current.scrollIntoView()
    focus('step-'+n)
  }
  function useTemplate(n:number){
    if(d.title||d.intro||d.task||d.questions.length>1||d.questions.some(q=>q.prompt||q.options)) setReplace(n)
    else edit(template(n))
  }
  async function submit(){
    if(lock.current) return
    const s=setup(d)
    const problem=issue(s)
    if(problem && problem[0]<=step){
      go(problem[0])
      setError(problem[2])
      focus(problem[1])
      return
    }
    if(step<2){go(step+1);return}
    const route=location.hash
    lock.current=true
    setBusy(true)
    finish(await publisher.publish(s),route)
  }
  function finish(outcome:Outcome|undefined,route:string){
    if(outcome?.kind==='published'){
      try {localStorage.removeItem(storage)} catch { /* The study is already published. */ }
      if(location.hash===route) location.replace('#study/'+outcome.study.id+'/invite')
      return
    }
    if(outcome) setError((outcome.kind==='earlier'?'An earlier publish of this draft went through.':
      outcome.error instanceof Error?outcome.error.message:'Couldn’t confirm publication.')+' Check your study list before trying again.')
    lock.current=false
    setBusy(false)
  }
  function modify(i:number,patch:Partial<Question>){
    edit({questions:d.questions.map((q,j)=>j===i?{...q,...patch}:q)})
  }
  function move(i:number,to:number){
    const questions=d.questions.slice()
    const [q]=questions.splice(i,1)
    if(to>=0) questions.splice(to,0,q)
    edit({questions})
    focus(questions[to<0?Math.min(i,questions.length-1):to].id)
  }
  function follow(id:string){
    const target=document.getElementById('ub-preview-'+id)
    if(target && paper.current){
      const rect=target.getBoundingClientRect(), area=paper.current.getBoundingClientRect()
      if(rect.top<area.top||rect.bottom>area.bottom) paper.current.scrollTop+=rect.top-area.top-20
    }
  }
  const summary=<Summary draft={d} env={env} step={step}/>
  const dates=(field:'closes'|'opens'|'expires',label:string)=><label className="field">{label}
    <input id={'ub-'+field} type="datetime-local" value={d[field]} onChange={e=>edit({[field]:e.target.value})}/>
  </label>
  return <div className="ub" ref={top}>
    <Intro title={copied?'Duplicate study':'New study'} actions={<div className="row ub-status">
      {status&&<><span role="status">{status.startsWith('Draft')?(restored?'Local draft':'Draft saved locally'):status}</span>
        <button type="button" className="link" disabled={busy} onClick={()=>setDiscard(true)}>Discard draft</button></>}
      <Button tone="ghost" aria-label="About drafts and privacy" onClick={()=>setHelp(true)}><Info/></Button>
      <Button tone="ink" className="ub-mobile" onClick={()=>setPreview(true)}><Eye/>Preview</Button>
    </div>}>{copied?'Fresh dates, no invitations or responses, and the memo test switched off.':null}</Intro>
    {help&&<Modal title="Draft privacy" onClose={()=>setHelp(false)}>
      <div className="stack"><p>Drafts stay in this browser after sign-out. On a shared device, publish or discard your draft before leaving.</p>
      <p>Keep names, wallet addresses and recovery words out of the study.</p></div>
    </Modal>}
    <div className="ub-grid">
      <form noValidate onSubmit={e=>{e.preventDefault();void submit()}} onKeyDown={e=>{
        if(step===2 && e.key==='Enter' && e.target instanceof HTMLInputElement && e.target.type==='text') e.preventDefault()
      }}>
        <fieldset disabled={busy} className="ub-editor">
          <nav aria-label="Study setup" className="ub-progress ui-tabs">
            {steps.map((name,i)=><button type="button" key={name} id={'ub-step-'+i} aria-current={step===i?'step':undefined} onClick={()=>go(i)}>{name}</button>)}
          </nav>
          {step===0 && <div className="ub-fields">
            <div className="ub-templates">Templates {templates.map((label,i)=><button type="button" key={label} onClick={()=>useTemplate(i)}>{i===0?<Wallet/>:i===1?<Presentation/>:<File/>}{label}</button>)}</div>
            <label className="field ub-writing">Study title<textarea rows={1} id="ub-title" maxLength={90} value={d.title} placeholder="Name your study" onChange={e=>edit({title:e.target.value})}/></label>
            <label className="field ub-writing">Introduction<textarea id="ub-intro" rows={3} maxLength={700} placeholder="What are you trying to learn?" value={d.intro} onChange={e=>edit({intro:e.target.value})}/></label>
            <label className="field ub-writing">Participant task<textarea id="ub-task" rows={3} maxLength={1000} placeholder="What should someone do before answering?" value={d.task} onChange={e=>edit({task:e.target.value})}/></label>

          </div>}
          {step===1 && <div className="ub-fields">
            {d.questions.map((q,i)=><section key={q.id} className="ub-question" aria-label={'Question '+(i+1)} onFocus={()=>follow(q.id)}>
              <div className="between">
                <div className="ub-kind">
                  <span className="ub-number">Question {i+1}</span>
                  <select aria-label={`Question ${i+1} format`} value={q.type} onChange={e=>modify(i,{type:e.target.value as Question['type'],options:e.target.value==='choice'?q.options||['','']:q.options})}>
                    <option value="text">Free text</option><option value="rating">Rating (1–5)</option><option value="choice">Single choice</option>
                  </select>
                </div>
                <label className="row ub-required"><input role="switch" type="checkbox" checked={q.required} onChange={e=>modify(i,{required:e.target.checked})}/>Required</label>
                <div className="ub-tools">
                  <Button tone="ghost" disabled={!i} aria-label={`Move question ${i+1} up`} onClick={()=>move(i,i-1)}><ArrowUp/></Button>
                  <Button tone="ghost" disabled={i===d.questions.length-1} aria-label={`Move question ${i+1} down`} onClick={()=>move(i,i+1)}><ArrowDown/></Button>
                  <Button tone="ghost" disabled={d.questions.length===1} aria-label={`Remove question ${i+1}`} onClick={()=>move(i,-1)}><Trash2/></Button>
                </div>
              </div>
              <textarea id={'ub-'+q.id} className="ub-prompt" rows={1} maxLength={300} aria-label={`Question ${i+1} prompt`} placeholder="What would you like to ask?" value={q.prompt} onChange={e=>modify(i,{prompt:e.target.value})}/>
              {q.type==='choice'&&q.options&&<>
                {q.options.map((v,j,a)=><div className="ub-choice" key={j}>
                  <input value={v} id={'ub-'+q.id+'-'+j} maxLength={150} aria-label={`Question ${i+1}, choice ${j+1}`} placeholder={'Choice '+(j+1)} onChange={e=>modify(i,{options:a.map((old,k)=>j===k?e.target.value:old)})}/>
                  <Button tone="ghost" disabled={a.length<=2} aria-label={'Remove choice '+(j+1)} onClick={()=>modify(i,{options:a.filter((_,k)=>k!==j)})}><X/></Button>
                </div>)}
                {q.options.length<10&&<div><Button className="ub-more" tone="ghost" onClick={()=>{modify(i,{options:[...q.options!,'']});focus(q.id+'-'+q.options!.length)}}><Plus/>Add choice</Button></div>}
              </>}
            </section>)}
            <div className="between">
              <Button tone="soft" disabled={d.questions.length>=15} onClick={()=>{const q=question();edit({questions:[...d.questions,q]});focus(q.id)}}><Plus/>Add question</Button>
              <span className="muted">{d.questions.length} of 15 questions</span>
            </div>
          </div>}
          {step===2&&<div className="ub-fields">
            <div className="ub-ledger">
              <label className="field">Participants (1–200)<input type="text" inputMode="numeric" id="ub-capacity" maxLength={3} value={d.capacity} onChange={e=>edit({capacity:e.target.value})}/></label>
              <span>×</span><label className="field">TAZ per person<input type="text" inputMode="decimal" id="ub-reward" maxLength={12} value={d.reward} onChange={e=>edit({reward:e.target.value.replace(',','.')})}/></label>
              <span>=</span><div className="field">Maximum rewards<b>{budget?money(budget):'—'}</b></div>
            </div>
            {env.mode!=='sandbox'&&<p>Allow extra testnet funds for transaction fees. Publishing does not reserve funds.</p>}
            <div className="ub-pair">
              <div className="between"><h3>Schedule</h3><span>{Intl.DateTimeFormat().resolvedOptions().timeZone}</span></div>
              {dates('closes','Submissions close')}
              <label className="field">Claims open<select value={d.starts} onChange={e=>edit({starts:e.target.value as Draft['starts']})}>
                <option value="close">When submissions close</option>
                <option value="later">At a later time</option>
                <option value="now">Immediately</option>
              </select></label>
              {d.starts==='later'&&dates('opens','First claim')}
              {dates('expires','Tickets expire')}
            </div>
            <p className="muted">{d.starts==='now'?'Immediate claims can make submissions easier to match to payouts by time.':'Opening claims together helps reduce timing clues.'}</p>
            <div className="field ub-memo">
              <label className="row"><input role="switch" type="checkbox" checked={d.memoTest} onChange={e=>edit({memoTest:e.target.checked})}/>Offer an optional wallet memo test</label>
              <p className="muted">Participants can report a phrase from the memo after payment.</p>
            </div>
            <p>You can’t change the questions or reward after publishing.</p>
          </div>}
          {error&&<div className="ub-error"><Notice kind="error">{error}</Notice></div>}
          <div className="between ub-foot">
            {step?<Button tone="ghost" onClick={()=>go(step-1)}><ArrowLeft/>Back</Button>:<Button tone="ghost" onClick={()=>location.hash='#studio'}>All studies</Button>}
            <Button busy={busy} type="submit">{step===2?<><Check/>Publish study</>:<>{steps[step+1]}<ArrowRight/></>}</Button>
          </div>
        </fieldset>
      </form>
      <aside className="ub-aside">
        <h3><Eye size={18}/>Participant preview</h3>
        <div className="ub-scroll" ref={paper} tabIndex={0} aria-label="Participant preview">{summary}</div>
      </aside>
    </div>
    {replace!==undefined && <Modal title="Replace the brief and questions?" onClose={()=>setReplace(undefined)}>
      <div className="stack"><p>Your dates and reward settings will stay the same.</p>
        <div className="row"><Button tone="danger" onClick={()=>{edit(template(replace));setReplace(undefined);focus('title')}}>Replace</Button>
        <Button tone="soft" onClick={()=>setReplace(undefined)}>Keep editing</Button></div></div>
    </Modal>}
    {preview&&<Modal title="Participant preview" onClose={()=>setPreview(false)}>{summary}</Modal>}
    {discard&&<Modal title="Discard this draft?" onClose={()=>setDiscard(false)}>
      <div className="stack"><p>This removes the draft from this device. Published studies won’t change.</p>
        <div className="row"><Button tone="danger" onClick={()=>{
          try {localStorage.removeItem(storage);publisher.discard();location.hash='#studio'}
          catch {setDiscard(false);setError('Can’t remove the saved draft. Check browser storage permissions.')}
        }}>Discard draft</Button><Button tone="soft" onClick={()=>setDiscard(false)}>Keep editing</Button></div>
      </div>
    </Modal>}
  </div>
}

