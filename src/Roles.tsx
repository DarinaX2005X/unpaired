import {useEffect, useRef, useState} from 'react'
import {ArrowLeft, ArrowRight, Check, CheckCircle2, CircleUserRound, Eye, EyeOff, Inbox, MessageSquare, RefreshCw, ShieldCheck, TicketCheck, Wallet} from 'lucide-react'
import {Button, money, Notice} from './ui'
import {roleStudy} from '../hosting/role-example.mjs'
import './roles.css'

type Role = 'participant' | 'research' | 'treasury'
type Stage = 'answer' | 'followup' | 'decline' | 'claim' | 'approve' | 'replay' | 'complete'
type Message = {from:'researcher'|'participant',text:string,declined?:boolean}
type Participant = {
  answer:string|null, messages:Message[], ticketReady:boolean,
  receipt:{amount:number,state:string}|null, replayCode:string|null
}
type Research = {threads:{answer:string,messages:Message[]}[]}
type Budget = {remaining:number,count:number,walletBalance:number}
type Treasury = Budget & {reserved:number, confirmed:number,
  payment:{address:string,amount:number,state:string}|null,
  replay:{before:Budget,after:Budget}|null}
type Projection = Participant | Research | Treasury
type Response = {stage:Stage,data:Projection}
type LocalClient = ReturnType<typeof import('../hosting/role-browser.mjs').createRoleBrowser>

const roles = {
  participant: {
    name:'Participant',icon:CircleUserRound,
    sees:['My answer and private conversation','My own reward ticket and receipt'],
    hidden:'Other people’s answers and the Treasury ledger.'
  },
  research: {
    name:'Research',icon:MessageSquare,
    sees:['The study’s answers and follow-up replies','Group-level payment counts in Studio'],
    hidden:'Wallet destinations, individual claims and reward ticket serials.'
  },
  treasury: {
    name:'Treasury',icon:Wallet,
    sees:['Fixed amounts, destinations and claim status','Payment budget and wallet balance'],
    hidden:'Research answers, conversations and participation credentials.'
  }
} as const
const roleOrder:Role[] = ['participant','research','treasury']
const nextRole:Record<Stage,Role> = {
  answer:'participant',followup:'research',decline:'participant',
  claim:'participant',approve:'treasury',replay:'participant',complete:'treasury'
}
const progress = [
  {label:'Answer',stages:['answer']},
  {label:'Follow-up',stages:['followup','decline']},
  {label:'Reward',stages:['claim','approve']},
  {label:'Retry',stages:['replay','complete']}
]

function Thread({answer,messages}:{answer:string,messages:Message[]}){
  return <div className="rl-thread">
    <div className="rl-message"><span className="rl-label">Participant’s answer</span><p>{answer}</p></div>
    {messages.map((message,i)=><div key={i} className={'rl-message '+(message.from==='researcher'?'rl-research-message':'')}>
      <span className="rl-label">{message.from==='researcher'?'Researcher':message.declined?'Participant · declined':'Participant'}</span>
      <p>{message.text}</p>
    </div>)}
  </div>
}

function Choice({values,value,set,label}:{values:string[],value:string,set:(v:string)=>void,label:string}){
  return <fieldset className="rl-options">
    <legend>{label}</legend>
    {values.map(text=><label className={'rl-option '+(value===text?'rl-selected':'')} key={text}>
      <input type="radio" name={label} checked={value===text} onChange={()=>set(text)}/>
      <span>{text}</span>
    </label>)}
  </fieldset>
}

function Reward({data}:{data:Participant}){
  if(!data.ticketReady) return null
  return <div className="rl-ticket">
    <TicketCheck aria-hidden/>
    <div><strong>{money(data.receipt?.amount ?? roleStudy.reward)}</strong><p>{data.receipt?.state==='confirmed'?'Reward received (simulated)':data.receipt?'Claim queued · awaiting approval':'Reward ticket ready'}</p></div>
    {data.receipt?.state==='confirmed'&&<CheckCircle2 aria-label="Confirmed" size={22}/>}
  </div>
}

