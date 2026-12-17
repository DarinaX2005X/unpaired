import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, Copy, Download, RefreshCw, Wallet } from 'lucide-react'
import type { Env, Fund, Payment, PaymentState, Treasury as Ledger } from '../shared/types'
import { api, Button, copy, Empty, Intro, Modal, money, Notice, saveJSON, when } from './ui'
import './treasury.css'

const labels: Record<PaymentState, string> = {
  queued: 'Queued', processing: 'Processing', review: 'Needs review',
  submitted: 'Submitted', failed: 'Unsent', confirmed: 'Confirmed'
}

const shortAddress = (address: string) =>
  address.length > 16 ? address.slice(0, 8) + '…' + address.slice(-6) : address
const message = (err: unknown) => err instanceof Error ? err.message : 'Could not reach the treasury.'

function Seal() {
  return <svg className="tr-seal" viewBox="-110 -110 220 220" fill="none" stroke="currentColor" aria-hidden>
    {Array.from({length: 54}, (_, i) =>
      <g key={i} transform={`rotate(${i * 360 / 54})`}>
        <ellipse cy="-65" ry="41" rx="16" strokeWidth=".7"/>
        <ellipse cy="-61" ry="34" rx="27" strokeWidth=".65"/>
        <path d="M0 -104v-5M0 -54v5" strokeWidth="1.2"/>
      </g>
    )}
    <circle r="48" strokeWidth="1.7"/>
    <circle r="45"/>
    <circle r="41" strokeDasharray="1 2"/>
    <path d="M-19 -18H15L-15 18H19M0 -18V-29M0 18V29" strokeWidth="9"/>
  </svg>
}

function Budget({ledger, funds}: {ledger: Ledger, funds: Fund[]}) {
  const ceiling = funds.reduce((n,f) => n + f.reward * f.capacity, 0)
  const confirmed = funds.reduce((n,f) => n + f.reward * f.confirmed, 0)
  const pending = funds.reduce((n,f) => n + f.reward * (f.claimed - f.confirmed), 0)
  const balance = ledger.balance == null ? 'Unavailable' : money(ledger.balance)
  return <section className="tr-note" aria-label="Study budget and wallet">
    <div className="tr-limit">
      <span>Reward budget</span>
      <strong className={money(ceiling).length > 12 ? 'tr-long' : ''}>{money(ceiling)}</strong>
      <div className="tr-split">
        <span>Confirmed <b>{money(confirmed)}</b></span>
        <span>Pending <b>{money(pending)}</b></span>
      </div>
    </div>
    <Seal/>
    <div className="tr-wallet">
      <span className="row"><Wallet size={19}/>{ledger.mode === 'sandbox' ? 'Simulated' : 'Testnet'} wallet</span>
      <strong className={balance.length > 12 ? 'tr-long' : ''}>{balance}</strong>
      <p>Shared across all studies. Budgets exclude fees.</p>
    </div>
  </section>
}

function Reference({title, value}: {title:string, value:string}) {
  const [result, setResult] = useState('')
  return <div className="tr-ref">
    <div className="between"><b>{title}</b>
      <button type="button" aria-label={`Copy ${title.toLowerCase()}`} className="link row"
        onClick={async () => {
          try { await copy(value); setResult('Copied') }
          catch { setResult('Select the text to copy') }
        }}>
        {result === 'Copied' ? <Check size={15}/> : <Copy size={15}/>}
        <span aria-live="polite">{result || 'Copy'}</span>
      </button>
    </div>
    <code>{value}</code>
  </div>
}

