import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, ChevronDown, CircleAlert, CircleSlash, Copy, Download, RefreshCw, Wallet } from 'lucide-react'
import type { Env, Fund, Payment, PaymentState, Treasury as Ledger } from '../shared/types'
import { api, Button, copy, Empty, Intro, Modal, money, Notice, saveJSON, when } from './ui'
import {useViewTask} from './Results'
import './treasury.css'

const labels: Record<PaymentState, string> = {
  queued: 'Queued', processing: 'Processing', review: 'Needs review',
  submitted: 'Submitted', failed: 'Unsent', confirmed: 'Confirmed'
}

const shortAddress = (address: string) =>
  address.length > 16 ? address.slice(0, 8) + '…' + address.slice(-6) : address
const message = (err: unknown) => err instanceof Error ? err.message : 'Could not reach the treasury.'
const share = (n: number, of: number) => of > 0 ? Math.min(100, 100 * n / of) + '%' : '0%'

// Turned guilloche rosette, engraved into the ticket and the payment slip.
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

// The state is a word beside the amount. The two states that need a person also carry an icon.
function State({state}: {state: PaymentState}) {
  const Icon = state === 'review' ? CircleAlert : state === 'failed' ? CircleSlash : state === 'confirmed' ? Check : null
  return <span className={'tr-state tr-' + state}>{Icon && <Icon aria-hidden/>}{labels[state]}</span>
}

