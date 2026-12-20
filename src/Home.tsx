import {useEffect, useRef, useState, type ReactNode} from 'react'
import type {Env, Evidence, EvidenceReceipt} from '../shared/types'
import {api, copy, Modal} from './ui'
import {plates, ticketArt} from './homeArt'

import './home.css'

const symbols = {
  external:'M6 18L18 6M8 6h10v10',
  next:'M9 6l6 6-6 6',
  down:'M6 9l6 6 6-6',
  flip:'M17 18a8 8 0 1 1 2-9m.5-5v6H14',
  receipt:'M6 3h12v18l-3-2-3 2-3-2-3 2ZM9 8h6M9 12h6',
  copy:'M9 9h10v10H9ZM5 15V5h10',
}
function Icon({name,size=20}:{name:keyof typeof symbols,size?:number}){
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.95"
    strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={symbols[name]}/></svg>
}

function Mark(){
  return <svg viewBox="0 0 79 78" className="ld-u" fill="currentColor" aria-hidden="true">
    <path d="M2 1H18V42Q18 60 38.5 61L34.5 76.5Q2 74 2 43Z"/><path d="M61 1H77V43Q77 75 40 77L44.5 61Q61 58 61 42Z"/>
  </svg>
}
function Word(){
  return <span className="ld-word"><Mark/><span className="ld-sr">U</span>npaired</span>
}
function Plate({art,className}:{art:keyof typeof plates,className?:string}){
  return <figure className={className} dangerouslySetInnerHTML={{__html:plates[art]}}/>
}

// Two counter-running sets of fine lines printed across the cover. The press is
// drawn once at a fixed size and stretched, so resizing never redraws it.
function Press(){
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const canvas = ref.current
    const g = canvas?.getContext('2d')
    if(!canvas||!g) return
    canvas.width = 2160; canvas.height = 810
    g.scale(1.5,1.5); g.lineWidth = .8
    const ink = g.createLinearGradient(0,0,1440,0)
    ink.addColorStop(0,'#434e97'); ink.addColorStop(.38,'#60669d6b')
    ink.addColorStop(.64,'#b881427a'); ink.addColorStop(1,'#966014')
    for(let reverse=0;reverse<2;reverse++){
      g.strokeStyle = reverse?'white':ink; g.globalAlpha = reverse?.85:.52
      for(let row=-33;row<183;row++){
        g.beginPath()
        for(let x=0;x<=1440;x+=8){
          const t = reverse?1440-x:x, y = row*3.6
          const arc = 57*Math.sin(t/162+y/156)+23*Math.cos(t/82-y/113)
          const turn = 16*Math.sin(t/37+y/23)+9*Math.cos(t/57-y/27)
          g.lineTo(x,y+arc+turn)
        }
        g.stroke()
      }
    }
  },[])
  return <div className="ld-press"><canvas ref={ref} aria-hidden="true"/></div>
}

function Ticket({gold=false}:{gold?:boolean}){
  const [back,setBack] = useState(false)
  const tilt = useRef<HTMLSpanElement>(null)
  const title = gold?'Reward ticket':'Conversation pass'
  const id = gold?'ld-gold-back':'ld-blue-back'
  const art = ticketArt(gold)
  const lean = (x:number,y:number)=>{
    tilt.current?.style.setProperty('--x',String(x))
    tilt.current?.style.setProperty('--y',String(y))
  }
  return <button type="button" className={'ld-ticket '+(gold?'ld-gold':'ld-blue')} aria-label={'Turn over '+title.toLowerCase()}
    aria-pressed={back} aria-describedby={back?id:undefined} onClick={()=>setBack(!back)}
    onPointerMove={e=>{
      if(e.pointerType!=='mouse'||matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const box = e.currentTarget.getBoundingClientRect()
      lean((e.clientX-box.left)/box.width-.5,(e.clientY-box.top)/box.height-.5)
    }}
    onPointerLeave={()=>lean(0,0)}>
    <span className="ld-tilt" ref={tilt}><span className="ld-flipper">
      <span className="ld-face">
        <span className="ld-signature"><Word/><Icon name="flip"/></span>
        <span className="ld-engraving" dangerouslySetInnerHTML={{__html:art}}/>
        <span className="ld-stub">{title}</span>
      </span>
      <span className="ld-face ld-verso">
        <span className="ld-signature"><Word/><Icon name="flip"/></span>
        <span className="ld-back-copy" id={id}>{gold
          ?'Treasury sees the payment details. Your answers stay with the researcher.'
          :'The researcher sees your answers and can reply. Your payment address stays with Treasury.'}</span>
        <span className="ld-stub">{title}</span>
      </span>
    </span></span>
  </button>
}

const sections = [
  ['ld-about','About'],
  ['ld-workspaces','Workspaces'],
  ['ld-zcash','Zcash'],
  ['ld-questions','Questions'],
] as const
type Section = typeof sections[number][0]

// The app routes on location.hash, so in-page navigation scrolls instead of changing the hash.
function goTo(id:Section|'ld-top'){
  const target = document.getElementById(id)
  if(!target) return
  target.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})
  const heading = target.querySelector<HTMLElement>('h1,h2')
  if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true})}
}
function SectionLinks({after}:{after?:()=>void}){
  return <>{sections.map(([id,label])=><button type="button" key={id} onClick={()=>{after?.();goTo(id)}}>{label}</button>)}</>
}

