import {useEffect, useRef, useState, type ReactNode} from 'react'
import {ArrowLeft, ArrowRight, ArrowUpRight, Check, Copy, Download, Coins, Wallet, RefreshCw, Inbox, Clock3} from 'lucide-react'
import type {Answers, Env, Message, Pass, Payment, Policy, Session, Setup} from '../shared/types'
import {Crest} from './Field'
import {blind, finish} from '../shared/tickets.mjs'
import {prepareAnswers,editableDraft} from './submission.mjs'
import {api, AppError, Button, Notice, Reply, copy, money, when, secret, saveJSON} from './ui'
import './participant.css'

type Props = {env:Env;parts:string[]}
type Offer = Pick<Policy,'title'|'reward'|'claimOpens'|'claimExpires'|'memoTest'|'example'>
type Pending = {answers:Answers; request:string; state:Awaited<ReturnType<typeof blind>>['state']; publicKey:JsonWebKey; returnKey:string; reward:number; expires:number}
type Pair = {returnKey:string; ticket:string; reward:number; expires:number}
type Draft = {draft:Answers;code:string}
type Hold = {receiptKey:string; address:string; offer:Offer}
type Chat = {title:string;messages:Message[]}

function errorText(e:unknown) {
  return e instanceof AppError ? e.message : 'Unable to complete this step. Check your connection and try again.'
}
function useAction(){
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const lock=useRef(false)
  async function act(fn:()=>Promise<void>){
    if(lock.current) return
    lock.current=true
    setBusy(true)
    setError('')
    try { await fn() } catch(e) { setError(errorText(e)) }
    finally {lock.current=false;setBusy(false)}
  }
  return {busy,act,alert:error && <Notice kind="error">{error}</Notice>}
}
function useRead<T>(load:()=>Promise<T>, poll?:(value:T)=>boolean){
  const [data,setData]=useState<T>()
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const serial=useRef(0)
  function update(value:T){
    serial.current++
    setBusy(false)
    setData(value)
    setError('')
  }
  async function read(){
    const n=++serial.current
    setBusy(true)
    try {
      const value=await load()
      if(serial.current===n) update(value)
    } catch(e){
      if(serial.current===n){setError(errorText(e));setBusy(false)}
    }
  }
  useEffect(()=>{
    void read()
    return ()=>{serial.current++}
  },[])
  const polling=!!data && !!poll?.(data)
  useEffect(()=>{
    if(!polling || busy || error) return
    let timer:number|undefined
    function schedule(){
      clearTimeout(timer)
      if(!document.hidden) timer=window.setTimeout(read,5000)
    }
    schedule()
    document.addEventListener('visibilitychange',schedule)
    return ()=>{
      clearTimeout(timer)
      document.removeEventListener('visibilitychange',schedule)
    }
  },[polling,data,busy,error])
  return {data,refresh:read,update,alert:error ? <Notice kind="error">{error} <button className="link" onClick={read} disabled={busy}>Retry</button></Notice> : !data && <p role="status">Opening…</p>}
}
function remember(key:string,value:unknown) {
  sessionStorage.setItem(key,JSON.stringify(value))
}
function recall<T>(key:string):T|undefined {
  try {return JSON.parse(sessionStorage.getItem(key) || 'null') ?? undefined} catch {return undefined}
}
function protect(key:string,value:unknown){
  try {remember(key,value); return true} catch {return false}
}
function href(origin:string,route:string,key:string){
  return new URL('/#'+route+'/'+key,origin).href
}
function AddressRules(){
  return <p>To claim, use a testnet Unified Address (revision 0) starting with <b>utest1</b>. It must have just one Orchard receiver and no others. Only the operator’s local receiver profile works unless they enable other addresses.</p>
}
function Help({title,children}:{title:string;children:ReactNode}){
  return <details className="up-help"><summary>{title}</summary><div className="stack">{children}</div></details>
}
function LinkSafety(){
  return <p>Browser history, restored tabs and downloaded files can expose private links. Once you’ve saved them securely, clear those history entries, close the tabs and delete extra copies.</p>
}
function Keep({url,name}:{url:string;name:string}){
  const [state,setState]=useState('')
  return <div className="up-keep">
    <button onClick={async()=>{try{await copy(url);setState('Copied')}catch{setState('manual')}}}><Copy/>{state==='Copied'?'Copied':'Copy link'}</button>
    <button onClick={()=>{try {saveJSON('unpaired-'+name+'.json',{[name]:url});setState('Saved')}catch{setState('manual')}}}><Download/>{state==='Saved'?'Saved':'Save file'}</button>
    {state==='manual' && <label>Copy this private link manually<textarea readOnly onFocus={e=>e.target.select()} value={url}/></label>}
  </div>
}
function Import({route}:{route:string}){
  const [value,setValue]=useState('')
  const [error,setError]=useState('')
  const name:Record<string,string>={pass:'conversation pass',receipt:'receipt',claim:'reward ticket',join:'invitation'}
  function open(input:string){
    try{
      const raw=input.trim()
      const link=raw.startsWith('{') ? JSON.parse(raw)[route] : raw
      const key=/^[\w-]+$/.test(link) ? link : new URL(link).hash.split('/')[1]
      if(typeof link!=='string' || !/^[\w-]{1,3000}$/.test(key || '') ||
         (route==='claim' ? !decode(key) : key.length!==43) ||
         (link!==key && new URL(link).href!==href(location.origin,route,key))) throw Error()
      location.hash=route+'/'+key
    } catch {setError('Use a '+name[route]+' from this site.')}
  }
  return <div className="up-narrow stack up-sheet up-box"><h1>Open your {name[route]}</h1>
    <label className="field">Private link<textarea className="ui-write" autoComplete="off" spellCheck={false} value={value} onChange={e=>setValue(e.target.value)}/></label>
    {error && <Notice kind="error">{error}</Notice>}
    <Button disabled={!value.trim()} onClick={()=>open(value)}>Open <ArrowRight/></Button>
    <label className="field">Or choose a saved JSON file<input type="file" accept=".json" onChange={async e=>{
      const f=e.target.files?.[0]
      if(!f) return
      try {if(f.size>8192) throw Error();open(await f.text())}catch{setError('Choose a valid saved file.')}
    }}/></label>
  </div>
}
function Credential({blue,title,children}:{blue?:boolean;title:string;children:ReactNode}){
  return <section className={'up-credential '+(blue?'up-blue':'up-gold')}>
    <Crest gold={!blue}/>
    <h2>{title}</h2>
    {children}
  </section>
}
function Success({pair,env,clear}:{pair:Pair;env:Env;clear:()=>void}){
  const pass=href(env.researchUrl,'pass',pair.returnKey)
  const ticket=href(env.treasuryUrl,'claim',pair.ticket)
  const [confirm,setConfirm]=useState(false)
  const title=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{window.scrollTo(0,0);title.current?.focus({preventScroll:true})},[])
  return <div className="up-success stack">
    <h1 tabIndex={-1} ref={title}>Your passes</h1>
    <p>Your answers are in. Save each link separately before you close this tab. Anyone with a link can use it.</p>
    <div className="up-pair">
      <Credential blue title="Conversation pass">
        <p>Return for private replies. You can collect your reward without answering.</p>
        <a className="up-go" href={pass} target="_blank" rel="noopener noreferrer">Open conversation <ArrowUpRight/></a>
        <Keep url={pass} name="pass"/>
      </Credential>
      <Credential title="Reward ticket">
        <p><b>{money(pair.reward)}</b> {env.mode==='sandbox'?'simulated':'on testnet'} · Claim once by {when(pair.expires)}.</p>
        <a className="up-go" href={ticket} target="_blank" rel="noopener noreferrer">Open in Treasury <ArrowUpRight/></a>
        <Keep url={ticket} name="claim"/>
      </Credential>
    </div>
    <Help title="Link safety & recovery">
      <p>Opening Treasury sends only your signed ticket. Waiting to claim can reduce timing clues.</p>
      <p>This tab keeps both links for recovery. Save them before closing it. Lost links can’t be reissued.</p>
      <LinkSafety/>
      {confirm?<div className="row">Saved both links? <Button tone="danger" onClick={clear}>Forget both links</Button><Button tone="soft" onClick={()=>setConfirm(false)}>Cancel</Button></div>:<button className="link" onClick={()=>setConfirm(true)}>Clear this tab’s recovery copy</button>}
    </Help>
  </div>
}
function Join({token,env}:{token:string;env:Env}){
  const key='up.join.'+env.mode+'.'+token
  const [saved,setSaved]=useState(()=>recall<Pending|Pair|Draft>(key))
  const action=useAction()
  const [blocked,setBlocked]=useState(false)
  function submit(pending:Pending){
    return action.act(async()=>{
      const {answers,request,state,publicKey,returnKey,reward,expires}=pending
      const response=await api<{reply:string}>('submit',{token,answers,request,returnKey}).catch(e=>{
        const draft=e instanceof AppError && editableDraft(pending,e.code)
        if(!draft) throw e
        protect(key,draft)
        setSaved(draft)
        return null
      })
      if(!response) return
      const pub=await importKey(publicKey)
      const ticket=await finish(pub,state,response.reply)
      const encoded=btoa(JSON.stringify({policy:state.policy,ticket})).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
      const pair={ticket:encoded,returnKey,reward,expires}
      protect(key,pair)
      setSaved(pair)
    })
  }
  if(saved && 'ticket' in saved) return <Success pair={saved} env={env} clear={()=>{sessionStorage.removeItem(key);location.replace('#pass')}}/>
  if(saved && 'request' in saved) return <div className="up-narrow stack up-sheet up-box" role="status">
    <h1>{action.busy?'Preparing your passes…':'Finish your submission'}</h1>
    <p>{action.busy?'Keep this tab open until you’ve saved both links.':'This tab holds your original request. Retry to recover both passes without sending a second response.'}</p>
    {action.alert}<Button busy={action.busy} onClick={()=>submit(saved)}>Resume submission</Button>
  </div>
  return <Study token={token} env={env} blocked={blocked} draft={saved} start={pending=>{
    if(!protect(key,pending)) {setBlocked(true);return}
    setSaved(pending)
    void submit(pending)
  }}/>
}
function importKey(jwk:JsonWebKey){
  return crypto.subtle.importKey('jwk',jwk,{name:'RSA-PSS',hash:'SHA-384'},true,['verify'])
}

