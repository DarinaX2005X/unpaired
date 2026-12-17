import { useState } from 'react'
import { ArrowRight, ArrowUpRight, ChevronDown, CornerDownLeft, ReceiptText, Copy } from 'lucide-react'
import type { Env, Evidence, EvidenceReceipt } from '../shared/types'
import { api, Button, copy, Modal } from './ui'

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
      <text x="18" y="255" fontSize={reward?25:21} fontWeight="710" letterSpacing="-.8">{reward?'Reward ticket':'Conversation pass'}</text>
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

// Print two counter-running sets of fine lines on the entire sheet. Offset each
// impression across the cylinder so the loops tighten and then open back up.
function Plate(){
  const impression=(row:number,reverse:boolean)=>{
    const points=range(181).map(i=>{
      const x=i*8
      const t=reverse?1440-x:x
      const y=row*3.6
      const arc=57*Math.sin(t/162+y/156)+23*Math.cos(t/82-y/113)
      const turn=16*Math.sin(t/37+y/23)+9*Math.cos(t/57-y/27)
      return (i?'L':'M')+x+' '+(y+arc+turn).toFixed(1)
    })
    return points.join('')
  }
  return <svg className="up-plate" viewBox="0 0 1440 540" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="press-ink">
        <stop stopColor="#434e97"/><stop offset=".38" stopColor="#60669d" stopOpacity=".42"/>
        <stop offset=".64" stopColor="#b88142" stopOpacity=".48"/><stop offset="1" stopColor="#966014"/>
      </linearGradient>
    </defs>
    <g fill="none" stroke="url(#press-ink)" strokeWidth=".8" opacity=".52">
      {range(216).map(i=><path key={i} d={impression(i-33,false)}/>)}
    </g>
    <g fill="none" stroke="white" strokeWidth=".8" opacity=".85">
      {range(216).map(i=><path key={i} d={impression(i-33,true)}/>)}
    </g>
  </svg>
}