function Header({env}:{env:Env}){
  const menu = useRef<HTMLDetailsElement>(null)
  const close = ()=>{if(menu.current) menu.current.open=false}
  useEffect(()=>{
    const outside = (e:PointerEvent)=>{if(menu.current&&!menu.current.contains(e.target as Node)) close()}
    document.addEventListener('pointerdown',outside)
    return ()=>document.removeEventListener('pointerdown',outside)
  },[])
  return <header className="ld-top">
    <div className="ld-bar">
      <a href="#home" onClick={()=>goTo('ld-top')} className="ld-home-link" aria-label="Unpaired home"><Word/></a>
      <nav aria-label="About Unpaired" className="ld-main-links"><SectionLinks/></nav>
      <details className="ld-little-links" ref={menu} onKeyDown={e=>{
        if(e.key==='Escape'&&menu.current?.open){close();menu.current.querySelector('summary')?.focus()}
      }}>
        <summary>Explore <Icon name="down" size={17}/></summary>
        <nav aria-label="Explore Unpaired"><SectionLinks after={close}/></nav>
      </details>
      <span className="ld-mode">{env.mode==='sandbox'
        ?<><strong>{import.meta.env.MODE==='review'?'Browser demo':'Sandbox'}</strong><span>Simulated rewards</span></>
        :<><strong>Zcash testnet</strong><span>Test coins only</span></>}</span>
    </div>
  </header>
}

function TestReceipt({receipt:r}:{receipt:EvidenceReceipt}){
  const [status,setStatus] = useState('')
  const title = r.scope==='application'?'Unpaired study payout':'Standalone wallet test'
  async function copyId(){
    try {await copy(r.txid);setStatus('Copied')}
    catch {setStatus('Select the ID above to copy it manually.')}
  }
  return <section className="ld-record">
    <h3>{title}</h3>
    <p>{r.network} · Block {r.height}</p>
    {r.consensusBranchId&&<p>Consensus branch ID <code>{r.consensusBranchId}</code></p>}
    <code className="ld-transaction">{r.txid}</code>
    <div className="ld-record-actions">
      <button type="button" aria-label={'Copy transaction ID for '+title} onClick={copyId}><Icon name="copy" size={16}/>Copy transaction ID</button>
      <span role="status">{status}</span>
    </div>
    <p>{r.receiverMemoMatched?'The receiving wallet decrypted the expected memo.':'A matching memo was not verified.'}
      {r.scope==='wallet'?' This test ran outside Unpaired.':r.acknowledged?' Unpaired also recorded the memo acknowledgement.':''}</p>
  </section>
}

function TestEvidence(){
  const [open,setOpen] = useState(false)
  const [records,setRecords] = useState<Evidence>()
  const [failed,setFailed] = useState(false)
  async function show(){
    setOpen(true)
    setFailed(false)
    setRecords(undefined)
    try {setRecords(await api<Evidence>('evidence'))}
    catch {setFailed(true)}
  }
  return <>
    <button type="button" className="ld-plain ld-evidence" aria-haspopup="dialog" onClick={show}><Icon name="receipt"/>View testnet evidence</button>
    {open&&<Modal title="Testnet evidence" onClose={()=>setOpen(false)}>
      {failed?<p role="alert">Couldn’t load the records. <button className="link" onClick={show}>Retry</button></p>
        :!records?<p role="status">Loading recorded transactions…</p>
        :!records.receipts.length?<p role="status">No testnet receipts are available in this build.</p>
        :<div className="ld-proof">
          <p>These are recorded tests, separate from sandbox activity. You can check the transaction ID and block on a public testnet node. The shielded recipient, amount and memo require wallet access.</p>
          {records.receipts.map(r=><TestReceipt key={r.txid} receipt={r}/>)}
        </div>}
    </Modal>}
  </>
}