type Actions = {stage:Stage,busy:boolean,act:(action:string,body?:object)=>void}
function ParticipantView({data,stage,busy,act}:{data:Participant}&Actions){
  const [answer,setAnswer]=useState('')
  return <div className="rl-content">
    {stage==='answer'?<>
      <h2>{roleStudy.title}</h2>
      <p>{roleStudy.task}</p>
      <Choice label={roleStudy.prompt} values={roleStudy.answers} value={answer} set={setAnswer}/>
      <div className="rl-actions"><Button busy={busy} disabled={!answer} onClick={()=>act('submit',{answer})}>Submit answer <ArrowRight/></Button></div>
    </>:<>
      <div className="rl-subhead"><h2>My private conversation</h2><span>Conversation pass</span></div>
      {data.answer&&<Thread answer={data.answer} messages={data.messages}/>}
      <Reward data={data}/>
      {stage==='decline'&&<>
        <p>You can skip this question and keep your reward.</p>
        <div className="rl-actions"><Button busy={busy} onClick={()=>act('decline')}>Decline follow-up <ArrowRight/></Button></div>
      </>}
      {stage==='claim'&&<div className="rl-actions"><Button tone="sun" busy={busy} onClick={()=>act('claim')}>Collect my reward <ArrowRight/></Button></div>}
      {stage==='replay'&&<>
        <p>Try claiming the same reward with a new receipt key. Will Treasury pay twice?</p>
        <div className="rl-actions"><Button busy={busy} onClick={()=>act('replay')}>Try second redemption <ArrowRight/></Button></div>
      </>}
      {data.replayCode&&<Notice kind="success">Treasury refused the second claim. Your original receipt is still valid. <strong>{data.replayCode}</strong></Notice>}
    </>}
  </div>
}

function ResearchView({data,stage,busy,act}:{data:Research}&Actions){
  const [question,setQuestion]=useState('')
  return <div className="rl-content">
    <div className="rl-subhead"><h2>Study responses</h2><span>{data.threads.length} {data.threads.length===1?'conversation':'conversations'}</span></div>
    {!data.threads.length?<div className="rl-empty"><MessageSquare/><h3>Waiting for an answer</h3><p>The participant’s response will appear here.</p></div>:
      data.threads.map((thread,index)=><Thread key={index} answer={thread.answer} messages={thread.messages}/>)}
    {stage==='followup'&&<>
      <Choice values={roleStudy.followups} value={question} set={setQuestion} label="Ask a follow-up"/>
      <div className="rl-actions"><Button busy={busy} disabled={!question} onClick={()=>act('followup',{text:question})}>Send follow-up <ArrowRight/></Button></div>
    </>}
    {data.threads.some(thread=>thread.messages.some(m=>m.declined))&&<Notice>The participant declined. Their reward eligibility stays the same.</Notice>}
  </div>
}