function Study({token,env,start,blocked,draft}:{token:string;env:Env;start:(p:Pending)=>void;blocked:boolean;draft?:Draft}){
  const {data:s,alert}=useRead(()=>api<Session>('enter',{token}))
  const action=useAction()
  if(!s) return <div className="up-narrow">{alert}</div>
  return <Questionnaire study={s} env={env} draft={draft} busy={action.busy}
    feedback={<>{action.alert}{blocked&&<Notice kind="error">Allow session storage for recovery before submitting. Nothing was sent.</Notice>}</>}
    finish={answers=>action.act(async()=>{
      const {request,state}=await blind(await importKey(s.publicKey),s.id)
      start({answers:prepareAnswers(answers),request,state,returnKey:secret(),publicKey:s.publicKey,reward:s.reward,expires:s.claimExpires})
    })}/>
}

// The preview shares the participant controls, but never reads an invitation,
// generates a ticket, or writes answers to storage.
export function StudyPreview({setup,env,close}:{setup:Setup;env:Env;close:()=>void}){
  return <div className="up-main up-preview">
    <Questionnaire study={setup} env={env} preview close={close}/>
  </div>
}

type QuestionnaireProps={study:Setup;env:Env}&(
  | {preview:true;close:()=>void}
  | {preview?:false;draft?:Draft;busy:boolean;feedback:ReactNode;finish:(answers:Answers)=>void}
)
function Questionnaire(props:QuestionnaireProps){
  const {study:s,env}=props
  const draft=props.preview?undefined:props.draft
  const busy=!props.preview&&props.busy
  const [answers,set]=useState<Answers>(draft?.draft??{})
  const [index,go]=useState(draft?0:-1)
  const heading=useRef<HTMLHeadingElement>(null)
  useEffect(()=>{
    window.scrollTo(0,0)
    heading.current?.focus({preventScroll:true})
  },[index])
  const sandbox=env.mode==='sandbox'
  const q=s.questions[index]
  const last=index===s.questions.length-1
  const missing=q?.required&&!answers[q.id]?.trim()
  const change=(value:string)=>set(current=>({...current,[q.id]:value}))
  const reward=<span className="up-benefit"><Coins size={19}/>{money(s.reward)} {sandbox?'· simulated':'· testnet'}</span>
  return <div className="up-survey">
    {props.preview&&<div className="between up-preview-bar">
      <button className="link" onClick={props.close}><ArrowLeft size={17}/>Back to editor</button>
      <span>Preview only · No answers saved</span>
    </div>}
    {!q?<div className="up-entry">
      <div className="up-window">
        <span>{s.questions.length} {s.questions.length===1?'question':'questions'} · Submit by {when(s.closes)}</span>
        {reward}
      </div>
      <h1 ref={heading} tabIndex={-1}>{s.title}</h1>
      <p className="up-prose">{s.intro}</p>
      <p className="up-prose up-task">{s.task}</p>
      <p>Researchers see your answers and replies. Only Treasury receives your payment address.</p>
      <p>You can stop before submitting. Everyone who submits earns the same reward. Follow-up{s.memoTest?' and the memo exercise are':' is'} optional.</p>
      {!sandbox&&<><p>Testnet funds have no cash value.</p><AddressRules/></>}
      <Button onClick={()=>go(0)}>Start study <ArrowRight/></Button>
      <Help title="Reward timing & privacy">
        <p>{s.claimOpens>0?'Claims open '+when(s.claimOpens)+'. ':'Claims open immediately. '}Claim by {when(s.claimExpires)}.</p>
        <p>Your browser hides the ticket number during signing. Timing and small groups can still give clues. Leave out identifying details and consider claiming later.</p>
      </Help>
    </div>:<form className="up-questions" key={q.id} onSubmit={e=>{
      e.preventDefault()
      if(busy||missing)return
      if(!last)go(index+1)
      else if(props.preview)props.close()
      else props.finish(answers)
    }}>
      {draft&&<Notice kind="error">Your response wasn’t accepted. {draft.code==='TOO_LARGE'?'Shorten your answers':'Check your answers'} and submit again.</Notice>}
      <Help title="Review task"><b>{s.title}</b><p className="up-prose">{s.task}</p></Help>
      <p id="up-progress">Question {index+1} of {s.questions.length} · {q.required?'Required':'Optional'}</p>
      <h1 ref={heading} tabIndex={-1} id="up-prompt" aria-describedby="up-progress">{q.prompt}</h1>
      <fieldset disabled={busy} aria-labelledby="up-prompt">
        {q.type==='text'?<textarea className="ui-write" aria-label={q.prompt} autoComplete="off" placeholder="Write your answer" rows={4} maxLength={3000} value={answers[q.id]??''} onChange={e=>change(e.target.value)}/>:<>
          <div className={q.type==='rating'?'up-rating':'up-options'}>
            {(q.type==='rating'?['1','2','3','4','5']:q.options)?.map(v=><label key={v}>
              <input type="radio" name={q.id} value={v} checked={answers[q.id]===v} onChange={()=>change(v)}/><span>{v}</span>
            </label>)}
          </div>
          {!q.required && answers[q.id] && <button type="button" className="link" onClick={()=>change('')}>Clear choice</button>}
        </>}
      </fieldset>
      {(last||q.type==='text')&&<p className="up-tip">{q.type==='text'&&'Leave out personal details. '}{last&&!props.preview&&'Your answers are final once submitted.'}</p>}
      {!props.preview&&props.feedback}
      <div className="row up-navigation">
        <Button tone="soft" aria-label="Previous" disabled={busy} onClick={()=>go(index-1)}><ArrowLeft/></Button>
        <Button type="submit" busy={busy} disabled={missing}>{last?(props.preview?'Finish preview':'Submit feedback'):'Continue'} <ArrowRight/></Button>
      </div>
    </form>}
  </div>
}
function Conversation({returnKey,env}:{returnKey:string;env:Env}){
  const query=useRead(()=>api<Chat>('conversation',{returnKey}),()=>true)
  const [text,set]=useState('')
  const action=useAction()
  const chat=query.data
  if(!chat) return <div className="up-narrow">{query.alert}</div>
  return <div className="up-layout up-form">
    <Credential blue title="Conversation pass">
      <h3>{chat.title}</h3>
      <p>Anyone with this link can read and reply. Save it privately.</p>
      <Keep url={href(env.researchUrl,'pass',returnKey)} name="pass"/>
    </Credential>
    <section className="up-box up-sheet up-thread">
      <div className="between"><h1>Private replies</h1><button className="link" onClick={query.refresh}>Refresh</button></div>
      {query.alert}
      {!chat.messages.length && <p>No messages yet. Leave a note or return later with your pass.</p>}
      <ol className="ui-thread" aria-live="polite">{chat.messages.map((m,i)=><li className={'ui-message'+(m.from==='participant'?' ui-sent':'')} key={i}><b>{m.from==='participant'?'You':'Researcher'}</b><p className="up-prose">{m.text}</p></li>)}</ol>
      {action.alert}
      <Reply heading="Reply to the researcher" label="Message" placeholder="Leave out identifying details" value={text} set={set} busy={action.busy}
        send={()=>action.act(async()=>{
          query.update(await api<Chat>('respond',{returnKey,text:text.trim()}))
          set('')
        })}/>
      <Help title="Keep replies private"><LinkSafety/></Help>
    </section>
  </div>
}