function PaymentDetails({p, demo, example, busy, blocked, error, outcome, act, close}: {
  p:Payment, demo:boolean, example:boolean, busy:boolean, blocked:boolean, error:string,
  outcome:string,
  act:(verb:'approve'|'reconcile')=>void, close:()=>void
}) {
  const send = p.state === 'queued' || p.state === 'failed'
  const lookup = p.state === 'review' || p.state === 'submitted'
  return <Modal title={send ? 'Review payment' : 'Payment details'} onClose={close}>
    <div className="tr-detail stack">
      <div className={'tr-slip tr-slip-' + p.state}>
        <Seal/>
        <b>{demo ? 'Simulated transfer' : 'Zcash Testnet'}</b>
        <div className="between">
          <strong>{money(p.amount)}</strong>
          <span className={'tr-stamp tr-' + p.state}>{labels[p.state]}</span>
        </div>
        <p>{p.title} {example && <span className="chip">Example</span>}</p>
      </div>
      <Reference title={demo ? 'Simulated destination' : 'Testnet destination'} value={p.address}/>
      <Reference title="Payment ID" value={p.id}/>
      {p.txid && <Reference title={demo ? 'Simulated transaction' : 'Transaction ID'} value={p.txid}/>}
      {p.height != null && <p className="between tr-block">{demo ? 'Simulated block' : 'Block height'} <b>{p.height.toLocaleString('en')}</b></p>}
      {p.issue && <Notice kind="error">{p.issue}</Notice>}
      {outcome && lookup && <p role="status" className="tr-result">{outcome}</p>}
      {send && <p>{demo ? 'Approval simulates a transfer. No funds move.' :
        'Approval sends testnet funds to this address. You cannot reverse a transfer.'}
        {p.memoTest && ' The wallet will include an optional memo phrase.'}</p>}
      {lookup && <p>{p.state === 'review' ? 'Reconcile with the wallet to resolve the uncertain outcome.' :
        'The wallet has submitted this payment. Check for a block confirmation.'} This check cannot send another payment.</p>}
      {p.state === 'processing' && <Notice>The wallet is working. This view updates automatically. If the service restarts, reconcile any interrupted payment here.</Notice>}
      {p.state === 'confirmed' && <p role="status">{demo ?
        'Simulation complete. Return to the participant’s receipt tab and choose “Refresh status”.' :
        'Payment confirmed. The participant can check their receipt.'}
        {p.memoTest && (p.acknowledged ? ' Memo acknowledged.' : demo ?
          ' Choose “Open simulated wallet inbox” to try the optional memo exercise.' : ' Memo acknowledgement is optional.')}</p>}
      {error && <Notice kind="error">{error}</Notice>}
      <div className="tr-actions row">
        <Button tone="soft" onClick={close}>{p.state === 'confirmed' ? 'Done' : 'Close'}</Button>
        {(send || lookup) && <Button busy={busy} disabled={blocked || busy} onClick={()=>act(send ? 'approve' : 'reconcile')}>
          {send ? <ArrowUpRight/> : <RefreshCw/>}
          {send ? (p.state === 'failed' ? 'Retry payment' : demo ? 'Approve simulation' : 'Approve payment')
            : p.state === 'review' ? 'Reconcile payment' : 'Check confirmation'}
        </Button>}
      </div>
    </div>
  </Modal>
}

function FundCard({fund:f, demo}: {fund:Fund, demo:boolean}) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function download() {
    setBusy(true)
    setErr('')
    try {
      const report = await api<{fund:Fund,payments:Payment[]}>('finance', {id:f.id})
      const mode = demo ? 'sandbox' : 'testnet'
      saveJSON(`unpaired-${mode}-finance-${f.id}.json`, {mode, ...report})
    } catch (e) { setErr(message(e)) }
    finally { setBusy(false) }
  }
  const rate = f.confirmed && f.memoTest ? (100 * f.acknowledged / f.confirmed).toLocaleString('en', {maximumFractionDigits:1}) + '%' : '—'
  return <article className="tr-fund">
    <div className="tr-terms">
      <h3>{f.title} {f.example && <span className="chip">Example</span>}</h3>
      <p>{f.capacity} × {money(f.reward)} · Budget <b>{money(f.capacity*f.reward)}</b></p>
      <p>{f.closed && 'Enrollment closed. '}Claims {f.claimOpens > Date.now() ? 'open ' + when(f.claimOpens) + ' and ' : ''}
        {f.claimExpires > Date.now() ? 'close' : 'closed'} {when(f.claimExpires)}</p>
      <Button tone="ghost" busy={busy} onClick={download}><Download/>Finance JSON</Button>
      {err && <Notice kind="error">{err}</Notice>}
    </div>
    <dl className="tr-bars">
      {(['claimed','submitted','confirmed'] as const).map(key=><div key={key}>
        <dt>{key === 'claimed' ? 'Claimed' : key === 'submitted' ? 'Submitted' : 'Confirmed'}</dt>
        <dd>
          <svg aria-hidden width="100%" height="14">
            <rect width="100%" height="14" fill="#edebe3"/>
            <rect width={100 * f[key] / f.capacity + '%'} height="14" fill={key==='confirmed' ? '#64904a' : key==='claimed' ? '#edc22e' : '#828fce'}/>
            {f.capacity <= 30 && Array.from({length:f.capacity-1},(_,i)=>
              <rect key={i} x={100*(i+1)/f.capacity+'%'} width="2" height="14" fill="var(--white)"/>)}
          </svg>
          <b>{f[key]} <span>/ {f.capacity}</span></b>
        </dd>
      </div>)}
    </dl>
    <div className="tr-memo">
      <b>Memo returns</b>
      <strong>{f.memoTest ? rate : 'Off'}</strong>
      {f.memoTest && <p>{f.confirmed ? `${f.acknowledged} of ${f.confirmed} confirmed` : 'No confirmed payments'}</p>}
    </div>
  </article>
}