function TreasuryView({data,stage,busy,act}:{data:Treasury}&Actions){
  const paid = data.payment?.state==='confirmed'
  return <div className="rl-content">
    <h2>Reward budget</h2>
    <div className="rl-budget">
      <div><span className="rl-label">Available</span><strong>{money(data.remaining)}</strong></div>
      <div><span className="rl-label">Claimed</span><strong>{data.count} of {roleStudy.capacity}</strong></div>
      <div><span className="rl-label">Confirmed</span><strong>{data.confirmed}</strong></div>
    </div>
    {data.payment?<div className="rl-payment">
      <div className="rl-subhead"><h3>Payment request</h3><span className={'rl-state '+(paid?'rl-paid':'')}>{paid?<CheckCircle2 size={15}/>:<Inbox size={15}/>}{paid?'Confirmed':'Queued'}</span></div>
      <dl className="rl-payment-data">
        <div><dt>Amount</dt><dd>{money(data.payment.amount)}</dd></div>
        <div><dt>Simulated destination</dt><dd className="rl-address">{data.payment.address}</dd></div>
      </dl>
    </div>:<div className="rl-empty"><Wallet/><h3>No claims yet</h3><p>A valid reward ticket creates a payment request here.</p></div>}
    {stage==='approve'&&<>
      <p>Treasury has verified the blind signature and reserved the fixed amount.</p>
      <div className="rl-actions"><Button tone="sun" busy={busy} onClick={()=>act('approve')}>Approve and confirm payout <ArrowRight/></Button></div>
    </>}
    {data.replay&&<section className="rl-replay">
      <div className="rl-subhead"><h3>Duplicate redemption check</h3><span className="rl-state rl-paid"><ShieldCheck size={16}/> Unchanged</span></div>
      <table><thead><tr><th scope="col">Ledger</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
        <tbody>
          <tr><th scope="row">Available budget</th><td>{money(data.replay.before.remaining)}</td><td>{money(data.replay.after.remaining)}</td></tr>
          <tr><th scope="row">Payment requests</th><td>{data.replay.before.count}</td><td>{data.replay.after.count}</td></tr>
          <tr><th scope="row">Simulated wallet</th><td>{money(data.replay.before.walletBalance)}</td><td>{money(data.replay.after.walletBalance)}</td></tr>
        </tbody></table>
    </section>}
  </div>
}