function Paper({reward=false}:{reward?:boolean}){
  const [back,setBack]=useState(false)
  const title=reward?'Reward ticket':'Conversation pass'
  return <button className={'up-stage-paper '+(reward?'up-pay':'up-talk')} aria-pressed={back} aria-describedby={back?'up-side-'+Number(reward):undefined} aria-label={'Turn over '+title.toLowerCase()}
    onClick={()=>setBack(!back)}
    onPointerMove={e=>{
      if(e.pointerType!=='mouse'||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return
      const box=e.currentTarget.getBoundingClientRect()
      e.currentTarget.style.setProperty('--pitch',(0.5-(e.clientY-box.top)/box.height)*21+'deg')
      e.currentTarget.style.setProperty('--yaw',((e.clientX-box.left)/box.width-0.5)*21+'deg')
    }}>
    <span className="up-lift"><span className="up-flip">
      <span className="up-front" aria-hidden="true"><Print reward={reward}/></span>
      <span className="up-back" id={'up-side-'+Number(reward)} aria-hidden={!back}>
        <strong>{title}</strong>
        <span>{reward?'Claim a reward without sharing your answers.':'Reply privately without giving a wallet address.'}</span>
        <CornerDownLeft aria-hidden="true"/>
      </span>
    </span></span>
  </button>
}

function Stationery({kind}:{kind:'folder'|'letter'|'ledger'}){
  return <svg aria-hidden="true" viewBox="0 0 360 106" className="up-stock" preserveAspectRatio="none">
    <path fill="var(--shade)" d={kind==='folder'?'M1 106V21Q1 12 12 12H116Q122 12 129 20L145 37H348Q359 37 359 46V106Z':
      kind==='letter'?'M1 106V69Q1 60 14 56L164 9Q180 4 196 9L346 56Q359 60 359 69V106Z':
      'M1 106V47Q1 37 11 37H349Q359 37 359 47V106Z'}/>
    {kind==='folder'&&<path d="M17 25H92M17 30H68" stroke="#536243" strokeWidth="2"/>}
    <g className="up-insert">
      <g transform={kind==='letter'?'translate(56 21) rotate(-4 124 45)':kind==='ledger'?'translate(30 12) rotate(4 140 45)':'translate(54 29) rotate(-4 140 45)'}>
        <rect y="6" width="264" height="96" rx="3" fill="#d6d0bd" transform="rotate(6 130 44)"/>
        <rect width="264" height="100" rx="3" fill="#fffdf4" stroke="#4c42252b"/>
        {kind==='folder'?<g fill="#293c27">
          <path d="M15 14H94V18H15ZM15 24H132V26H15ZM15 31H103V33H15Z"/>
          {[14,22,28,21,14,25,32,37].map((h,i)=><rect key={i} x={166+i*10} y={45-h} width="6" height={h} opacity=".72"/>)}
        </g>:kind==='letter'?<g>
          <path d="M15 16H63M15 24H97M15 32H87" stroke="#525887" strokeWidth="2"/>
          <path d="M116 20h82m-82 6h82m-82 6h82" stroke="#525887" opacity=".4" strokeWidth="1.5"/>
          <path d="M209 9H251V45H209Z" fill="#a6b5fe" stroke="#fffdf4" strokeWidth="4" strokeDasharray="3 3"/>
          <path d="M220 18L227 16L226 28Q226 32 230 32L228 38Q219 36 220 29ZM234 16L241 18L240 29Q239 36 231 38L233 31Z" fill="#282c53"/>
        </g>:<g fill="none" stroke="#71491a">
          <circle cx="35" cy="34" r="22"/><circle cx="35" cy="34" r="19" strokeDasharray="1 2" strokeWidth="3"/>
          <path d="M26 24H44L26 44H44M35 19V24M35 44V49" strokeWidth="4"/>
          {range(5).map(i=><path key={i} d={'M72 '+(13+i*9)+'H245'} opacity=".6"/>)}
          <path d="M160 13V60M206 13V60" opacity=".6"/>
        </g>}
      </g>
    </g>
    <path fill="var(--face)" stroke="#00000018" d={kind==='letter'?'M1 106V65Q1 57 13 60L153 96Q180 103 207 96L347 60Q359 57 359 65V106':
      kind==='ledger'?'M1 106V72Q1 62 11 62H349Q359 62 359 72V106':
      'M1 106V67Q1 58 10 58H134Q141 58 148 65L155 72H350Q359 72 359 81V106'}/>
    {kind==='ledger'&&<path d="M0 81H360" stroke="var(--shade)" strokeWidth="2" strokeDasharray="5 4"/>}
  </svg>
}
function TestReceipt({receipt:r}:{receipt:EvidenceReceipt}){
  const [status,setStatus] = useState('')
  const title = r.scope==='application'?'Unpaired study payout':'Standalone wallet test'
  async function copyId(){
    try {await copy(r.txid);setStatus('Copied')}
    catch {setStatus('Select the ID above to copy it manually.')}
  }
  return <section className="up-stage-record">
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
      <div className="up-press"><Plate/></div>
      <div className="up-stage">
        <div className="up-copy">
          <h1>Unpaired</h1>
        <p>Pay people for feedback without asking for names. Private conversations stay separate from shielded Zcash payments.</p>
        <div className="row">
          <Button onClick={()=>location.hash=studio}>{sample||env.admin?'Open research studio':'Operator sign in'}<ArrowRight/></Button>
          <Button tone="soft" onClick={()=>location.hash=sample?'#try':'#pass'}>{sample?'Try as a participant':'Return with a pass'}</Button>
        </div>
      </div>
      <Paper/><Paper reward/>
      </div>
    </section>
    <section className="up-access" aria-label="Who sees what">
      <a className="up-folder" href={studio}>
        <Stationery kind="folder"/>
        <span>Research studio<ArrowRight/></span>
        <p>Write questions and invite participants.</p>
      </a>
      <a className="up-letter" href={sample?'#try':'#pass'}>
        <Stationery kind="letter"/>
        <span>Participant<ArrowRight/></span>
        <p>{sample?'Try a study and claim a simulated reward.':'Use your conversation pass to read and reply to messages.'}</p>
      </a>
      <a className="up-ledger" href={treasury} target="_blank" rel="noopener noreferrer">
        <Stationery kind="ledger"/>
        <span>Treasury<ArrowUpRight/></span>
        <p>Review claims and track payments.</p>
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