export default function Treasury({env}: {env:Env, parts:string[]}) {
  const [ledger, setLedger] = useState<Ledger>()
  const [fundId, setFundId] = useState('')
  const [paid, setPaid] = useState(false)
  const [selected, setSelected] = useState('')
  const [working, setWorking] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [syncError, setSyncError] = useState('')
  const [outcome, setOutcome] = useState('')
  const [issue, setIssue] = useState('')
  const operation = useRef('')
  const request = useRef(0)
  const fetching = useRef(false)
  const demo = env.mode === 'sandbox'

  const refresh = useCallback(async (manual=false) => {
    if (operation.current || fetching.current) return
    const version = ++request.current
    fetching.current = true
    setRefreshing(manual)
    try {
      const snapshot = await api<Ledger>('treasury')
      if (version !== request.current) return
      if (snapshot.mode !== env.mode) throw Error('Wallet mode changed. Reload this page.')
      setLedger(snapshot)
      setSyncError('')
    } catch (err) {
      if (version === request.current) setSyncError(message(err))
    } finally {
      if (version === request.current) {
        fetching.current = false
        setRefreshing(false)
      }
    }
  }, [env.mode])

  useEffect(() => {
    const poll = () => { if (!document.hidden) void refresh() }
    void refresh()
    const timer = window.setInterval(poll, demo ? 5000 : 15000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
      request.current++
      fetching.current = false
    }
  }, [demo, refresh])

  async function act(verb:'approve'|'reconcile') {
    if (!selected || operation.current || syncError) return
    const id = selected
    operation.current = id
    request.current++
    fetching.current = false
    setRefreshing(false)
    setWorking(id)
    setOutcome('')
    setIssue('')
    try {
      const p = await api<Payment>(verb, {id})
      setLedger(old => old && {...old, payments:old.payments.map(item=>item.id === id ? p : item)})
      setOutcome(p.state === 'submitted' && verb === 'reconcile'
        ? 'Still waiting for confirmation. Check again later.'
        : `Payment …${id.slice(-6)} · ${labels[p.state]}`)
    } catch (err) {
      setIssue(message(err) + ' Check the latest payment status before taking further action.')
      setSyncError('Refreshing payment status…')
    } finally {
      operation.current = ''
      setWorking('')
      void refresh()
    }
  }

  const funds = ledger?.funds.filter(f=>!fundId || f.id === fundId) ?? []
  const examples = new Set(funds.filter(f=>f.example).map(f=>f.id))
  const payments = ledger?.payments.filter(p=>!fundId || p.policy === fundId) ?? []
  const pending = payments.filter(p=>p.state !== 'confirmed')
  const visible = paid ? payments.filter(p=>p.state === 'confirmed') : pending
  const detail = payments.find(p=>p.id === selected)
  const filter = funds.find(f=>f.id===fundId)
  const filterName = filter ? (filter.example ? 'Example · ' : '') + filter.title : 'All studies'
  const stale = syncError && (ledger ? 'Showing the last known status. ' : '') + syncError
  return <div className="tr-page">
    <Intro title="Private treasury" actions={<div className="row tr-tools">
      <div className="tr-filter">
        <select aria-label="Filter by study" title={filterName} value={fundId} onChange={e=>{setFundId(e.target.value); setPaid(false); setOutcome(''); setIssue('')}}>
          <option value="">All studies</option>
          {ledger?.funds.map(f=><option key={f.id} value={f.id}>{f.example ? 'Example · ' : ''}{f.title} · {f.id.slice(-6)}</option>)}
        </select>
        <div aria-hidden="true"><span>{filterName}</span>{filter && <span>· {filter.id.slice(-6)}</span>}</div>
      </div>
      <Button tone="ghost" busy={refreshing} disabled={!!working} onClick={()=>refresh(true)}><RefreshCw/>Refresh</Button>
    </div>}>
      {demo ? 'Simulated payments only. No funds move.' : 'Shielded testnet payments only.'}
    </Intro>
    {stale && <Notice kind="error">{stale}</Notice>}
    {!ledger && !stale && <p role="status">Loading payments…</p>}
    {ledger && <>
      <Budget ledger={ledger} funds={funds}/>
      <section className="tr-queue">
        <div className="between tr-heading">
          <h2>Payments</h2>
          <div className="tr-switch">
            <button aria-pressed={!paid} onClick={()=>setPaid(false)}>Open <span>{pending.length}</span></button>
            <button aria-pressed={paid} onClick={()=>setPaid(true)}>Confirmed <span>{payments.length-pending.length}</span></button>
          </div>
        </div>
        {!detail && (working || issue || outcome) && <Notice kind={issue ? 'error' : 'info'}>{working ? 'Waiting for the wallet…' : issue || outcome}</Notice>}
        {!visible.length ? <Empty title={paid ? 'No confirmed payments' : !payments.length ? 'No claims yet' : payments.length === 1 ? 'Payment confirmed' : 'All payments confirmed'}>
          {paid ? 'Check submitted payments in Open for confirmations.' : !payments.length
            ? 'Redeeming a reward ticket adds a payment here for approval.'
            : 'Select Confirmed to see transaction IDs and block heights.'}
        </Empty> : <ul>
          <li className="tr-columns" aria-hidden="true">
            <span>Study &amp; payment</span><span>Destination</span><span>Amount</span><span>Status</span>
          </li>
          {visible.map(p=><li key={p.id}>
            <div className="tr-study"><b>{p.title}</b> {examples.has(p.policy) && <span className="chip">Example</span>}
              <p className="muted">Payment …{p.id.slice(-6)}</p></div>
            <code>{shortAddress(p.address)}</code>
            <b className="tr-amount">{money(p.amount)}</b>
            <span className={'tr-stamp tr-' + p.state}>{labels[p.state]}</span>
            <Button tone={['queued','failed','review'].includes(p.state) ? 'ink' : 'soft'} disabled={!!working}
              onClick={()=>{setSelected(p.id);setIssue('');setOutcome('')}}>
              {p.state === 'submitted' ? 'Check' : p.state === 'confirmed' || p.state === 'processing' ? 'View' : 'Review'}
              <ArrowUpRight/>
            </Button>
          </li>)}
        </ul>}
      </section>
      <section className="stack tr-studies">
        <div className="between tr-heading">
          <h2>Study funds</h2>
          {!!funds.length && <details>
            <summary>Reading the report</summary>
            <p>Each bar uses the full study capacity. Submitted includes confirmed payments. Memo returns show how many confirmed payments received an optional acknowledgement. A missing reply tells us nothing about delivery.</p>
            <p>Keep finance files private. They include transaction IDs and mask destination addresses.</p>
          </details>}
        </div>
        {funds.length ? <>
          {funds.map(f=><FundCard key={f.id} fund={f} demo={demo}/>)}
        </> : <Empty title="No study funds yet">Publish a study in Research Studio to set its reward budget.</Empty>}
      </section>
      {detail && <PaymentDetails p={detail} demo={demo} example={examples.has(detail.policy)} outcome={outcome}
        busy={working === selected} blocked={!!stale} error={issue || stale} act={act} close={()=>setSelected('')}/>}
    </>}
  </div>
}