function RoleExperience({reset}:{reset:()=>void}){
  const panel = useRef<HTMLElement>(null)
  const runner=useRef<LocalClient|null>(null)
  const [role,setRole]=useState<Role>('participant')
  const [stage,setStage]=useState<Stage>('answer')
  const [data,setData]=useState<Projection>()
  const [busy,setBusy]=useState(true)
  const [error,setError]=useState('')
  useEffect(()=>{
    let closed=false
    async function start(){
      try {
        if(import.meta.env.MODE!=='review')throw Error('Review only.')
        const {createRoleBrowser}=await import('../hosting/role-browser.mjs')
        if(closed)return
        runner.current=createRoleBrowser()
        const view=await runner.current.call('view',{role:'participant'}) as Response
        if(!closed)setData(view.data)
      }catch{if(!closed)setError('Could not start the isolated walkthrough.')}
      finally{if(!closed)setBusy(false)}
    }
    void start()
    return ()=>{closed=true;runner.current?.dispose()}
  },[])
  async function reveal(target:Role){
    const view=await runner.current!.call('view',{role:target}) as Response
    setStage(view.stage);setRole(target);setData(view.data)
    requestAnimationFrame(()=>{
      const current=panel.current
      if(!current)return
      current.focus({preventScroll:true})
      if(current.getBoundingClientRect().top<0)current.scrollIntoView({block:'start'})
    })
  }
  async function switchRole(target:Role){
    if(busy||error||target===role)return
    setBusy(true)
    try{await reveal(target)}
    catch{setError('Could not open this role’s view.')}
    finally{setBusy(false)}
  }
  async function act(action:string,body:object={}){
    if(busy||error)return
    setBusy(true)
    try{
      const next=await runner.current!.call(action,body) as Stage
      // Leave the USED result in the participant view, with a direct link to
      // the independent Treasury budget check.
      await reveal(next==='complete'?'participant':nextRole[next])
    }catch{setError('The walkthrough stopped before completing this step. Restart with a fresh example.')}
    finally{setBusy(false)}
  }
  const details=roles[role]
  const Icon=details.icon
  const step=progress.findIndex(item=>item.stages.includes(stage))
  return <div className="rl-layout">
    <div className="rl-workspace">
      <ol className="rl-progress" aria-label="Walkthrough progress">
        {progress.map((item,i)=><li key={item.label} className={i===step?'rl-current':i<step||stage==='complete'?'rl-finished':''} aria-current={i===step?'step':undefined}>
          <span>{i<step||stage==='complete'?<Check size={15}/>:i+1}</span>{item.label}
        </li>)}
      </ol>
      <nav className="rl-tabs" aria-label="Choose a role">
        {roleOrder.map(item=>{
          const RoleIcon=roles[item].icon
          return <button key={item} aria-pressed={role===item} onClick={()=>void switchRole(item)} disabled={busy||!!error}><RoleIcon size={18}/>{roles[item].name}</button>
        })}
      </nav>
      <section ref={panel} tabIndex={-1} className={'rl-panel rl-'+role} aria-label={details.name+' view'} aria-busy={busy}>
        <div className="rl-panel-head"><Icon size={21}/><span>{details.name} view</span><span className="rl-private"><ShieldCheck size={17}/> Private</span></div>
        {error?<div className="rl-content"><Notice kind="error">{error}</Notice><Button onClick={reset}>Restart walkthrough <RefreshCw/></Button></div>:
          !data?<div className="rl-content"><p role="status">Preparing an isolated example…</p></div>:
          <>
            {role==='participant'?<ParticipantView data={data as Participant} stage={stage} busy={busy} act={act}/>:
              role==='research'?<ResearchView data={data as Research} stage={stage} busy={busy} act={act}/>:
                <TreasuryView data={data as Treasury} stage={stage} busy={busy} act={act}/>}
            {role!==nextRole[stage]&&<div className="rl-next">
              <Button tone="soft" busy={busy} onClick={()=>void switchRole(nextRole[stage])}>
                {stage==='complete'?'Check the unchanged budget':'Continue in '+roles[nextRole[stage]].name}<ArrowRight/>
              </Button>
            </div>}
            {role==='treasury'&&stage==='complete'&&<div className="rl-complete"><CheckCircle2/><div><strong>One ticket, one payout</strong><p>Second redemption rejected. No extra budget spent.</p></div></div>}
          </>}
      </section>
      <button className="link rl-reset" disabled={busy&&!error} onClick={reset}><RefreshCw size={16}/> Restart example</button>
    </div>
    <aside className={'rl-visibility rl-visibility-'+role} aria-label={'Information visible to '+details.name}>
      <div className="rl-side-head"><Eye size={23}/><h2>{details.name} can see</h2></div>
      <ul>{details.sees.map(text=><li key={text}><Check size={17}/>{text}</li>)}</ul>
      <div className="rl-hidden"><h3><EyeOff size={19}/> Kept elsewhere</h3><p>{details.hidden}</p></div>
      <div className="rl-side-explanation">
        <h3>Two independent credentials</h3>
        <div className="rl-mini-ticket rl-mini-blue"><MessageSquare size={18}/> Conversation pass</div>
        <div className="rl-mini-ticket rl-mini-gold"><TicketCheck size={18}/> Signed reward ticket</div>
        <p>Research signs a blinded ticket. Only the participant completes the signature before Treasury checks it.</p>
      </div>
    </aside>
  </div>
}

export default function Roles(){
  const [generation,setGeneration]=useState(0)
  return <div className="rl-page">
    <a className="link rl-back" href="#home"><ArrowLeft size={17}/> Unpaired home</a>
    <div className="rl-intro">
      <div><h1>Who sees what?</h1><p>Can you skip a follow-up and still get paid? Take each role, then try to claim twice.</p></div>
      <div className="rl-demo-note"><ShieldCheck size={19}/><span>Practice with fictional answers<br/><small>Your studies stay untouched</small></span></div>
    </div>
    <RoleExperience key={generation} reset={()=>setGeneration(g=>g+1)}/>
    <footer className="rl-footnote"><strong>About this experiment</strong><p>It runs the real research, blind-signature and payment checks in one browser with a simulated wallet. Separate service origins can be tested with the local build. Named invitations, timing, identifying text and small groups can still link records.</p></footer>
  </div>
}
