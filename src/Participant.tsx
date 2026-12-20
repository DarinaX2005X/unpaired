import {privateDetail} from '../shared/private-text.mjs'
import {PrivacyCheck} from './PrivacyCheck'
import {useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react'
import {ArrowLeft, ArrowRight, ArrowUpRight, Check, Copy, Download, Coins, Wallet, RefreshCw, Inbox, Clock3, LogOut, MessagesSquare, ShieldCheck} from 'lucide-react'
import type {Answers, Env, Conversation as Chat, Pass, Payment, Session, Setup} from '../shared/types'
import {Crest} from './Field'
import {blind, finish} from '../shared/tickets.mjs'
import {prepareAnswers,editableDraft} from './submission.mjs'
import {api, AppError, Button, Notice, Reply, copy, money, when, secret, saveJSON} from './ui'
import {inbox, readInbox, saveEntry, removeEntry, type Entry, type Pair, type Offer, type Hold} from './inbox'
import {TaskPreview} from './TaskPreview'
import {InboxStart} from './InboxStart'
import {WalletConnection, WalletCheck, canPair} from './WalletConnection'
import './participant.css'

type Props = {env:Env;parts:string[]}
type Pending = {title?:string; answers:Answers; request:string; state:Awaited<ReturnType<typeof blind>>['state']; publicKey:JsonWebKey; returnKey:string; reward:number; claimOpens?:number; expires:number}
type Draft = {draft:Answers;code:string}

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
  if(import.meta.env.MODE==='review' && (route==='claim'||route==='receipt'))
    return new URL('/treasury/#'+route+'/'+key,origin).href
  return new URL('/#'+route+'/'+key,origin).href
}
function AddressRules(){
  return <p>Use a testnet Unified Address (revision 0) starting with <b>utest1</b>. It must contain Orchard, optionally with Sapling, and no transparent receiver. The operator must enable external addresses for another wallet.</p>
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
    <button onClick={()=>{try {saveJSON('unpaired-'+name+'.json',{[name]:url});setState('download')}catch{setState('manual')}}}><Download/>Save file</button>
    {state==='download'&&<small role="status">Download requested. Check your files before leaving.</small>}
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
      // Bare keys have no issuer or role. Only import a complete, same-origin link.
      const key=new URL(link).hash.split('/')[1]
      if(typeof link!=='string' || !/^[\w-]{1,3000}$/.test(key || '') ||
         (route==='claim' ? !decode(key) : key.length!==43) ||
         new URL(link).href!==href(location.origin,route,key)) throw Error()
      location.replace('#'+route+'/'+key)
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

function useEntries(env:Env){
  const [snapshot,set]=useState(()=>readInbox(env))
  useEffect(()=>{
    function sync(){set(readInbox(env))}
    window.addEventListener('storage',sync)
    window.addEventListener('pageshow',sync)
    return ()=>{
      window.removeEventListener('storage',sync)
      window.removeEventListener('pageshow',sync)
    }
  },[env])
  return {...snapshot,refresh:()=>set(readInbox(env))}
}

function ClaimWindow({opens,expires}:{opens?:number;expires:number}){
  return <span className="up-window-dates">
    {opens===undefined?'Check Treasury for the opening time.':opens===0?'Claims open immediately.':'Claims open '+when(opens)+'.'} Claim by {when(expires)}.
  </span>
}

function PassLinks({pair,env}:{pair:Pair;env:Env}){
  return <div className="up-pair">
    <section className="up-blue">
      <a className="up-go" href={href(env.researchUrl,'pass',pair.returnKey)} target="_blank" rel="noopener noreferrer">
        <MessagesSquare/>Read the team’s reply <ArrowUpRight/>
      </a>
      <p>Reply or leave it here. Your reward stays the same.</p>
    </section>
    <section className="up-gold">
      <a className="up-go" href={href(env.treasuryUrl,'claim',pair.ticket)} target="_blank" rel="noopener noreferrer">
        <Coins/>Collect my reward <ArrowUpRight/>
      </a>
      <p><b>{money(pair.reward)}</b> {env.mode==='sandbox'?'simulated':'on testnet'}. Collect once.
        <ClaimWindow opens={pair.claimOpens} expires={pair.expires}/>
      </p>
    </section>
  </div>
}

function Backups({pair,env}:{pair:Pair;env:Env}){
  return <Help title="Separate backups">
    <p>Anyone with a copy can use it. Keep these apart, somewhere private.</p>
    <section>
      <h3>Conversation pass</h3>
      <p>Read your answers and send replies. No payment access.</p>
      <Keep url={href(env.researchUrl,'pass',pair.returnKey)} name="pass"/>
    </section>
    <section>
      <h3>Reward ticket</h3>
      <p>Collect once in Treasury. After claiming, keep your receipt instead.</p>
      <Keep url={href(env.treasuryUrl,'claim',pair.ticket)} name="claim"/>
    </section>
    <p>Only the ticket travels to Treasury. Waiting to claim can reduce timing clues.</p>
    <LinkSafety/>
  </Help>
}

function Success({pair,env,clear}:{pair:Pair;env:Env;clear:()=>void}){
  const {items,error:storageError,refresh}=useEntries(env)
  const saved=items.find(e=>e.kind==='study' && e.pair.returnKey===pair.returnKey && e.pair.ticket===pair.ticket)
  const [confirm,setConfirm]=useState(false)
  const [error,setError]=useState('')
  const title=useRef<HTMLHeadingElement>(null)
  const sampleStudy=env.mode==='sandbox'?decode(pair.ticket)?.policy:null
  useEffect(()=>{window.scrollTo(0,0);title.current?.focus({preventScroll:true})},[])
  return <div className="up-success">
    <h1 tabIndex={-1} ref={title}>Feedback sent</h1>
    {pair.title&&<p>{pair.title}</p>}
    <PassLinks pair={pair} env={env}/>
    <div className="up-device">
      {storageError&&<Notice kind="error">{storageError}</Notice>}
      {saved?<div role="status"><h2><ShieldCheck/> Saved on this device</h2>
        <p>Come back from <a href="#inbox">Private inbox</a> in this browser. Clearing site data removes both passes.</p>
      </div>:<>
        <h2>Come back later</h2>
        <p>On your own device, save both passes in this browser. Anyone using it can open them. Otherwise, they stay in this tab only.</p>
        <Button tone="soft" onClick={()=>{
          if(!saveEntry(env,{kind:'study',pair,id:secret(),savedAt:Date.now()})){
            setError('Couldn’t save on this device. Keep separate backups before leaving.')
            return
          }
          setError('')
          refresh()
        }}><Inbox/>Save to private inbox</Button>
      </>}
      <p>Lost passes can’t be reissued.</p>
      <Backups pair={pair} env={env}/>
      {error&&<Notice kind="error">{error}</Notice>}
      {confirm?<div className="stack">
        <p>This removes both passes from this tab{saved?' and your private inbox':''}. Keep separate backups first. Exit Treasury separately. Close other tabs and clear your history and downloads.</p>
        <div className="row"><Button tone="danger" onClick={()=>{
          if(saved&&!removeEntry(env,saved)){
            setError('Couldn’t clear your inbox. Clear this site’s data before leaving.')
            return
          }
          if(storageError)window.alert('Some local copies couldn’t be checked. Clear site data before leaving.')
          try{clear()}catch{setError('Clear this site’s data and close this tab before leaving.')}
        }}>Forget both links</Button>
        <Button tone="ghost" onClick={()=>setConfirm(false)}>Cancel</Button></div>
      </div>:<button className="link" onClick={()=>setConfirm(true)}><LogOut size={16}/>Shared device? Exit</button>}
    </div>
    {sampleStudy&&<a className="link" href={'#study/'+sampleStudy+'/results'} target="_blank" rel="noopener noreferrer">See results in Studio <ArrowUpRight size={16}/></a>}
  </div>
}

function forgetTab(key:string){
  sessionStorage.removeItem(key)
  if(sessionStorage.getItem(key)!==null)throw Error()
}

function clearTabCopies(env:Env,credential:{returnKey:string}|{receiptKey:string}){
  for(const key of Object.keys(sessionStorage)){
    if('returnKey' in credential){
      if(key.startsWith('up.join.'+env.mode+'.') && recall<Pair|Pending>(key)?.returnKey===credential.returnKey){
        forgetTab(key)
      }
    }else if(key.startsWith('up.claim.'+env.mode+'.') && recall<Hold>(key)?.receiptKey===credential.receiptKey){
      forgetTab(key)
    }
  }
}

function PrivateInbox({env}:{env:Env}){
  const research=env.role==='research'
  const {items,error:storageError,refresh}=useEntries(env)
  const [error,setError]=useState('')
  function remove(entry:Entry){
    const warning=entry.kind==='claim'?'You may lose the only way to retry or recover a receipt.':
      'If you have no backup, you may lose access permanently.'
    if(!window.confirm('Remove this entry from this browser? '+warning+' Other tabs, files and history are unchanged.'))return
    try{
      if(!removeEntry(env,entry))throw Error()
      clearTabCopies(env,entry.kind==='study'?entry.pair:entry.kind==='claim'?entry.hold:entry)
      setError('')
    }catch{
      setError('Couldn’t remove all copies. Clear site data and close this tab before leaving.')
    }
    refresh()
  }
  if(!items.length)return <InboxStart env={env} error={error||storageError}/>
  return <div className="up-success stack">
    <h1>{research?'Private inbox':'My receipts'}</h1>
    <p>Only saved in this browser. Clearing site data removes your copies.</p>
    {error&&<Notice kind="error">{error}</Notice>}
    {storageError&&<Notice kind="error">{storageError}</Notice>}
    {items.map(entry=><article className="up-device" key={entry.kind==='study'?entry.id:entry.kind==='claim'?entry.hold.receiptKey:entry.receiptKey}>
      <h2>{entry.kind==='study'?entry.pair.title||'Study':entry.kind==='claim'?entry.hold.offer.title:entry.title}</h2>
      <p>Saved {when(entry.savedAt)}</p>
      {entry.kind==='study'?<>
        <PassLinks env={env} pair={entry.pair}/>
        <Backups env={env} pair={entry.pair}/>
      </>:<div className="up-gold">
        {entry.kind==='claim'?<a href={'#claim/'+entry.raw} className="up-go">Resume claim <ArrowRight/></a>
          :<a href={'#receipt/'+entry.receiptKey} className="up-go">Open receipt <ArrowRight/></a>}
      </div>}
      <button className="link" onClick={()=>remove(entry)}>Remove from this device</button>
    </article>)}
    {research?<div className="row">
      <a className="link" href="#pass">Open a conversation pass</a>
      <a className="link" href={env.treasuryUrl+'/#inbox'} target="_blank" rel="noopener noreferrer">Tickets & receipts in Treasury <ArrowUpRight size={16}/></a>
    </div>:<div className="row">
      <a className="link" href="#claim">Open a reward ticket</a>
      <a className="link" href="#receipt">Open a saved receipt</a>
      <a className="link" href="#wallet">Connect a wallet</a>
    </div>}
  </div>
}

function Join({token,env}:{token:string;env:Env}){
  const key='up.join.'+env.mode+'.'+token
  const [saved,setSaved]=useState(()=>recall<Pending|Pair|Draft>(key))
  const action=useAction()
  const [blocked,setBlocked]=useState(false)
  const abandoned=useRef(false)
  useEffect(()=>{
    abandoned.current=false
    return ()=>{abandoned.current=true}
  },[])
  const interrupted=saved&&'request' in saved
  const exit=<button className="link up-study-exit" onClick={()=>{
    const warning=interrupted?
      'Your answers may already have been submitted. Clearing this request can permanently lose both your reward and your conversation pass.':
      'This permanently discards your draft and any unsent answers.'
    if(!window.confirm(warning+' Close other tabs and clear your history. Exit this study?'))return
    // A late network response must never recreate the discarded session.
    abandoned.current=true
    try{forgetTab(key)}catch{window.alert('Couldn’t clear this request. Clear site data and close this tab before leaving.')}
    location.replace('#join')
  }}><LogOut size={16}/>Shared device? Exit</button>
  function submit(pending:Pending){
    return action.act(async()=>{
      const {answers,request,state,publicKey,returnKey,reward,expires}=pending
      const response=await api<{reply:string}>('submit',{token,answers,request,returnKey}).catch(e=>{
        const draft=e instanceof AppError && editableDraft(pending,e.code)
        if(!draft) throw e
        if(abandoned.current)return null
        protect(key,draft)
        setSaved(draft)
        return null
      })
      if(!response) return
      const pub=await importKey(publicKey)
      const ticket=await finish(pub,state,response.reply)
      if(abandoned.current)return
      const encoded=btoa(JSON.stringify({policy:state.policy,ticket})).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
      const pair={title:pending.title,ticket:encoded,returnKey,reward,claimOpens:pending.claimOpens,expires}
      protect(key,pair)
      setSaved(pair)
    })
  }
  if(saved && 'ticket' in saved) return <Success pair={saved} env={env} clear={()=>{forgetTab(key);location.replace('#pass')}}/>
  if(saved && 'request' in saved) return <div className="up-narrow stack up-sheet up-box" role="status">
    <h1>{action.busy?'Sending feedback…':'Finish your submission'}</h1>
    <p>{action.busy?'Keep this tab open while we prepare your reward ticket.':'This tab holds your original request. Retry to recover both passes without sending a second response.'}</p>
    {action.alert}<Button busy={action.busy} onClick={()=>submit(saved)}>Resume submission</Button>
    {exit}
  </div>
  return <><Study token={token} env={env} blocked={blocked} draft={saved} start={pending=>{
    if(abandoned.current)return
    if(!protect(key,pending)) {setBlocked(true);return}
    setSaved(pending)
    void submit(pending)
  }}/><div className="up-survey">{exit}</div></>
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
      start({title:s.title,answers:prepareAnswers(answers),request,state,returnKey:secret(),publicKey:s.publicKey,reward:s.reward,claimOpens:s.claimOpens,expires:s.claimExpires})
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
  const unsafe=q?.type==='text'&&!!privateDetail(answers[q.id]??'')
  const change=(value:string)=>set(current=>({...current,[q.id]:value}))
  const seeded='example' in s&&s.example&&s.intro.includes('This is a text preview.')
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
      <h1 ref={heading} tabIndex={-1}>{seeded?'Payment preview':s.title}</h1>
      <p className="up-prose">{seeded?'No money will move. You won’t need a wallet.':s.intro}</p>
      <TaskPreview task={s.task}/>

      <p>Submit your answers to qualify for the reward. Replies{s.memoTest?' and the memo exercise':''} are optional.
        {s.claimOpens>0&&<ClaimWindow opens={s.claimOpens} expires={s.claimExpires}/>}
      </p>
      {sandbox&&<p className="up-sandbox-note"><b>Use fictional details.</b> Anyone with local sandbox access can view answers and payment records.</p>}
      {!sandbox&&<><p>Testnet funds have no cash value.</p><AddressRules/></>}
      <Button onClick={()=>go(0)}>Start study <ArrowRight/></Button>
      <Help title="Reward timing & privacy">
        <p>Researchers see your answers and replies. Only Treasury receives your payment address. You can leave before submitting.</p>
        {!s.claimOpens&&<p><ClaimWindow opens={s.claimOpens} expires={s.claimExpires}/></p>}
        <p>Your browser hides the ticket number during signing. Timing, small groups and network details can still give clues. A shared administrator may see both services. Leave out identifying details and consider claiming later.</p>
      </Help>
    </div>:<form className="up-questions" key={q.id} onSubmit={e=>{
      e.preventDefault()
      if(busy||missing||unsafe)return
      if(!last)go(index+1)
      else if(props.preview)props.close()
      else props.finish(answers)
    }}>
      {draft&&<Notice kind="error">Your response wasn’t accepted. {draft.code==='TOO_LARGE'?'Shorten your answers':'Check your answers'} and submit again.</Notice>}
      <Help title="Review task"><b>{s.title}</b><TaskPreview task={s.task}/></Help>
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
      {unsafe&&<PrivacyCheck value={answers[q.id]} replace={change}/>}
      {(last||q.type==='text')&&<p className="up-tip">{q.type==='text'&&'Leave out personal details. '}{last&&!props.preview&&'Your answers are final once submitted.'}</p>}
      {!props.preview&&props.feedback}
      <div className="row up-navigation">
        <Button tone="soft" aria-label="Previous" disabled={busy} onClick={()=>go(index-1)}><ArrowLeft/></Button>
        <Button type="submit" busy={busy} disabled={missing||unsafe}>{last?(props.preview?'Finish preview':'Submit feedback'):'Continue'} <ArrowRight/></Button>
      </div>
    </form>}
  </div>
}

