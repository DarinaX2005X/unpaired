import {privateDetail} from '../shared/private-text.mjs'
import {useEffect, useRef, useState} from 'react'
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Eye, Plus, Wallet, Presentation, UsersRound, Info, Trash2, X, ChevronDown, ChevronLeft, Coins, CircleDot, Ellipsis, LetterText, PenLine, SlidersHorizontal, Star} from 'lucide-react'
import type {Env, Finding, Question, Study, Setup} from '../shared/types'
import {api, Button, Edit, Menu, Modal, money, when, Notice} from './ui'
import {StudyPreview} from './Participant'
import {createPublisher, readDraft, type Outcome} from '../shared/publication.mjs'
import './builder.css'

type Brief = Pick<Setup,'title'|'intro'|'task'|'questions'>
type Draft = Brief & {
  capacity:string; reward:string; memoTest:boolean; delayTotals?:boolean; closes:string; starts:'now'|'close'|'later'
  opens:string; expires:string
  // Present when this draft is the next round of an earlier study.
  round?:{previousId:string; changeNote:string; ordinal:number; previousMemo?:boolean}
}
type Props = {env:Env;parts:string[]}
const kinds = {choice:'Single choice',rating:'Rating',text:'Written answer'} as const
const icons = {choice:CircleDot,rating:Star,text:LetterText}
const templates = ['Wallet test','Workshop']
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
  return {title:'',intro:'',task:'',questions:[question('text','',undefined,true)]}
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
    memoTest:false,closes:localTime(now+7*day),delayTotals:source?.delayTotals,starts:source?.delayTotals?'close':env.mode==='sandbox'?'now':'close',
    opens:localTime(now+8*day),expires:localTime(now+14*day),
    ...(source&&changes?{round:{previousId:source.id,previousMemo:source.memoTest,ordinal:source.round.ordinal+1,changeNote:[...new Set(changes)].join(' ').slice(0,500)}}:{})}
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
    ...(d.delayTotals && d.starts!=='now'?{delayTotals:true}:{}),
    ...(d.round?{round:{previousId:d.round.previousId,changeNote:d.round.changeNote.trim()}}:{})
  }
}
function issue(s:Setup):[number,string,string]|undefined {
  if(s.round&&!s.round.changeNote) return [0,'change','Describe what changed since the last round.']
  if(!s.task) return [0,'task','Describe the task.']
  for(const [i,q] of s.questions.entries()){
    if(!q.prompt) return [0,q.id,`Write a prompt for question ${i+1}.`]
    if(q.options){
      const bad=q.options.findIndex((v,j,a)=>!v||a.indexOf(v)!==j)
      if(bad>=0) return [0,q.id+'-'+bad,`Give each choice in question ${i+1} a different label.`]
    }
  }
  if(!s.title) return [1,'title','Give the study a title.']
  if(privateDetail(s.title)) return [1,'title','Remove private details from the title. Participants and Treasury can see it.']
  if(!s.intro) return [1,'intro','Tell participants why you’re asking.']
  if(!(s.closes>Date.now())) return [1,'closes','Choose a future closing date.']
  if(!s.capacity) return [1,'capacity','Choose between 1 and 200 participants.']
  if(!s.reward) return [2,'reward','Enter 0.0001 to 1 TAZ with up to eight decimal places.']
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
  const [status,setStatus]=useState(restored?'Draft restored on this device':'')
  const [replace,setReplace]=useState<number>()
  const [help,setHelp]=useState(false)
  const [discard,setDiscard]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [at,setAt]=useState(0)
  const [all,setAll]=useState(false)
  const [advanced,setAdvanced]=useState(start.memoTest||!!start.delayTotals||start.starts==='later')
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
      setStatus('Draft saved on this device')
    } catch {setStatus('Storage unavailable. Keep this tab open.')}
  }
  function focus(id:string){
    requestAnimationFrame(()=>requestAnimationFrame(()=>document.getElementById('ub-'+id)?.focus({preventScroll:id==='heading'})))
  }
  function go(n:number,index=0){
    setAll(false)
    setStep(n)
    setAt(index)
    setError('')
    showOutline(false)
    if(top.current && top.current.getBoundingClientRect().top<0) top.current.scrollIntoView()
    focus('heading')
  }
  function useTemplate(n:number){
    if(d.title||d.intro||d.task||d.questions.length>1||d.questions.some(q=>q.prompt||q.options)) setReplace(n)
    else edit(template(n))
  }
  function flag([section,id,message]:NonNullable<ReturnType<typeof issue>>){
    const index=d.questions.findIndex(q=>q.id===id||q.options?.some((_,j)=>q.id+'-'+j===id))
    if(!all) go(section,Math.max(index,0))
    if(id==='opens'||id==='expires')setAdvanced(true)
    setError(message)
    focus(id)
  }
  async function submit(){
    if(lock.current) return
    const s=setup(d)
    const problem=issue(s)
    if(problem&&(all||problem[0]<=step))return flag(problem)
    if(!all&&step<2){go(step+1);return}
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
    setAt(Math.min(i,before.length-2))
    setUndo({questions:before,at:i})
  }
  function add(){
    const q=question()
    edit({questions:[...d.questions,q]})
    if(!all)go(0,d.questions.length)
    focus(q.id)
  }
  function tryIt(){
    const problem=issue(setup(d))
    if(problem)return flag(problem)
    setTrying(true)
    window.scrollTo(0,0)
  }
  if(trying)return <StudyPreview setup={setup(d)} env={env} close={()=>setTrying(false)}/>
  const count=d.questions.length
  const name=step===0?(at===0?'Task and first question':'Question '+(at+1)):step===1?'Participants':'Reward'
  const dates=(field:'closes'|'opens'|'expires',label:string)=><label className="ub-date">{label}
    <input id={'ub-'+field} type="datetime-local" value={d[field]} onChange={e=>edit({[field]:e.target.value})}/>
  </label>
  const next=d.round
  const brief=<div className="ub-task ui-enter">
    {next&&<div className="ub-change">
      <h2 className="ub-ask">What changed since round {next.ordinal-1}?</h2>
      <Edit id="ub-change" className="ub-input" label="Describe the change in a sentence or two" limit={500} value={next.changeNote} set={changeNote=>edit({round:{...next,changeNote}})}/>
      <p className="ub-help">Only your research team sees this note when comparing rounds. Keep the same question and choices to compare counts.</p>
    </div>}
    <h2 className="ub-ask">What should people try?</h2>
    <p className="ub-help">Give them one task and a point to stop, even if they get stuck.</p>
    <Edit id="ub-task" className="ub-input" label="Participant task" limit={1000} value={d.task} set={task=>edit({task})}/>
  </div>
  function card(q:Question,i:number){
    const Icon=icons[q.type]
    const options=q.options??[]
    return <section key={q.id} className="ub-step ub-question ui-enter" aria-label={'Question '+(i+1)}>
      <h2 className="ub-ask">{i===0?'What will you ask first?':'Question '+(i+1)}</h2>
      <Edit id={'ub-'+q.id} className="ub-input" label={`Question ${i+1} prompt`} value={q.prompt} set={prompt=>modify(i,{prompt})}/>
      <div className="row ub-tools">
        <Menu label={<><Icon/>{kinds[q.type]}</>}>
          {(Object.keys(kinds) as Question['type'][]).map(k=>{
            const Shape=icons[k]
            return <button type="button" key={k} onClick={()=>modify(i,{type:k,options:k==='choice'?q.options||['','']:q.options})}><Shape/>{kinds[k]}{q.type===k&&<Check/>}</button>
          })}
        </Menu>
        <label><input type="checkbox" checked={q.required} onChange={e=>modify(i,{required:e.target.checked})}/>Required</label>
        {count>1&&<Menu icon end title={'Question '+(i+1)+' settings'} label={<SlidersHorizontal/>}>
          <button type="button" disabled={!i} onClick={()=>{move(i,i-1);setAt(i-1)}}><ArrowUp/>Move up</button>
          <button type="button" disabled={i===count-1} onClick={()=>{move(i,i+1);setAt(i+1)}}><ArrowDown/>Move down</button>
          <button type="button" disabled={count===1} onClick={()=>remove(i)}><Trash2/>Delete question</button>
        </Menu>}
      </div>
      {q.type==='choice'?<div className="ub-choices">{options.map((v,j,a)=>
        <div key={j} className="ub-option"><i/><Edit id={'ub-'+q.id+'-'+j} limit={150} label={`Question ${i+1}, choice ${j+1}`} value={v} set={value=>modify(i,{options:a.map((old,k)=>j===k?value:old)})}/>
          {a.length>2&&<button type="button" className="ub-x" aria-label={'Remove choice '+(j+1)} onClick={()=>modify(i,{options:a.filter((_,k)=>k!==j)})}><X/></button>}
        </div>)}
        {options.length<10&&<button type="button" className="link ub-more" onClick={()=>{modify(i,{options:[...options,'']});focus(q.id+'-'+options.length)}}><Plus/>Add choice</button>}
      </div>:q.type==='rating'?<div className="ub-scale" aria-label="Participants choose 1 to 5">{[1,2,3,4,5].map(n=><span key={n}>{n}</span>)}</div>:
        null}
    </section>
  }
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone
  const people=<div className="ub-step ui-enter" key="people">
    <h2 className="ub-ask">How will you introduce the study?</h2>
    <p className="ub-help">Explain who it’s for and why you’re asking. People see this before the task.</p>
    <Edit id="ub-intro" className="ub-input" label="Introduction" limit={700} value={d.intro} set={intro=>edit({intro})}/>
    <h3 className="ub-sub">How many people?</h3>
    <p className="ub-help">{next?'Invite a fresh group for this round. We can’t tell if someone participated before.':'You bring the group. After publishing, send one invitation to each person.'}</p>
    <div className="ub-count">
      <div role="group" className="ui-toggle" aria-label="Participant presets">{[5,10,20,50].map(n=>
        <button key={n} type="button" aria-pressed={slots(d.capacity)===n} onClick={()=>edit({capacity:String(n)})}>{n}</button>)}</div>
      <label>Seats<input id="ub-capacity" type="text" inputMode="numeric" aria-label="Participants (1–200)" maxLength={3} value={d.capacity} onChange={e=>edit({capacity:e.target.value})}/></label>
    </div>
    {dates('closes','Submissions close')}
    <p className="ub-help">Times use {zone}.</p>
  </div>
  const reward=<div className="ub-step ui-enter" key="reward">
    <h2 className="ub-ask">What will each person receive?</h2>
    <p className="ub-help">{env.mode==='sandbox'?'Simulated rewards only. No coins are sent.':'Testnet coins have no cash value. Publishing does not reserve funds.'} Everyone who submits qualifies, even if they skip the conversation.</p>
    <div className="ub-ledger">
      <label className="ub-amount"><input id="ub-reward" type="text" inputMode="decimal" aria-label="TAZ per person" maxLength={12} value={d.reward} onChange={e=>edit({reward:e.target.value.replace(',','.')})}/>TAZ</label>
      <div className="ub-total" aria-live="polite">{budget?<><b>{money(budget)} total</b>for up to {slots(d.capacity)} {slots(d.capacity)===1?'person':'people'}</>:'Check the amount and group size to see the budget.'}</div>
    </div>
    {env.mode==='testnet'&&budget>0&&<p className="ub-help">The wallet needs {money(budget+slots(d.capacity)*2000+1)} to cover all rewards, {money(slots(d.capacity)*2000)} in fees and at least one zat of change.</p>}
    {d.round?.previousMemo&&!d.memoTest&&<p className="ub-help">The previous round offered a wallet memo test. <button type="button" className="link" onClick={()=>{edit({memoTest:true});setAdvanced(true)}}>Include it for comparison</button></p>}
    <p className="ub-help">Claims open {d.starts==='now'?'immediately':d.starts==='close'?'when submissions close':Number.isFinite(Date.parse(d.opens))?when(Date.parse(d.opens)):'on the selected date'}{Number.isFinite(Date.parse(d.expires))&&' and expire '+when(Date.parse(d.expires))}. {d.starts==='now'?'Immediate claims can make answers easier to match to payouts by time.':'Opening claims together helps reduce timing clues.'}</p>
    <details className="ub-advanced" open={advanced} onToggle={e=>setAdvanced(e.currentTarget.open)}>
      <summary>Claim settings</summary>
      <div className="ub-schedule">
        <div className="ub-date"><span id="ub-opens-label">Claims open</span>
          <div className="ui-toggle" role="group" aria-labelledby="ub-opens-label">{([['close','At close'],['later','Later'],['now','Immediately']] as const).map(([v,label])=>
            <button type="button" key={v} aria-pressed={d.starts===v} disabled={v==='now'&&d.delayTotals}
              onClick={()=>edit({starts:v})}>{label}</button>)}</div>
        </div>
        {d.starts==='later'&&dates('opens','First claim')}
        {dates('expires','Tickets expire')}
        <p className="ub-help">Times use {zone}.</p>
        <label className="ub-memo">
          <input role="switch" type="checkbox" aria-label="Delay payment totals" checked={!!d.delayTotals}
            onChange={e=>edit({delayTotals:e.target.checked,starts:e.target.checked&&d.starts==='now'?'close':d.starts})}/>
          <span>Delay payment totals<small>{d.delayTotals
            ?'Claims open together after enrollment. Treasury can pay while Studio and exports hide counts until tickets expire.'
            :'Open claims together and hide live counts from researchers to reduce timing clues.'}</small></span>
        </label>
        <label className="ub-memo"><input role="switch" type="checkbox" checked={d.memoTest} onChange={e=>edit({memoTest:e.target.checked})}/><span>Offer an optional wallet memo test<small>After payment, participants can report a phrase they find in the payment memo.</small></span></label>
      </div>
    </details>
    <p className="ub-final">Publishing locks the task, {count} {count===1?'question':'questions'} and reward. Invitations stay with you until you send them.</p>
  </div>
  const reviewing=all||step===2
  return <div className="ub" ref={top}>
    <h1 className="screen-reader">{d.round?'Round '+d.round.ordinal+' of '+d.title:copied?'Duplicate study':'New study'}</h1>
    <form className="ub-work" noValidate onSubmit={e=>{e.preventDefault();void submit()}} onKeyDown={e=>{
      if(e.key==='Enter' && e.target instanceof HTMLInputElement) e.preventDefault()
    }}>
      <fieldset disabled={busy} className="ub-editor">
        <div className="ub-mast">
          <a className="ub-back" href="#studio"><ChevronLeft size={16}/>Studies</a>
          <div className="row ub-actions">
            <Button tone="soft" onClick={tryIt}><Eye/>Try study</Button>
            <Menu icon end title="Draft options" label={<Ellipsis/>}>
              <button type="button" onClick={()=>{setAll(!all);showOutline(false);setError('')}}>{all?<CircleDot/>:<LetterText/>}{all?'Focus on one step':'Edit all together'}</button>
              <button type="button" onClick={()=>setHelp(true)}><Info/>Draft privacy</button>
              <button type="button" onClick={()=>setDiscard(true)}><Trash2/>Discard draft</button>
            </Menu>
          </div>
        </div>
        <div className="ub-column">
          <div className="ub-name">
            <label htmlFor="ub-title"><PenLine size={17}/><span className="screen-reader">Edit title</span></label>
            <Edit id="ub-title" label="Study title" limit={90} value={d.title} set={title=>edit({title})}/>
            <small>Participants and Treasury see this title.</small>
            <small role="status">{next?'Round '+next.ordinal+' · ':''}{status||(copied?'New dates and invitations · Memo test off':'Drafts stay on this device')}</small>
          </div>
          <button type="button" className="ub-mobile ui-btn ui-soft" aria-expanded={outline} onClick={()=>showOutline(!outline)}>{all?'All steps':name}<ChevronDown/></button>
          <nav aria-label="Study setup" className={'ub-outline'+(outline?' ub-shown':'')}>
            <div className="ub-sequence">
              {d.questions.map((q,i)=><button type="button" key={q.id} id={i===0?'ub-step-1':undefined} aria-current={!all&&step===0&&at===i?'step':undefined} onClick={()=>go(0,i)}>
                <span className="ub-bead">{i+1}</span><span>{i===0?'Task and first question':q.prompt||'Question '+(i+1)}</span></button>)}
              <button type="button" id="ub-participants" aria-current={!all&&step===1?'step':undefined} onClick={()=>go(1)}>
                <span className="ub-bead"><UsersRound/></span><span>Participants</span></button>
              <button type="button" id="ub-step-2" aria-current={!all&&step===2?'step':undefined} onClick={()=>go(2)}>
                <span className="ub-bead"><Coins/></span><span>Reward</span></button>
            </div>
          </nav>
          {!next&&(all||step===0&&at===0)&&<div className="ub-templates"><span>Start from a template</span>{templates.map((label,i)=>
            <button type="button" key={label} onClick={()=>useTemplate(i)}>{i===0?<Wallet/>:<Presentation/>}{label}</button>)}</div>}
        </div>
        <div className="ub-stage" id="ub-heading" tabIndex={-1}>
          {undo&&<button type="button" className="link" onClick={()=>{edit({questions:undo.questions});if(!all)go(0,undo.at)}}>Question deleted. Undo</button>}
          {(all||step===0&&at===0)&&brief}
          {all?d.questions.map(card):step===0&&card(d.questions[at],at)}
          {all&&count<15&&<button type="button" className="link ub-add" onClick={add}><Plus/>Add question</button>}
          {(all||step===1)&&people}
          {reviewing&&reward}
          {error&&<div className="ub-error"><Notice kind="error">{error}</Notice></div>}
          <div className="row ub-movement">
            {!all&&(step>0||at>0)&&<Button tone="soft" className="ui-round" aria-label="Previous step" onClick={()=>step===2?go(1):go(0,step===1?count-1:at-1)}><ArrowLeft/></Button>}
            {!all&&step===0&&at===count-1&&count<15&&<button type="button" className="link ub-add" onClick={add}><Plus/>Add question</button>}
            {/* A navigation button must never become a submitter during the same click. */}
            {reviewing?<Button key="publish" busy={busy} type="submit"><Check/>Publish study</Button>:
              step===0&&at<count-1?<Button onClick={()=>go(0,at+1)}>Next question<ArrowRight/></Button>:
              <Button onClick={()=>void submit()}>{step===0?'Set participants':'Review reward'}<ArrowRight/></Button>}
          </div>
        </div>
      </fieldset>
    </form>
    {replace!==undefined && <Modal title="Replace the brief and questions?" onClose={()=>setReplace(undefined)}>
      <div className="stack"><p>Your dates and reward settings will stay the same.</p>
        <div className="row"><Button tone="danger" onClick={()=>{edit(template(replace));setReplace(undefined);setAt(0);setStep(0);focus('title')}}>Replace</Button>
        <Button tone="soft" onClick={()=>setReplace(undefined)}>Keep editing</Button></div></div>
    </Modal>}
    {help&&<Modal title="Draft privacy" onClose={()=>setHelp(false)}>
      <div className="stack"><p>Drafts stay in this browser after sign-out. On a shared device, publish or discard your draft before leaving.</p>
      <p>Participants and Treasury see the study title. Keep names, wallet addresses and recovery words out of the study.</p></div>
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