function decode(raw:string):Pass|null {
  try {
    if(raw.length>3000) return null
    const x=JSON.parse(atob(raw.replaceAll('-','+').replaceAll('_','/')))
    if(![x.policy,x.ticket.message,x.ticket.signature].every(v=>typeof v==='string' && /^[\w-]+$/.test(v))) return null
    return {policy:x.policy,ticket:{message:x.ticket.message,signature:x.ticket.signature}}
  }catch{return null}
}
function Claim({raw,env}:{raw:string;env:Env}){
  const pass=decode(raw)
  if(!pass)return <><Notice kind="error">This ticket link is incomplete.</Notice><Import route="claim"/></>
  return <Redeem pass={pass} env={env}/>
}
function Redeem({pass,env}:{pass:Pass;env:Env}){
  const key='up.claim.'+env.mode+'.'+pass.ticket.message
  const [hold,setHold]=useState(()=>recall<Hold>(key))
  const [address,set]=useState(hold?.address??'')
  const [review,confirm]=useState(!!hold)
  const [blocked,block]=useState(false)
  const [now,time]=useState(Date.now)
  const sandbox=env.mode==='sandbox'
  const {data:s,alert}=useRead(()=>hold?Promise.resolve(hold.offer):api<Offer>('inspect',{pass}))
  const action=useAction()
  useEffect(()=>{
    if(!s || hold || now>=s.claimExpires) return
    const timer=setTimeout(()=>time(Date.now()),Math.min(30000,(now<s.claimOpens?s.claimOpens:s.claimExpires)-now+1))
    return ()=>clearTimeout(timer)
  },[s,now,hold])
  if(!s) return <div className="up-narrow stack up-sheet up-box"><h1>Reward ticket</h1>{alert}<a className="link" href="#receipt">Open a saved receipt</a></div>
  const locked=now<s.claimOpens || now>=s.claimExpires
  return <div className="up-layout up-form">
    <Credential title="Reward ticket">
      <strong className="up-sum">{money(s.reward)}</strong>
      <h3>{s.title}</h3>
      <p>{sandbox?'Simulated payment':'Zcash testnet'} · Claim by {when(s.claimExpires)}</p>
    </Credential>
    <div className="up-sheet up-box up-claim">
      <h1>{hold?'Resume claim':locked?'Claim window':review?'Check destination':'Claim your reward'}</h1>
      {locked&&!hold?<p>{now<s.claimOpens?'Claims open '+when(s.claimOpens)+'. Keep your ticket until then.':'The deadline to claim has passed.'}</p>:<>
        <p>{hold?'Retry the original request to recover your receipt. This won’t create another payment.':review?'This uses your ticket once. You can’t change the destination after claiming.':'Only Treasury receives your address. Your feedback and conversation pass stay with Research.'}</p>
        {review?<div className="up-address">{address.trim()}</div>:<>
          {sandbox&&<Button tone="soft" busy={action.busy} onClick={()=>action.act(async()=>set((await api<{address:string}>('demoWallet')).address))}><Wallet/>Use a simulated wallet</Button>}
          {!sandbox&&<AddressRules/>}
          <label className="field">{sandbox?'Sandbox destination':'Shielded testnet address'}<textarea className="ui-write" autoComplete="off" spellCheck={false} rows={3} maxLength={2048} value={address} onChange={e=>set(e.target.value)}/></label>
          {!sandbox&&<p>Never enter a seed phrase or private key.</p>}
        </>}
        {action.alert}
        {blocked&&<Notice kind="error">Enable session storage to keep your receipt recoverable. No request was sent.</Notice>}
        {review?<div className="row">
          <Button tone="sun" busy={action.busy} onClick={()=>action.act(async()=>{
            const h=hold??{address:address.trim(),receiptKey:secret(),offer:s}
            if(!protect(key,h)){block(true);return}
            block(false)
            setHold(h)
            try{
              await api('redeem',{pass,address:h.address,receiptKey:h.receiptKey})
              // Keep the exact request for recovery until the receipt itself loads.
              location.replace('#receipt/'+h.receiptKey)
            }catch(e){
              if(e instanceof AppError && ['BAD_INPUT','INVALID_ADDRESS','RECEIPT_USED','LOCKED','EXPIRED'].includes(e.code)){
                setHold(undefined);confirm(false);sessionStorage.removeItem(key);time(Date.now())
              }
              throw e
            }
          })}>{hold?'Resume claim':'Claim '+money(s.reward)} <ArrowRight/></Button>
          {!hold&&<Button tone="ghost" onClick={()=>confirm(false)}>Edit address</Button>}
        </div>:<Button disabled={!address.trim()||action.busy} onClick={()=>confirm(true)}>Review claim <ArrowRight/></Button>}
      </>}
    </div>
  </div>
}

