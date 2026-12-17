import { useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, NotebookPen, MessagesSquare, Wallet, ReceiptText, Copy } from 'lucide-react'
import type { Env, Evidence, EvidenceReceipt } from '../shared/types'
import { api, Button, copy, Modal } from './ui'
import '@fontsource-variable/newsreader/wght-italic.css'
import './home.css'

const shape = 'M10 0H230Q240 0 240 10V264a12 12 0 0 0 0 24V342Q240 352 230 352H10Q0 352 0 342V288a12 12 0 0 0 0-24V10Q0 0 10 0Z'
const range = (count:number) => Array.from({length:count},(_,i)=>i)

function Print({reward=false}:{reward?:boolean}){
  const k = reward?'gold':'iris'
  const paper = reward?'#ffda41':'#afbeff'
  const ink = reward?'#241f13':'#171830'
  return <svg viewBox="0 0 240 352" className={'up-print up-'+k} fill={ink}>
    <defs>
      <mask id={k+'Cut'}>
        <path d={shape} fill="white"/>
        {range(25).map(i=><circle key={i} cx={24+i*8} cy="276" r="1.7" fill="black"/>)}
        {range(3).map(i=><circle key={i} cx={191+i*12} cy="30" r="3.2" fill="black"/>)}
      </mask>
      <linearGradient id={k+'Fold'} x1="0" y1="0" x2=".96" y2=".48">
        <stop stopColor="white" stopOpacity=".27"/>
        <stop offset=".34" stopColor="white" stopOpacity=".04"/>
        <stop offset=".49" stopColor="#6d4200" stopOpacity=".075"/>
        <stop offset=".5" stopColor="white" stopOpacity=".17"/>
        <stop offset=".65" stopColor="white" stopOpacity="0"/>
        <stop offset="1" stopColor="#8d5500" stopOpacity=".08"/>
      </linearGradient>
      <filter id={k+'Grain'} x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency=".82" numOctaves="3" stitchTiles="stitch"/>
        <feColorMatrix type="saturate" values="0"/>
      </filter>
    </defs>
    <g mask={'url(#'+k+'Cut)'}>
      <path d={shape} fill={paper}/>
      <path d="M0 276H240V352H0Z" fill="white" opacity=".15"/>
      <g stroke={ink} strokeWidth=".62" opacity=".54" fill="none">
        {range(34).map(i=><path key={i} d={reward?
          `M-4 ${72+i*3.6} C67 ${232-i*6.4} 150 ${12+i*7.7} 246 ${116+i*2.7}`:
          `M-4 ${102+i*3.2} C54 ${12+i*7} 177 ${255-i*6.7} 246 ${62+i*3.65}`}/>)}
      </g>
      <path d="M18 51H222M18 219H222" stroke={ink} opacity=".56"/>
      <g transform="translate(15 16) scale(.68)">
        <path d="M7 9 16 7 15 21Q14 26 19 26L17 34Q5 33 6 21ZM25 6 34 8 33 21Q32 32 20 34L22 26Q24 25 24 21Z"/>
      </g>
      <text x="43" y="35" fontWeight="750" fontSize="16" letterSpacing="-.7">Unpaired</text>
      {reward?
        <g transform="translate(120 135)">
          <circle r="70" fill={paper} stroke={ink} strokeWidth="1.2"/>
          <circle r="65"/>
          <circle r="59" stroke={paper} strokeDasharray="1 3" strokeWidth="4"/>
          <path fill={paper} d="M-8-45H8V-34H32V-22L-8 18H32V34H8V45H-8V34H-32V22L8-18H-32V-34H-8Z"/>
        </g>:
        <g transform="translate(39 72)" stroke={paper} strokeWidth="4.5" strokeLinejoin="round">
          <path d="M49 66C49 34 77 21 105 21C140 21 162 42 162 68Q162 92 141 104L149 127L118 113C79 119 49 95 49 66Z"/>
          <path d="M-1 47C-1 16 27-2 60-2C95-2 121 18 121 47C121 78 90 98 48 94L13 111L22 84Q-1 69-1 47Z"/>
          {[33,60,87].map(x=><circle key={x} cx={x} cy="47" r="8.8" fill={paper} stroke="none"/>)}
        </g>}
      <text x="18" y="255" fontSize={reward?26:22} fontWeight="750" letterSpacing="-1.1">{reward?'Reward ticket':'Conversation pass'}</text>
      <g transform="translate(18 296)">
        {range(50).map(i=><rect key={i} x={i*3.12} width={[1,2.3,.8,1,1.8,.75,2,2.5,1.4,1.8,.7][(i*i+3*i+Math.floor(i/3))%11]} height="36"/>)}
      </g>
      <text x="222" y="328" fontSize="34" fontWeight="660" letterSpacing="-1.6" textAnchor="end">{reward?'02':'01'}</text>
      <path d={shape} fill={'url(#'+k+'Fold)'} stroke="white" strokeOpacity=".5" strokeWidth="2"/>
      <path d="M0 275H240" stroke={ink} strokeOpacity=".12"/>
      <path d="M0 278H240" stroke="white" strokeOpacity=".35"/>
      <rect width="240" height="352" filter={'url(#'+k+'Grain)'} opacity=".24" style={{mixBlendMode:'multiply'}}/>
    </g>
  </svg>
}