const questions:[string,ReactNode][] = [
  ['Do I need a wallet to take part?','You can take part without connecting a wallet. The sandbox uses a simulated wallet. On Zcash testnet, use Noir Wallet, a local TAZ receiver or a supported shielded address in Treasury. Test coins (TAZ) have no monetary value.'],
  ['What if I can’t finish the task?','Tell the researcher where you stopped, answer the required questions and submit your feedback. Everyone who submits gets the same reward, whatever they said. Replying to later messages is optional.'],
  ['Can I collect the reward later?','Yes, during the claim window for your study. Keep your reward ticket until you claim, then save the separate receipt to check the payment. Treasury still needs to approve your claim.'],
  ['Could someone connect my answers to me?','Yes. A named invitation, details in your replies, a small group or the time of a claim can give you away. A shared device, network logs or the administrator running both services could also connect the records. Researchers can reduce the risk by shuffling invitations and opening claims together.'],
  ['What if I lose a pass?','Check the private inbox in the browser you used, or open your saved file. Clearing browser data can erase your only copy. There’s no account reset. Anyone with a conversation pass can read your original answers and reply. Anyone with an unclaimed ticket can use it.'],
  ['Do I have to find a memo in my wallet?','No. Some studies offer an extra exercise after payment. You can look for a phrase in the wallet memo and enter it on your receipt. The researcher sees a count of matches. Skipping the exercise doesn’t change the reward.'],
]
const reading = [
  ['Zero-knowledge proofs','https://z.cash/learn/what-are-zk-snarks/'],
  ['Shielded payment privacy','https://z.cash/learn/is-zcash-traceable/'],
  ['Blind signatures (RFC 9474)','https://www.rfc-editor.org/rfc/rfc9474.html'],
]