const labels:Record<Payment['state'],string>={
  queued:'Awaiting approval',processing:'Sending payment',review:'Under review',
  submitted:'Awaiting confirmation',confirmed:'Payment confirmed',failed:'Payment paused'
}
function Receipt({receiptKey,env}:{receiptKey:string;env:Env}){
  const query=useRead(()=>api<Payment>('receipt',{receiptKey}),payment=>payment.state!=='confirmed')
  const p=query.data
  useEffect(()=>{
    if(!p) return
    try {
      for(const key of Object.keys(sessionStorage)){
        if(key.startsWith('up.claim.'+env.mode+'.') && recall<Hold>(key)?.receiptKey===receiptKey){
          sessionStorage.removeItem(key)
        }
      }
    } catch { /* The receipt URL still works without session storage. */ }
  },[p?.id])
  const sandbox=env.mode==='sandbox'
  const [phrase,set]=useState('')
  const [inbox,show]=useState('')
  const action=useAction()
  if(!p)return <div className="up-narrow">{query.alert}</div>
  const done=p.state==='confirmed'
  return <div className="up-layout up-form">
    <Credential title="Payment receipt">
      <strong className="up-sum">{money(p.amount)}</strong>
      <h3>{p.title}</h3>
      <p>{sandbox?'Simulated funds':'Zcash testnet'} · Keep this link private. Anyone with it can see payment details.</p>
      <Keep url={href(env.treasuryUrl,'receipt',receiptKey)} name="receipt"/>
    </Credential>
    <div className="stack">
      <section className="up-sheet up-box up-record">
        <div className={'up-state '+(done?'up-paid':'')} role="status">{done?<Check/>:<Clock3/>}<h1>{labels[p.state]}</h1></div>
        {query.alert}
        {p.issue&&<Notice kind="error">{p.issue}</Notice>}
        {p.state==='queued'&&<p>Your ticket was accepted. Treasury will review your payment. Save the receipt to return later.</p>}
        <div className="up-details">
          <p>Destination <code>{p.address}</code></p>
          {p.txid&&<p>{sandbox?'Simulated transaction':'Transaction'} <code>{p.txid}</code></p>}
          {p.height!=null&&<p>Block height <b>{p.height}</b></p>}
        </div>
        <div className="between">
          <button className="link" onClick={query.refresh}><RefreshCw size={15}/> Refresh status</button>
          {sandbox && !done && <a className="link" href="#treasury" target="_blank" rel="noreferrer noopener">Sandbox operator <ArrowUpRight size={15}/></a>}
        </div>
      </section>
      {done&&p.memoTest&&(p.acknowledged?<Notice kind="success">Phrase confirmed. Thank you for testing the memo.</Notice>:<section className="up-sheet up-box up-phrase">
        <h2>Did you find the memo?</h2>
        <p>You’ve been paid. You can optionally enter the phrase from your payment memo.</p>
        {sandbox && (inbox?<div className="up-inbox"><b>Simulated wallet inbox</b><p className="up-prose">{inbox}</p></div>:<Button busy={action.busy} tone="soft" onClick={()=>action.act(async()=>{
          const {memo}=await api<{memo:string|null}>('demoWallet',{receiptKey})
          if(!memo)throw new AppError('The simulated memo isn’t available yet. Try again shortly.','WAIT')
          show(memo)
        })}><Inbox/>Open simulated wallet inbox</Button>)}
        <label className="field">Memo phrase<input value={phrase} onChange={e=>set(e.target.value)} maxLength={100} autoComplete="off" spellCheck={false}/></label>
        {action.alert}
        <Button disabled={!phrase.trim()} busy={action.busy} onClick={()=>action.act(async()=>{
          query.update(await api<Payment>('acknowledge',{receiptKey,phrase:phrase.trim()}))
        })}>Confirm phrase</Button>
      </section>)}
      <Help title="Keep your receipt private"><LinkSafety/></Help>
    </div>
  </div>
}
export default function Participant({env,parts}:Props){
  const [route,key]=parts
  const valid=(env.role==='research'?['join','pass']:['claim','receipt']).includes(route)
  return <div className="up-main" key={parts.join('/')}>
    {!valid?<Notice kind="error">Open the original link on the service that issued it.</Notice>
      :!key||!/^[\w-]+$/.test(key)||parts.length!==2||(route!=='claim'&&key.length!==43)?<Import route={route}/>
      :route==='join'?<Join token={key} env={env}/>
      :route==='pass'?<Conversation returnKey={key} env={env}/>
      :route==='claim'?<Claim raw={key} env={env}/>
      :<Receipt receiptKey={key} env={env}/>}
  </div>
}