function Pair(){
  const [split,setSplit] = useState(false)
  return <button className="up-pair" aria-label="Separate the conversation pass and reward ticket" aria-pressed={split}
    onClick={()=>setSplit(!split)}>
    <span aria-hidden="true"><Print/><Print reward/></span>
  </button>
}

function TestReceipt({receipt:r}:{receipt:EvidenceReceipt}){
  const [status,setStatus] = useState('')
  const title = r.scope==='application'?'Unpaired study payout':'Standalone wallet test'
  async function copyId(){
    try {await copy(r.txid);setStatus('Copied')}
    catch {setStatus('Select the ID above to copy it manually.')}
  }
  return <section className="up-record">
    <h3>{title}</h3>
    <p>{r.network} · Block {r.height}</p>
    {r.consensusBranchId&&<p>Consensus branch ID <code>{r.consensusBranchId}</code></p>}
    <code className="up-transaction">{r.txid}</code>
    <div className="row">
      <button className="up-copy-id" aria-label={'Copy transaction ID for '+title} onClick={copyId}><Copy size={15}/>Copy transaction ID</button>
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
    <button className="up-evidence" aria-haspopup="dialog" onClick={show}><ReceiptText size={18}/>View testnet evidence</button>
    {open&&<Modal title="Testnet evidence" onClose={()=>setOpen(false)}>
      {failed?<p role="alert">Couldn’t load the records. <button className="link" onClick={show}>Retry</button></p>
        :!records?<p role="status">Loading recorded transactions…</p>
        :!records.receipts.length?<p role="status">No testnet receipts are available in this build.</p>
        :<div className="up-proof">
          <p>These are recorded tests, separate from sandbox activity. You can check the transaction ID and block on a public testnet node. The shielded recipient, amount and memo require wallet access.</p>
          {records.receipts.map(r=><TestReceipt key={r.txid} receipt={r}/>)}
        </div>}
    </Modal>}
  </>
}

export default function Home({env}:{env:Env,parts:string[]}){
  const sample = env.mode==='sandbox'
  const studio = env.admin||sample?'#studio':'#admin'
  const treasury = env.treasuryUrl+'/#treasury'
  return <div className="up-home">
    <section className="up-intro">
      <div className="up-copy">
        <h1>Pay for feedback<br/>without collecting<br/><em>names.</em></h1>
        <p>Run a study with private follow-ups and keep shielded Zcash payments separate from answers.</p>
        <div className="row">
          <Button onClick={()=>location.hash=studio}>{sample||env.admin?'Open research studio':'Operator sign in'}<ArrowRight/></Button>
          <Button tone="soft" onClick={()=>location.hash=sample?'#try':'#pass'}>{sample?'Try as a participant':'Return with a pass'}</Button>
        </div>
      </div>
      <Pair/>
    </section>
    <section className="up-access" aria-label="Who sees what">
      <a href={studio}>
        <span><NotebookPen/>Researcher<ArrowRight/></span>
        <p>Read answers and ask follow-up questions without seeing wallet addresses.</p>
      </a>
      <a href={sample?'#try':'#pass'}>
        <span><MessagesSquare/>Participant<ArrowRight/></span>
        <p>Keep a pass to return to the conversation and a separate ticket to claim a reward.</p>
      </a>
      <a href={treasury} target="_blank" rel="noopener noreferrer">
        <span><Wallet/>Treasury<ArrowUpRight/></span>
        <p>Verify tickets and pay shielded addresses without seeing answers or messages.</p>
      </a>
    </section>
    <div className="up-notes">
    <details className="up-boundary">
      <summary>How does the separation work?<ChevronDown size={18}/></summary>
      <div>
        <p>When you submit, your browser hides the ticket number before the research service signs it. Your browser then removes that disguise. The treasury can check the signature and reject a second claim without receiving your invitation or conversation pass.</p>
        <p>Both services know the study and reward amount. Timing, small groups, assigned invitations or details in your answers could still identify you. Leave out personal details and keep both passes private.</p>
        {sample&&<p>This sandbox simulates payments and lets you switch roles. Use fictional answers only.</p>}
      </div>
    </details>
    <TestEvidence/>
    </div>
  </div>
}