function Original({chat}:{chat:Chat}){
  const answered=chat.questions.filter(q=>chat.answers[q.id]?.trim())
  const first=answered.find(q=>q.type==='text')??answered[0]
  const answer=first&&chat.answers[first.id]
  return <aside className="up-original">
    <h2>{chat.title}</h2>
    {answer?<div>
      <p>Your original answer</p>
      <p className="up-observation up-prose">{answer.length>240?answer.slice(0,240)+'…':answer}</p>
    </div>:<p>You skipped the optional questions.</p>}
    <Help title="Task and original answers">
      <TaskPreview task={chat.task}/>
      {chat.questions.map(q=><div key={q.id}>
        <b>{q.prompt}</b>
        <p className="up-prose">{q===first&&answer.length<=240?'Shown above':chat.answers[q.id]?.trim()?chat.answers[q.id]:'Skipped'}</p>
      </div>)}
    </Help>
  </aside>
}

function Conversation({returnKey,env}:{returnKey:string;env:Env}){
  const query=useRead(()=>api<Chat>('conversation',{returnKey}),()=>true)
  const [text,set]=useState('')
  const action=useAction()
  const chat=query.data
  const history=useRef<HTMLOListElement>(null)
  const follow=useRef(true)
  useLayoutEffect(()=>{
    const list=history.current
    if(list&&follow.current)list.scrollTop=list.scrollHeight
  },[chat?.messages.length])
  const exit=<button className="link" onClick={()=>{
    const {items,error}=readInbox(env)
    const saved=items.filter(entry=>entry.kind==='study'&&entry.pair.returnKey===returnKey)
    const warning=saved.length?
      'Remove this study from your private inbox? This removes BOTH passes. Without separate backups you may permanently lose your conversation and reward.':
      'Clear this conversation and any matching reward ticket from this tab? Without backups you may permanently lose access to both.'
    if(!window.confirm(warning+' Unsent text will be lost. Exit the original study and Treasury separately. Close other tabs and clear your history.'))return
    const removed=saved.map(entry=>removeEntry(env,entry))
    try{
      clearTabCopies(env,{returnKey})
      if(error||removed.includes(false))throw Error()
    }catch{window.alert('Couldn’t verify removal of all copies. Clear site data and close this tab before leaving.')}
    location.replace('#pass')
  }}><LogOut size={16}/>Shared device? Exit</button>
  if(!chat) return <div className="up-narrow stack">{query.alert}{exit}</div>
  const last=chat.messages.at(-1)
  const pending=last?.from==='researcher' && (!last.decision || last.question)
  function respond(message:{text:string}|{declined:true;after:number}){
    void action.act(async()=>{
      const updated=await api<Chat>('respond',{returnKey,...message})
      follow.current=true
      query.update(updated)
      if('text' in message)set('')
    })
  }
  return <div className="up-dialogue">
    <Original chat={chat}/>
    <section className="up-box up-thread">
      <div className="between"><h1>Private replies</h1>
        <button className="link" onClick={query.refresh}><RefreshCw size={16}/>Refresh</button>
      </div>
      {query.alert}
      {!chat.messages.length && <p>No replies yet. You can add a note or come back later.</p>}
      <ol ref={history} className="ui-thread" aria-live="polite" onScroll={e=>{
        const el=e.currentTarget
        follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<30
      }}>{chat.messages.map((m,i)=>
        <li className={'ui-message'+(m.from==='participant'?' ui-sent':'')} key={i}>
          <b>{m.from==='participant'?'You':m.decision==='changed'?'What the team changed':m.decision==='kept'?'Why the team kept it':'Research team'}</b>
          <p className="up-prose">{m.text}</p>
          {m.question&&<p className="up-prose up-followup">{m.question}</p>}
        </li>)}
      </ol>
      {action.alert}
      <Reply heading={pending?'Reply if you like':'Add a clarification'} label="Message" placeholder="Leave out identifying details" value={text} set={set} busy={action.busy}
        send={()=>respond({text:text.trim()})}/>
      <div className="between">
        <p>Your reward is independent of replies.</p>
        {pending&&<button className="link" disabled={action.busy}
          onClick={()=>respond({declined:true,after:chat.messages.length})}>Decline question</button>}
      </div>
      <Help title="Keep a conversation pass">
        <p>Anyone with this pass can read your answers and send replies. It can’t collect your reward. Lost passes can’t be replaced.</p>
        <Keep url={href(env.researchUrl,'pass',returnKey)} name="pass"/>
        <LinkSafety/>
      </Help>
      <div className="between">
        <a className="link" href="#inbox"><Inbox size={17}/>Private inbox</a>
        {exit}
      </div>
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
  return <Redeem pass={pass} env={env} raw={raw}/>
}
function Redeem({pass,env,raw}:{pass:Pass;env:Env;raw:string}){
  const key='up.claim.'+env.mode+'.'+pass.ticket.message
  const [hold,setHold]=useState(()=>{
    const saved=inbox(env).find(e=>e.kind==='claim'&&e.raw===raw)
    return saved?.kind==='claim'?saved.hold:recall<Hold>(key)
  })
  const [persist,setPersist]=useState(false)
  const [address,set]=useState(hold?.address??'')
  const [review,confirm]=useState(!!hold)
  const [blocked,block]=useState('')
  const [now,time]=useState(Date.now)
  const sandbox=env.mode==='sandbox'
  const {data:s,alert}=useRead(()=>hold?Promise.resolve(hold.offer):api<Offer>('inspect',{pass}))
  const action=useAction()
  useEffect(()=>{
    if(!s || hold || now>=s.claimExpires) return
    const timer=setTimeout(()=>time(Date.now()),Math.min(30000,(now<s.claimOpens?s.claimOpens:s.claimExpires)-now+1))
    return ()=>clearTimeout(timer)
  },[s,now,hold])
  if(!s) return <div className="up-narrow stack up-sheet up-box"><h1>Reward ticket</h1>{alert}<a className="link" href="#receipt">Open a saved receipt</a><a className="link" href="#inbox">My receipts</a></div>
  const locked=now<s.claimOpens || now>=s.claimExpires
  return <div className="up-layout up-form">
    <Credential title="Reward ticket">
      <strong className="up-sum">{money(s.reward)}</strong>
      <h3>{s.title}</h3>
      <p>{sandbox?'Simulated payment':'Zcash testnet'}<ClaimWindow opens={s.claimOpens} expires={s.claimExpires}/></p>
    </Credential>
    <div className="up-sheet up-box up-claim">
      <h1>{hold?'Resume claim':locked?'Claim window':review?'Check destination':'Claim your reward'}</h1>
      {locked&&!hold?<p>{now<s.claimOpens?'Keep your ticket and return when claims open.':'The deadline to claim has passed.'}</p>:<>
        <p>{hold?'Retry the original request to recover your receipt. This won’t create another payment.':review?'This uses your ticket once. You can’t change the destination after claiming.':'Only Treasury receives your address. Your feedback and conversation pass stay with Research.'}</p>
        {review?<div className="up-address">{address.trim()}</div>:<>
          {sandbox?<div className="up-demo-choice">
            <p>This sandbox only accepts its own simulated wallets. No coins will move.</p>
            {address?<div className="up-wallet-ready">
              <b><Check size={18}/> Simulated wallet ready</b>
              <span>{address.slice(0,14)}…{address.slice(-8)}</span>
              <button className="link" disabled={action.busy} onClick={()=>set('')}>Disconnect</button>
            </div>:<Button tone="soft" busy={action.busy} onClick={()=>action.act(async()=>set((await api<{address:string}>('demoWallet')).address))}><Wallet/>Use a simulated wallet</Button>}
            {canPair(env)&&<a className="link" href="#wallet" target="_blank" rel="noreferrer noopener">Check a Zcash testnet wallet <ArrowUpRight size={16}/></a>}
          </div>:<>
            <WalletConnection env={env} onAddress={set}/>
            <label className="field">Shielded testnet address<textarea className="ui-write" autoComplete="off" spellCheck={false} rows={3} maxLength={2048} value={address} onChange={e=>set(e.target.value)}/></label>
            <AddressRules/>
            <p>Never enter a seed phrase or private key.</p>
          </>}
        </>}
        {action.alert}
        {review&&!hold&&<div className="stack up-choice">
          <label><input type="checkbox" checked={persist} onChange={e=>setPersist(e.target.checked)}/>Remember this claim on my device</label>
          <p>{persist?'This browser keeps your address until your receipt opens. Anyone here can resume the claim or open My receipts.':'Keep this tab open until you save your receipt. A used ticket can’t recover a lost receipt.'}</p>
        </div>}
        {blocked&&<Notice kind="error">{blocked}</Notice>}
        {review?<div className="row">
          <Button tone="sun" busy={action.busy} onClick={()=>action.act(async()=>{
            const h=hold??{address:address.trim(),receiptKey:secret(),offer:s}
            if(!protect(key,h)){
              block('Allow tab storage for recovery. No request was sent.')
              return
            }
            if(!hold&&persist&&!saveEntry(env,{kind:'claim',raw,hold:h,savedAt:Date.now()})){
              forgetTab(key)
              block('Couldn’t save on this device. No request was sent. Uncheck the box to continue in this tab only.')
              return
            }
            block('')
            setHold(h)
            try{
              await api('redeem',{pass,address:h.address,receiptKey:h.receiptKey})
              // Keep the exact request for recovery until the receipt itself loads.
              location.replace('#receipt/'+h.receiptKey)
            }catch(e){
              if(e instanceof AppError && ['BAD_INPUT','INVALID_ADDRESS','RECEIPT_USED','LOCKED','EXPIRED','USED'].includes(e.code)){
                const failed=inbox(env).find(item=>item.kind==='claim'&&item.hold.receiptKey===h.receiptKey)
                if(failed&&!removeEntry(env,failed))block('Couldn’t remove this claim. Clear site data before leaving.')
                setHold(undefined);confirm(false);time(Date.now())
                try{forgetTab(key)}catch{block('Couldn’t clear this tab. Close it before leaving.')}
              }
              throw e
            }
          })}>{hold?'Resume claim':'Claim '+money(s.reward)} <ArrowRight/></Button>
          {!hold&&<Button tone="ghost" onClick={()=>confirm(false)}>Edit address</Button>}
        </div>:<Button tone="sun" disabled={!address.trim()||action.busy} onClick={()=>confirm(true)}>Review claim <ArrowRight/></Button>}
      </>}
      {!action.busy&&<button className="link" onClick={()=>{
        if(hold&&!window.confirm('If you leave now without a saved claim, you may lose your receipt. Remove recovery from this tab and this device?'))return
        try{
          if(hold){
            const saved=inbox(env).find(e=>e.kind==='claim'&&e.hold.receiptKey===hold.receiptKey)
            if(saved&&!removeEntry(env,saved))throw Error()
            forgetTab(key)
          }
          location.replace('#claim')
        }catch{window.alert('Clear site data and history before leaving this device.')}
      }}><LogOut size={16}/>Leave Treasury</button>}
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
  const {items,error:storageError,refresh}=useEntries(env)
  const [failed,setFailed]=useState(false)
  const saved=items.find(entry=>entry.kind==='receipt'&&entry.receiptKey===receiptKey)
  function rememberReceipt(title:string){
    setFailed(!saveEntry(env,{kind:'receipt',receiptKey,title,savedAt:Date.now()}))
    refresh()
  }
  useEffect(()=>{
    if(!p) return
    if(inbox(env).some(e=>e.kind==='claim'&&e.hold.receiptKey===receiptKey))rememberReceipt(p.title)
    try{clearTabCopies(env,{receiptKey})}catch{ /* The receipt URL still works without session storage. */ }
  },[p?.id])
  const sandbox=env.mode==='sandbox'
  const [phrase,set]=useState('')
  const [memoText,show]=useState('')
  const action=useAction()
  const exit=<button className="link" onClick={()=>{
    if(!window.confirm('Remove the receipt from this tab and device? Keep a private backup first. Close all study and payment tabs, then clear your history and downloads.'))return
    try{
      const entry=inbox(env).find(e=>e.kind==='claim'?e.hold.receiptKey===receiptKey:e.kind==='receipt'&&e.receiptKey===receiptKey)
      if(entry&&!removeEntry(env,entry))throw Error()
      clearTabCopies(env,{receiptKey})
      if(storageError)throw Error()
    }catch{window.alert('Clear site data and close this tab before leaving.')}
    location.replace('#receipt')
  }}><LogOut size={16}/>Shared device? Exit</button>
  if(!p)return <div className="up-narrow stack">{query.alert}{exit}</div>
  const paymentDetails=<div className="up-details">
          <p>Destination <code>{p.address}</code></p>
          {p.txid&&<p>{sandbox?'Simulated transaction':'Transaction'} <code>{p.txid}</code></p>}
          {p.height!=null&&<p>Block height <b>{p.height}</b></p>}
        </div>
  const done=p.state==='confirmed'
  return <div className="up-layout up-form">
    <Credential title="Payment receipt">
      <strong className="up-sum">{money(p.amount)}</strong>
      <h3>{p.title}</h3>
      <p>{sandbox?'Simulated funds':'Zcash testnet'} · Keep this link private. Anyone with it can see payment details.</p>
      {saved?<a href="#inbox" className="link"><Inbox size={16}/>Saved in My receipts</a>:
        <Button tone="soft" onClick={()=>rememberReceipt(p.title)}>Save receipt on this device</Button>}
      {storageError&&<Notice kind="error">{storageError}</Notice>}
      {failed&&<Notice kind="error">Couldn’t save your receipt. Keep a copy before leaving.</Notice>}
      <Keep url={href(env.treasuryUrl,'receipt',receiptKey)} name="receipt"/>
      {exit}
    </Credential>
    <div className="stack">
      <section className="up-sheet up-box up-record">
        <div className={'up-state '+(done?'up-paid':'')} role="status">{done?<Check/>:<Clock3/>}<h1>{labels[p.state]}</h1></div>
        {query.alert}
        {p.issue&&<Notice kind="error">{p.issue}</Notice>}
        {p.state==='queued'&&<p>Your ticket was accepted. Treasury will review your payment. {saved?'Return to My receipts on this device.':'Save the receipt to return later.'}</p>}
        {done?<div className="up-complete">
          <p>{sandbox?'Simulated wallet':'Testnet destination'} · …{p.address.slice(-8)}</p>
          <details><summary>Payment details</summary>{paymentDetails}</details>
        </div>:paymentDetails}
        <div className="between">
          <button className="link" onClick={query.refresh}><RefreshCw size={15}/> Refresh status</button>
          {sandbox && !done && <a className="link" href={'#treasury/review/'+p.id} target="_blank" rel="noreferrer noopener">Review this payment in Treasury <ArrowUpRight size={15}/></a>}
        </div>
      </section>
      {done&&p.memoTest&&(p.acknowledged?<Notice kind="success">Phrase confirmed. Thank you for testing the memo.</Notice>:<section className="up-sheet up-box up-phrase">
        <h2>Did you find the memo?</h2>
        <p>{sandbox?'Simulation complete.':'Testnet transfer confirmed.'} You can optionally enter the phrase from your payment memo.</p>
        {sandbox && (memoText?<div className="up-inbox"><b>Simulated wallet inbox</b><p className="up-prose">{memoText}</p></div>:<Button busy={action.busy} tone="soft" onClick={()=>action.act(async()=>{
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
      <Help title="Keep your receipt private">
        <p>Anyone using this browser can open saved receipts. Save a private backup before clearing browser data. Lost receipts can’t be reissued.</p>
        <LinkSafety/>
      </Help>
    </div>
  </div>
}
export default function Participant({env,parts}:Props){
  const [route,key]=parts
  if(route==='wallet'&&env.role==='treasury')return <div className="up-main"><WalletCheck env={env}/></div>
  if(route==='inbox')return <div className="up-main"><PrivateInbox env={env}/></div>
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
