import {useEffect, useRef, useState} from 'react'
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Eye, Plus, Wallet, Presentation, File, Info, Trash2, X, ChevronDown, ChevronLeft, ChevronRight, Coins, CircleCheck, CircleDot, Ellipsis, LetterText, PenLine, SlidersHorizontal, Star} from 'lucide-react'
import type {Env, Finding, Question, Study, Setup} from '../shared/types'
import {api, Button, Edit, Menu, Modal, money, Notice} from './ui'
import {StudyPreview} from './Participant'
import {createPublisher, readDraft, type Outcome} from '../shared/publication.mjs'
import './builder.css'

type Brief = Pick<Setup,'title'|'intro'|'task'|'questions'>
type Draft = Brief & {
  capacity:string; reward:string; memoTest:boolean; closes:string; starts:'now'|'close'|'later'
  opens:string; expires:string
  // Present when this draft is the next round of an earlier study.
  round?:{previousId:string; changeNote:string; ordinal:number}
}
type Props = {env:Env;parts:string[]}
const kinds = {choice:'Single choice',rating:'Rating',text:'Written answer'} as const
const icons = {choice:CircleDot,rating:Star,text:LetterText}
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
function initial(env:Env,source?:Study,findings?:Finding[]):Draft {
  const now=Date.now()
  // A next round keeps the title and question IDs, so the two rounds line up when compared.
  const brief:Brief=source ? {
    title:findings?source.title:source.title.slice(0,83).replace(/[\uD800-\uDBFF]$/,'').trimEnd()+' (copy)',intro:source.intro,task:source.task,questions:source.questions
  } : template(2)
  const changes=findings?.filter(f=>f.status==='addressed'&&f.changeNote).map(f=>f.changeNote!.trim())
  return {...brief,capacity:String(source?.capacity??10),reward:source?(source.reward/1e8).toFixed(8).replace(/\.?0+$/,''):'0.01',
    memoTest:false,closes:localTime(now+7*day),starts:env.mode==='sandbox'?'now':'close',
    opens:localTime(now+8*day),expires:localTime(now+14*day),
    ...(source&&changes?{round:{previousId:source.id,ordinal:source.round.ordinal+1,changeNote:[...new Set(changes)].join(' ').slice(0,500)}}:{})}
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
    claimExpires:Date.parse(d.expires),
    ...(d.round?{round:{previousId:d.round.previousId,changeNote:d.round.changeNote.trim()}}:{})
  }
}
function issue(s:Setup):[number,string,string]|undefined {
  if(!s.title) return [0,'title','Give the study a title.']
  if(s.round&&!s.round.changeNote) return [0,'change','Describe what changed since the last round.']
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
export default function Builder({env,parts}:Props){
  const id=parts[1]
  const round=!!id&&parts[2]==='round'
  return <Load key={env.mode+':'+id+(round?':round':'')} env={env} id={id} round={round}/>
}
function Load({env,id,round}:{env:Env;id?:string;round:boolean}){
  const storage='unpaired:builder:'+env.mode+':'+(round?'round:'+id:id||'new')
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
    const source=round?api<{study:Study,findings:Finding[]}>('results',{id}).then(r=>initial(env,r.study,r.findings)):
      api<Study[]>('studies').then(list=>{
        const study=list.find(s=>s.id===id)
        return study&&initial(env,study)
      })
    source.then(draft=>{if(!ignore) draft?setStart(draft):setFailed(true)}).catch(()=>{if(!ignore)setFailed(true)})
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
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [at,setAt]=useState(0)
  const [all,setAll]=useState(false)
  const [outline,showOutline]=useState(false)
  const [trying,setTrying]=useState(false)
  const [undo,setUndo]=useState<{questions:Question[];at:number}>()
  const top=useRef<HTMLDivElement>(null)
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
    setUndo(undefined)
    try {
      localStorage.setItem(storage,JSON.stringify(next))
      setStatus('Draft saved in this browser, even after sign-out.')
    } catch {setStatus('Storage unavailable. Keep this tab open.')}
  }
  // Brings a field into view: in the focused mode its question becomes the current step.
  function focus(id:string){
    const index=d.questions.findIndex(q=>id===q.id||id.startsWith(q.id+'-'))
    if(index>=0) setAt(index)
    requestAnimationFrame(()=>requestAnimationFrame(()=>document.getElementById('ub-'+id)?.focus()))
  }
  function go(n:number){
    if(!all) setStep(n)
    if(n===1 && step===0) setAt(0)
    setError('')
    showOutline(false)
    if(top.current && top.current.getBoundingClientRect().top<0) top.current.scrollIntoView()
    if(!all) focus('step-'+n)
  }
  function open(i:number){
    setAll(false);setStep(1);setAt(i);setError('');showOutline(false)
    if(top.current && top.current.getBoundingClientRect().top<0) top.current.scrollIntoView()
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
  function remove(i:number){
    const before=d.questions
    move(i,-1)
    setUndo({questions:before,at:i})
  }
  function add(){
    const q=question()
    edit({questions:[...d.questions,q]})
    setAll(false);setStep(1);setAt(d.questions.length);showOutline(false)
    focus(q.id)
  }
  // Trying the study needs a brief and questions. Dates and reward can still be unfinished.
  function tryIt(){
    const problem=issue(setup(d))
    if(problem && problem[0]<2){
      if(!all){setStep(problem[0])}
      setError(problem[2])
      focus(problem[1])
      return
    }
    setTrying(true)
    window.scrollTo(0,0)
  }
  if(trying){
    const s=setup(d), soon=Date.now()+7*day
    const safe={...s,closes:Number.isFinite(s.closes)?s.closes:soon,claimOpens:Number.isFinite(s.claimOpens)?s.claimOpens:soon,claimExpires:Number.isFinite(s.claimExpires)?s.claimExpires:soon+7*day}
    return <StudyPreview setup={safe} env={env} close={()=>setTrying(false)}/>
  }
  const count=d.questions.length
  const name=step===0?'Brief':step===2?'Reward and dates':'Question '+(at+1)
  const dates=(field:'closes'|'opens'|'expires',label:string)=><label className="ub-date">{label}
    <input id={'ub-'+field} type="datetime-local" value={d[field]} onChange={e=>edit({[field]:e.target.value})}/>
  </label>
  const next=d.round
  const brief=<div className="ub-step ui-enter" key="brief">
    {next&&<div className="ub-change">
      <h2 className="ub-ask">What changed since round {next.ordinal-1}?</h2>
      <Edit id="ub-change" className="ub-large" label="Describe the change in a sentence or two" limit={500} value={next.changeNote} set={changeNote=>edit({round:{...next,changeNote}})}/>
      <p className="ub-help">Only your team sees this note. It sits between the two rounds when you compare them. Round {next.ordinal} needs new invitations, and nothing links the people who answered round {next.ordinal-1} to it.</p>
    </div>}
    {!next&&<div className="ub-templates"><span>Start from</span>{templates.map((label,i)=><button type="button" key={label} onClick={()=>useTemplate(i)}>{i===0?<Wallet/>:i===1?<Presentation/>:<File/>}{label}</button>)}</div>}
    {next?<h3 className="ub-sub">What should people try?</h3>:<h2 className="ub-ask">What should people try?</h2>}
    <Edit id="ub-task" className="ub-large" label="Participant task" limit={1000} value={d.task} set={task=>edit({task})}/>
    <p className="ub-help">Participants read this before the first question. Describe one thing to do and when to stop.</p>
    <h3 className="ub-sub">Why are you asking?</h3>
    <Edit id="ub-intro" className="ub-medium" label="Introduction" limit={700} value={d.intro} set={intro=>edit({intro})}/>
  </div>
  function card(q:Question,i:number){
    const Icon=icons[q.type]
    const options=q.options??[]
    return <section key={q.id} className="ub-step ub-question ui-enter" aria-label={'Question '+(i+1)}>
      <div className="row ub-tools">
        <Menu label={<><Icon/>{kinds[q.type]}</>}>
          {(Object.keys(kinds) as Question['type'][]).map(k=>{
            const Shape=icons[k]
            return <button type="button" key={k} onClick={()=>modify(i,{type:k,options:k==='choice'?q.options||['','']:q.options})}><Shape/>{kinds[k]}{q.type===k&&<Check/>}</button>
          })}
        </Menu>
        <span className="muted">{all?'Question '+(i+1)+', ':''}{q.required?'Required':'Optional'}</span>
        <Menu icon end title={'Question '+(i+1)+' settings'} label={<SlidersHorizontal/>}>
          <button type="button" onClick={()=>modify(i,{required:!q.required})}><CircleCheck/>{q.required?'Make optional':'Make required'}</button>
          <button type="button" disabled={!i} onClick={()=>{move(i,i-1);setAt(i-1)}}><ArrowUp/>Move up</button>
          <button type="button" disabled={i===count-1} onClick={()=>{move(i,i+1);setAt(i+1)}}><ArrowDown/>Move down</button>
          <button type="button" disabled={count===1} onClick={()=>remove(i)}><Trash2/>Delete question</button>
        </Menu>
      </div>
      <div className="ub-editable"><Edit id={'ub-'+q.id} className="ub-prompt" label={`Question ${i+1} prompt`} value={q.prompt} set={prompt=>modify(i,{prompt})}/><PenLine aria-hidden/></div>
      {q.type==='choice'?<div className="ub-choices">{options.map((v,j,a)=>
        <div key={j} className="ub-option"><i/><Edit id={'ub-'+q.id+'-'+j} limit={150} label={`Question ${i+1}, choice ${j+1}`} value={v} set={value=>modify(i,{options:a.map((old,k)=>j===k?value:old)})}/>
          {a.length>2&&<button type="button" className="ub-x" aria-label={'Remove choice '+(j+1)} onClick={()=>modify(i,{options:a.filter((_,k)=>k!==j)})}><X/></button>}
        </div>)}
        {options.length<10&&<button type="button" className="link ub-more" onClick={()=>{modify(i,{options:[...options,'']});focus(q.id+'-'+options.length)}}><Plus/>Add choice</button>}
      </div>:q.type==='rating'?<div className="ub-scale" aria-label="Participants choose 1 to 5">{[1,2,3,4,5].map(n=><span key={n}>{n}</span>)}</div>:
        <div className="ub-answer">Participants answer in their own words</div>}
    </section>
  }
  const reward=<div className="ub-step ui-enter" key="reward">
    <h2 className="ub-ask">What will participants receive?</h2>
    <div className="ub-ledger">
      <label className="ub-amount"><input id="ub-reward" type="text" inputMode="decimal" aria-label="TAZ per person" maxLength={12} value={d.reward} onChange={e=>edit({reward:e.target.value.replace(',','.')})}/>TAZ</label>
      <label className="ub-people">per person, for up to <input id="ub-capacity" type="text" inputMode="numeric" aria-label="Participants (1–200)" maxLength={3} value={d.capacity} onChange={e=>edit({capacity:e.target.value})}/> people</label>
      <p className="ub-total">{budget?<>Up to <b>{money(budget)}</b> in rewards{env.mode==='sandbox'?', simulated':''}</>:'Enter a reward and a number of people to see the budget'}</p>
    </div>
    <p className="ub-help">Everyone who submits earns the same amount, even if they get stuck or skip the conversation.{env.mode!=='sandbox'&&' Keep extra testnet funds for transaction fees. Publishing does not reserve funds.'}</p>
    <h3 className="ub-sub">When can people answer and claim?</h3>
    <div className="ub-schedule">
      {dates('closes','Submissions close')}
      <div className="ub-date"><span id="ub-opens-label">Claims open</span>
        <div className="ui-toggle" role="group" aria-labelledby="ub-opens-label">{([['close','When submissions close'],['later','Later'],['now','Immediately']] as const).map(([v,label])=>
          <button type="button" key={v} aria-pressed={d.starts===v} onClick={()=>edit({starts:v})}>{label}</button>)}</div>
      </div>
      {d.starts==='later'&&dates('opens','First claim')}
      {dates('expires','Tickets expire')}
    </div>
    <p className="ub-help">{d.starts==='now'?'Immediate claims can make submissions easier to match to payouts by time.':'Opening claims together helps reduce timing clues.'} Times use {Intl.DateTimeFormat().resolvedOptions().timeZone}.</p>
    <label className="ub-memo"><input role="switch" type="checkbox" checked={d.memoTest} onChange={e=>edit({memoTest:e.target.checked})}/><span>Offer an optional wallet memo test<small>After payment, participants can report a phrase they find in the payment memo.</small></span></label>
    <p className="ub-help">You can’t change the questions or reward after publishing.</p>
  </div>
  const reviewing=all||step===2
  return <div className="ub" ref={top}>
    <h1 className="screen-reader">{d.round?'Round '+d.round.ordinal+' of '+d.title:copied?'Duplicate study':'New study'}</h1>
    <a className="ub-back" href="#studio"><ChevronLeft size={16}/>Studies</a>
    <div className="ub-mast">
      <div className="ub-name">
        <Edit id="ub-title" label="Study title" limit={90} value={d.title} set={title=>edit({title})}/>
        <small role="status">{status?(status.startsWith('Draft')?(restored?'Local draft restored on this device':'Draft saved on this device'):status):d.round?'Round '+d.round.ordinal+' with new dates, new invitations and no responses yet':copied?'A fresh copy with new dates, no invitations or responses, and the memo test off':'Drafts stay on this device until you publish'}</small>
      </div>
      <div className="row ub-actions">
        <Button tone="soft" onClick={tryIt}><Eye/>Try study</Button>
        <Menu icon end title="Draft options" label={<Ellipsis/>}>
          <button type="button" onClick={()=>setHelp(true)}><Info/>Draft privacy</button>
          <button type="button" disabled={busy} onClick={()=>setDiscard(true)}><Trash2/>Discard draft</button>
        </Menu>
      </div>
    </div>
    <form className="ub-work" noValidate onSubmit={e=>{e.preventDefault();void submit()}} onKeyDown={e=>{
      if(step===2 && e.key==='Enter' && e.target instanceof HTMLInputElement && e.target.type==='text') e.preventDefault()
    }}>
      <fieldset disabled={busy} className="ub-editor">
        <button type="button" className="ub-mobile ui-btn ui-soft" aria-expanded={outline} onClick={()=>showOutline(!outline)}>{all?'All steps':name}<ChevronDown/></button>
        <nav aria-label="Study setup" className={'ub-outline'+(outline?' ub-shown':'')}>
          <div className="ub-sequence">
            <button type="button" id="ub-step-0" aria-current={!all&&step===0?'step':undefined} onClick={()=>{setAll(false);go(0)}}><span className="ub-bead"><PenLine/></span><span>{d.round?'Change and brief':'Brief'}</span></button>
            {d.questions.map((q,i)=><button type="button" key={q.id} id={i===0?'ub-step-1':undefined} aria-current={!all&&step===1&&at===i?'step':undefined} onClick={()=>open(i)}>
              <span className="ub-bead">{i+1}</span><span>{q.prompt||'New question'}</span></button>)}
          </div>
          {count<15&&<button type="button" className="link ub-add" onClick={add}><Plus/>Add question</button>}
          <button type="button" id="ub-step-2" className="ub-reward" aria-current={!all&&step===2?'step':undefined} onClick={()=>{setAll(false);go(2)}}>
            <Coins/>{zats(d.reward)?money(zats(d.reward)):'Reward'}<ChevronRight/></button>
          <button type="button" className="link ub-mode" onClick={()=>{setAll(!all);setStep(all?step:2);showOutline(false);setError('')}}>{all?<CircleDot/>:<LetterText/>}{all?'Focus on one step':'Edit all together'}</button>
        </nav>
        <div className="ub-stage">
          {undo&&<button type="button" className="link" onClick={()=>{edit({questions:undo.questions});setUndo(undefined);open(undo.at)}}>Question deleted. Undo</button>}
          {all?<>{brief}{d.questions.map(card)}{reward}</>:step===0?brief:step===1?card(d.questions[Math.min(at,count-1)],Math.min(at,count-1)):reward}
          {error&&<div className="ub-error"><Notice kind="error">{error}</Notice></div>}
          <div className="row ub-movement">
            {!all&&step>0&&<Button tone="soft" className="ui-round" aria-label="Previous step" onClick={()=>step===1&&at>0?setAt(at-1):step===2?open(count-1):go(0)}><ArrowLeft/></Button>}
            {reviewing?<Button busy={busy} type="submit"><Check/>Publish study</Button>:
              step===0?<Button onClick={()=>void submit()}>First question<ArrowRight/></Button>:
              at<count-1?<Button onClick={()=>setAt(at+1)}>Next question<ArrowRight/></Button>:
              <Button onClick={()=>void submit()}>Reward and dates<ArrowRight/></Button>}
            {reviewing&&!all&&<Button tone="ghost" onClick={tryIt}>Try it first</Button>}
          </div>
        </div>
      </fieldset>
    </form>
    {replace!==undefined && <Modal title="Replace the brief and questions?" onClose={()=>setReplace(undefined)}>
      <div className="stack"><p>Your dates and reward settings will stay the same.</p>
        <div className="row"><Button tone="danger" onClick={()=>{edit(template(replace));setReplace(undefined);setAt(0);focus('title')}}>Replace</Button>
        <Button tone="soft" onClick={()=>setReplace(undefined)}>Keep editing</Button></div></div>
    </Modal>}
    {help&&<Modal title="Draft privacy" onClose={()=>setHelp(false)}>
      <div className="stack"><p>Drafts stay in this browser after sign-out. On a shared device, publish or discard your draft before leaving.</p>
      <p>Keep names, wallet addresses and recovery words out of the study.</p></div>
    </Modal>}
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