export default function Home({env}:{env:Env,parts:string[]}){
  const sandbox = env.mode==='sandbox'
  const review = import.meta.env.MODE==='review'
  const studio = env.admin||sandbox?'#studio':'#admin'
  const studioLabel = env.admin||sandbox?'Open Research Studio':'Sign in to Research Studio'
  const treasury = env.treasuryUrl+'/#treasury'
  const outside = {target:'_blank',rel:'noopener noreferrer'}
  return <div className="ld-home">
    <section className="ld-intro" id="ld-top">
      <Press/>
      <Header env={env}/>
      <div className="ld-centerpiece">
        <div className="ld-copy">
          <h1><span>Find out where</span> <span>your users get stuck</span></h1>
          <p>Unpaired helps product teams run paid usability studies. Invite people to try a task, ask follow-up questions in private and test the changes with new participants.</p>
          <div className="ld-actions">
            {review?<><a className="ld-btn ld-lg ld-ink" href="#roles">Who sees what?</a>
              <a className="ld-btn ld-lg" href={studio}>{studioLabel}</a></>:<>
              <a className="ld-btn ld-lg ld-ink" href={studio}>{studioLabel}</a>
              {sandbox?<a className="ld-btn ld-lg" href="#try">Try as a participant</a>
                :<a className="ld-btn ld-lg" href="#inbox">Private inbox</a>}</>}
          </div>
          {sandbox&&<div className="ld-return ld-demo-links">
            {review&&<a className="ld-plain" href="#try">Try as a participant</a>}
            <a className="ld-plain" href="#inbox">Open my private inbox</a>
          </div>}
          {import.meta.env.MODE==='review'&&<small style={{fontSize:15,lineHeight:1.4,maxWidth:410,textAlign:'center'}}>Demo data stays in this browser. Use fictional answers and open invitations in another tab here.</small>}
        </div>
        <div className="ld-objects"><Ticket/><Ticket gold/></div>
      </div>
      <button type="button" className="ld-plain ld-jump" onClick={()=>goTo('ld-about')}>Explore Unpaired <Icon name="down" size={18}/></button>
    </section>

    <div className="ld-story">
      <section className="ld-about" id="ld-about">
        <div className="ld-spread ld-twins">
          <div className="ld-narrative">
            <h2>What is Unpaired?</h2>
            <p className="ld-lead">A survey can tell you how many people got stuck. With Unpaired you can ask each person what happened, even if they never gave you a name or email.</p>
            <p>A café tests a lunch menu. A customer says ordering took too long. In a private reply, the owner learns that the pickup time was hard to find. The café moves it next to the price and asks a new group to try the menu.</p>
            <p>You bring the participants. Everyone who submits qualifies for the same reward, even if they give a low score or never reply.</p>
          </div>
          <Plate art="cafe" className="ld-cafe"/>
        </div>
      </section>

      <section className="ld-rooms ld-spread" id="ld-workspaces">
        <h2>Three workspaces for one study</h2>
        <article className="ld-folder">
          <span className="ld-tab-back"/>
          <div className="ld-cover">
            <div className="ld-narrative">
              <h3>Research Studio</h3>
              <p>Write your questions, set the reward and send each participant a single-use invitation as a link or QR code.</p>
              <p>Read the answers and ask about anything unclear in a private thread. After you change something, compare the next round with the last one to see whether it helped. Download a counts-only summary or keep a private report with the original answers.</p>
              <a className="ld-btn ld-ink" href={studio}>{studioLabel}</a>
            </div>
            <Plate art="studio"/>
          </div>
        </article>
        <div className="ld-pair">
          <article>
            <Plate art="participant"/>
            <div className="ld-narrative">
              <h3>Participant</h3>
              <p>Open the invitation on a phone without an account, an email address or a social login. Keep a private inbox on your own device or take separate recovery files with you. Your conversation pass opens your answers and the team’s reply. Only the reward ticket can start a claim.</p>
              <p>You can claim first, come back to the conversation later or never reply at all. The reward stays the same.</p>
              <div className="ld-links">
                {sandbox&&<a className="ld-plain" href="#try">Try as a participant <Icon name="next" size={19}/></a>}
                <a className="ld-plain" href="#inbox">Private inbox <Icon name="next" size={19}/></a>
              </div>
            </div>
          </article>
          <article>
            <Plate art="treasury"/>
            <div className="ld-narrative">
              <h3>Private Treasury</h3>
              <p>Check each reward ticket, see the payment address and fixed amount, approve the shielded transfer and follow it until the network confirms it. A ticket is paid only once.</p>
              <p>Treasury doesn’t show answers or messages, and Research Studio doesn’t show payment addresses.</p>
              <div className="ld-links">
                <a className="ld-plain" href={treasury} {...outside}>Open Private Treasury <Icon name="external" size={17}/><span className="ld-sr">, opens a new tab</span></a>
              </div>
            </div>
          </article>
        </div>
      </section>

      <section className="ld-zcash" id="ld-zcash">
        <div className="ld-spread ld-twins">
          <Plate art="zcash"/>
          <div className="ld-narrative">
            <h2>What does Zcash keep private?</h2>
            <p className="ld-lead">The network can check that a fully shielded payment follows the rules. A zero-knowledge proof lets it do this without showing the public either address or the amount.</p>
            <p>Encryption protects the memo. The transaction itself, its timing and the network fee remain public.</p>
            <h3>How the reward ticket works</h3>
            <p>Answers never go on the blockchain. Before Research Studio signs your reward ticket, your browser hides its random number, so the ticket number doesn’t appear beside your answers. Treasury checks that blind signature and accepts each ticket only once.</p>
            <p>{sandbox?'This sandbox simulates rewards. No funds move.':'Unpaired uses Zcash testnet. Test coins have no monetary value.'} Payments need Treasury approval and confirmation.</p>
            <TestEvidence/>
          </div>
        </div>
      </section>

      <section className="ld-questions ld-spread" id="ld-questions">
        <h2>Before you take part</h2>
        <div className="ld-asks">
          {questions.map(([q,a],i)=><details key={q} open={i===0}>
            <summary>{q}<Icon name="down"/></summary>
            <p>{a}</p>
          </details>)}
        </div>
      </section>

      <section className="ld-closing">
        <div className="ld-spread">
          <div>
            <h2>Plan your next study</h2>
            <p>Choose what you want to learn and set the same test reward for everyone before you send the first invitation.</p>
          </div>
          <a className="ld-btn ld-lg ld-ink" href={studio}>{studioLabel}</a>
        </div>
      </section>
    </div>

    <footer className="ld-end">
      <div className="ld-spread ld-footer">
        <div className="ld-footer-home">
          <a href="#home" onClick={()=>goTo('ld-top')} className="ld-home-link" aria-label="Unpaired home"><Word/></a>
          <p>Private studies with follow-up questions and shielded rewards on Zcash testnet</p>
          <button type="button" className="ld-plain ld-top-link" onClick={()=>goTo('ld-top')}>Back to top <Icon name="down" size={16}/></button>
        </div>
        <nav aria-label="Sections"><h3>About Unpaired</h3><SectionLinks/></nav>
        <nav aria-label="Workspaces"><h3>Open a workspace</h3>
          {review&&<a href="#roles">Who sees what?</a>}
          <a href={studio}>Research Studio</a>
          {sandbox&&<a href="#try">Try as a participant</a>}
          <a href="#inbox">Private inbox</a>
          <a href={treasury} {...outside}>Private Treasury <Icon name="external" size={15}/><span className="ld-sr">, opens a new tab</span></a>
        </nav>
        <nav aria-label="Further reading"><h3>Further reading</h3>
          {reading.map(([label,url])=><a key={url} href={url} {...outside}>{label} <Icon name="external" size={15}/><span className="ld-sr">, opens a new tab</span></a>)}
        </nav>
      </div>
    </footer>
  </div>
}