function Budget({ledger, funds}: {ledger: Ledger, funds: Fund[]}) {
  const ceiling = funds.reduce((n,f) => n + f.reward * f.capacity, 0)
  const confirmed = funds.reduce((n,f) => n + f.reward * f.confirmed, 0)
  const pending = funds.reduce((n,f) => n + f.reward * (f.claimed - f.confirmed), 0)
  const open = funds.reduce((n,f) => n + f.reward * Math.max(0, f.capacity - f.claimed), 0)
  const balance = ledger.balance == null ? 'Unavailable' : money(ledger.balance)
  const sandbox = ledger.mode === 'sandbox'
  return <div className="tr-ticket">
    <section className="tr-note" aria-label="Study budget and wallet">
      <div className="tr-limit">
        <span className="tr-caption">{sandbox ? 'Simulated reward budget' : 'Testnet reward budget'}</span>
        <strong className={money(ceiling).length > 12 ? 'tr-long' : ''}>{money(ceiling)}</strong>
        <dl className="tr-split">
          <div><dt>Confirmed</dt><dd>{money(confirmed)}</dd></div>
          <div><dt>Pending</dt><dd>{money(pending)}</dd></div>
          <div><dt>Unclaimed</dt><dd>{money(open)}</dd></div>
        </dl>
      </div>
      <Seal/>
      <div className="tr-wallet">
        <span className="tr-caption"><Wallet aria-hidden/>{sandbox ? 'Simulated' : 'Testnet'} wallet</span>
        <strong className={balance.length > 12 ? 'tr-long' : ''}>{balance}</strong>
        <p>Shared across all studies. {sandbox?'No fees in simulation.':'Allow 2,000 zats per payment plus at least 1 zat of change.'}</p>
      </div>
    </section>
  </div>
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
        <b>{demo ? 'Simulated transfer' : 'Zcash testnet transfer'}</b>
        <strong>{money(p.amount)}</strong>
        <p>{p.title} {example && <span className="chip">Example</span>}</p>
        <span className={'tr-stamp tr-' + p.state}>{labels[p.state]}</span>
      </div>
      <Reference title={demo ? 'Simulated destination' : 'Testnet destination'} value={p.address}/>
      <Reference title="Payment ID" value={p.id}/>
      {p.txid && <Reference title={demo ? 'Simulated transaction' : 'Transaction ID'} value={p.txid}/>}
      {p.height != null && <p className="between tr-block">{demo ? 'Simulated block' : 'Block height'} <b>{p.height.toLocaleString('en')}</b></p>}
      {p.issue && <Notice kind="error">{p.issue}</Notice>}
      {outcome && lookup && <p role="status" className="tr-result">{outcome}</p>}
      {send && <p>{demo ? 'Approval simulates a transfer. No funds move.' :
        'Approval sends testnet coins to this address. Allow a 2,000 zat fee and at least 1 zat of change. You cannot reverse a transfer.'}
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
        {(send || lookup) && <Button tone={send ? 'sun' : 'ink'} busy={busy} disabled={blocked || busy} onClick={()=>act(send ? 'approve' : 'reconcile')}>
          {send ? <ArrowUpRight/> : <RefreshCw/>}
          {send ? (p.state === 'failed' ? 'Retry payment' : demo ? 'Approve simulation' : 'Approve payment')
            : p.state === 'review' ? 'Reconcile payment' : 'Check confirmation'}
        </Button>}
      </div>
    </div>
  </Modal>
}

function FundCard({fund:f, demo, scope}: {fund:Fund, demo:boolean, scope:string}) {
  const beginExport=useViewTask(scope)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function download() {
    const current=beginExport()
    setBusy(true)
    setErr('')
    try {
      const report = await api<{fund:Fund,payments:Payment[]}>('finance', {id:f.id})
      const mode = demo ? 'sandbox' : 'testnet'
      if(current())saveJSON(`unpaired-private-${mode}-finance-${f.id}.json`, {mode, ...report})
    } catch (e) { if(current())setErr(message(e)) }
    finally { setBusy(false) }
  }
  const rate = f.confirmed && f.memoTest ? (100 * f.acknowledged / f.confirmed).toLocaleString('en', {maximumFractionDigits:1}) + '%' : '—'
  const stages = [['claimed','Claimed'], ['submitted','Submitted'], ['confirmed','Confirmed']] as const
  return <article className="tr-fund">
    <div className="tr-terms">
      <h3>{f.title} {f.example && <span className="chip">Example</span>}</h3>
      <p className="muted">Study …{f.id.slice(-6)}</p>
      <p className="tr-reward"><span className="tr-coin">{money(f.capacity*f.reward)}</span>
        <span>{f.capacity} {f.capacity === 1 ? 'place' : 'places'} at {money(f.reward)}</span></p>
      <p className="muted">{f.closed && 'Enrollment closed. '}Claims {f.claimOpens > Date.now() ? 'open ' + when(f.claimOpens) + ' and ' : ''}
        {f.claimExpires > Date.now() ? 'close' : 'closed'} {when(f.claimExpires)}</p>
    </div>
    <div className="tr-progress">
      <div className="tr-meter" aria-hidden="true">
        {stages.map(([key]) => <i key={key} className={'tr-m-' + key} style={{width: share(f[key], f.capacity)}}/>)}
      </div>
      <dl className="tr-counts">
        {stages.map(([key, name]) => <div key={key} className={'tr-m-' + key}>
          <dt>{name}</dt><dd>{f[key]}<span> of {f.capacity}</span></dd>
        </div>)}
      </dl>
    </div>
    <div className="tr-memo">
      <b>Memo returns</b>
      <strong>{f.memoTest ? rate : 'Off'}</strong>
      {f.memoTest && <p className="muted">{f.confirmed ? `${f.acknowledged} of ${f.confirmed} confirmed` : 'No confirmed payments'}</p>}
    </div>
    <div className="tr-export">
      <Button tone="soft" title="Private finance file with transaction IDs" busy={busy} onClick={download}><Download/>Finance JSON</Button>
      {err && <Notice kind="error">{err}</Notice>}
    </div>
  </article>
}

export default function Treasury({env,parts}: {env:Env, parts:string[]}) {
  const [ledger, setLedger] = useState<Ledger>()
  const [fundId, setFundId] = useState('')
  const [paid, setPaid] = useState(false)
  // Only a sandbox receipt can offer the shortcut to local approval.
  // A payment ID selects a ledger row. It never authorizes a transfer.
  const requested = env.mode==='sandbox' && parts[1]==='review' ? parts[2] || '' : ''
  const [selected, setSelected] = useState(requested)
  const [working, setWorking] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [syncError, setSyncError] = useState('')
  const [outcome, setOutcome] = useState('')
  const [issue, setIssue] = useState('')
  const operation = useRef('')
  const request = useRef(0)
  const fetching = useRef(false)
  const demo = env.mode === 'sandbox'
  const exportScope=JSON.stringify([fundId,paid,selected])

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
    const version=++request.current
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
      if(version===request.current)void refresh()
    }
  }

  const funds = ledger?.funds.filter(f=>!fundId || f.id === fundId) ?? []
  const examples = new Set(funds.filter(f=>f.example).map(f=>f.id))
  const payments = ledger?.payments.filter(p=>!fundId || p.policy === fundId) ?? []
  // An uncertain send must be checked before the operator retries other claims.
  const priority:Record<PaymentState,number> = {review:0,submitted:1,failed:2,queued:3,processing:4,confirmed:5}
  const pending = payments.filter(p=>p.state !== 'confirmed').sort((a,b)=>
    priority[a.state]-priority[b.state] || Number(examples.has(a.policy))-Number(examples.has(b.policy)))
  const uncertain = pending.filter(p=>p.state==='review').length
  const checking = pending.filter(p=>p.state==='submitted').length
  const ready = pending.filter(p=>p.state==='queued'||p.state==='failed').length
  const visible = paid ? payments.filter(p=>p.state === 'confirmed') : pending
  const detail = payments.find(p=>p.id === selected)
  const filter = funds.find(f=>f.id===fundId)
  const filterName = filter ? (filter.example ? 'Example · ' : '') + filter.title : 'All studies'
  const stale = syncError && (ledger ? 'Showing the last known status. ' : '') + syncError
  return <div className="tr-page">
    <Intro title="Private treasury" actions={<div className="row tr-tools">
      <div className="tr-filter">
        <select aria-label="Filter by study" title={filterName} value={fundId} onChange={e=>{setFundId(e.target.value); setSelected(''); setPaid(false); setOutcome(''); setIssue('')}}>
          <option value="">All studies</option>
          {ledger?.funds.map(f=><option key={f.id} value={f.id}>{f.example ? 'Example · ' : ''}{f.title} · {f.id.slice(-6)}</option>)}
        </select>
        <div aria-hidden="true"><span>{filterName}</span>{filter && <span>· {filter.id.slice(-6)}</span>}<ChevronDown/></div>
      </div>
      <Button tone="soft" className="tr-refresh" busy={refreshing} disabled={!!working} onClick={()=>refresh(true)}><RefreshCw/><span>Refresh</span></Button>
    </div>}>
      {demo ? 'Simulated payments only. No funds move.' : 'Shielded testnet payments only.'} Approval depends on a valid ticket. Answers and replies stay in Research.
    </Intro>
    {stale && <Notice kind="error">{stale}</Notice>}
    {!ledger && !stale && <p role="status">Loading payments…</p>}
    {ledger && <>
      {requested && selected && !detail && <Notice>That payment is no longer in this queue. Check the study filter or refresh.</Notice>}
      <Budget ledger={ledger} funds={funds}/>
      <section className="tr-queue">
        <div className="tr-heading">
          <div>
            <h2>Payments</h2>
            <p className="muted">{paid?'Confirmed transfers and their transaction details.':uncertain
              ? `${uncertain} with an uncertain outcome. Reconcile these with the wallet first.`
              : checking ? `${checking} awaiting confirmation · ${ready} ready to review`
              : ready ? `${ready} ready to review. Check each destination before approval.`
              : pending.length?'Wallet processing in progress. This list updates automatically.':'New claims appear here automatically.'}</p>
          </div>
          <div className="tr-switch ui-toggle">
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
            <span>Study and payment</span><span>{demo ? 'Simulated destination' : 'Testnet destination'}</span><span>Amount</span>
          </li>
          {visible.map(p=><li key={p.id} className={'tr-row tr-row-' + p.state}>
            <div className="tr-study"><b>{p.title}</b> {examples.has(p.policy) && <span className="chip">Example</span>}
              <p className="muted">Study …{p.policy.slice(-6)} · Payment …{p.id.slice(-6)}</p></div>
            <code>{shortAddress(p.address)}</code>
            <div className="tr-sum"><b className="tr-amount">{money(p.amount)}</b><State state={p.state}/></div>
            <Button tone={p.state === 'queued' || p.state === 'failed' ? 'sun' : p.state === 'review' ? 'ink' : 'soft'} disabled={!!working}
              onClick={()=>{setSelected(p.id);setIssue('');setOutcome('')}}>
              {p.state === 'submitted' ? 'Check' : p.state === 'confirmed' || p.state === 'processing' ? 'View' : 'Review'}
              <ArrowUpRight/>
            </Button>
          </li>)}
        </ul>}
      </section>
      <section className="tr-studies">
        <div className="tr-heading">
          <div>
            <h2>Study funds</h2>
            <p className="muted">{demo ? 'Keep finance files private. All transfers here are simulated.' : 'Keep finance files private. They include testnet transaction IDs.'}</p>
          </div>
          {!!funds.length && <details>
            <summary>Reading the report</summary>
            <p>The bar uses the full study capacity. Submitted includes confirmed payments. Memo returns show how many confirmed payments received an optional acknowledgement. A missing reply tells us nothing about delivery.</p>
            <p>Finance files include transaction IDs and mask destination addresses.</p>
          </details>}
        </div>
        {funds.length ? <div className="tr-funds">
          {funds.map(f=><FundCard scope={exportScope} key={f.id} fund={f} demo={demo}/>)}
        </div> : <Empty title="No study funds yet">Publish a study in Research Studio to set its reward budget.</Empty>}
      </section>
      {detail && <PaymentDetails p={detail} demo={demo} example={examples.has(detail.policy)} outcome={outcome}
        busy={working === selected} blocked={!!stale} error={issue || stale} act={act} close={()=>{setSelected('');if(requested)location.replace('#treasury')}}/>}
    </>}
  </div>
}
