import {MailCheck} from 'lucide-react'
import type {Study} from '../shared/types'
import './memoEvidence.css'

// This component never receives a payment row, answer, thread or message.
type Cohort = Pick<Study,'round'|'memoTest'|'stats'|'responses'|'claimOpens'|'claimExpires'>

function CohortResult({group,compare}:{group:Cohort,compare:boolean}){
  const {stats,memoTest,round,responses,claimOpens,claimExpires}=group
  if (!stats) return <article>
    {compare&&<h3>Round {round.ordinal}</h3>}
    <p>{memoTest?'Memo totals stay hidden until the claim period ends.':'The memo task was off.'}</p>
  </article>
  const {confirmed,acknowledged,claimed}=stats
  const unknown=confirmed-acknowledged
  const pending=claimed-confirmed
  const later=claimOpens>Date.now()
  return <article>
    {compare&&<h3>Round {round.ordinal}</h3>}
    {!memoTest?<p>The memo task was off.</p>:<>
      {confirmed?<div>
        <div className="memo-count"><b>{acknowledged} of {confirmed}</b> {confirmed===1?'phrase':'phrases'} returned</div>
        <div className="memo-track" aria-hidden="true"><i style={{width:(100*acknowledged/confirmed)+'%'}}/></div>
        <p>{unknown===0?'All confirmed payments have a matching phrase.':
          unknown===1?'One confirmed payment has no reply.':unknown+' confirmed payments have no reply.'}</p>
      </div>:<p className="memo-empty">{!responses?'Waiting for responses.':later?'Claims have not opened.':
        !claimed&&claimExpires<=Date.now()?'The claim window closed without a claim.':'No confirmed payments yet.'}</p>}
      {responses>0&&<p className="memo-path">{claimed} of {responses} {responses===1?'reward':'rewards'} claimed{pending>0&&<> · {pending} unconfirmed</>}</p>}
    </>}
  </article>
}

export function MemoEvidence({groups}:{groups:Cohort[]}){
  if(!groups.some(s=>s.memoTest))return null
  const comparing=groups.length===2
  const both=comparing&&groups.every(s=>s.memoTest&&s.stats&&s.stats.confirmed>0)
  return <section id="memo-evidence" tabIndex={-1} className="memo-evidence" aria-label="Wallet memo results">
    <div className="memo-intro">
      <h2><MailCheck aria-hidden/> Wallet memo check</h2>
      <p>After payment, participants can return the phrase from their wallet. Only confirmed payments count here.</p>
    </div>
    <div className="memo-groups">{groups.map(group=>
      <CohortResult group={group} key={group.round.ordinal} compare={comparing}/>)}</div>
    <details>
      <summary>What does this tell us?</summary>
      {comparing&&<p>{both?'These are different groups. Compare only if the wallet task and time to reply were similar.':
        'To compare returns, both rounds need the memo task and at least one confirmed payment.'}</p>}
      <p>A match shows that someone knew the phrase. They might have read it elsewhere. Without a reply, we don’t know if they found it.</p>
      <p>Treasury shares totals only. Small groups and payment timing can still reveal clues about individuals.</p>
    </details>
  </section>
}

export function MemoShortcut(){
  function jump(){
    const section=document.getElementById('memo-evidence')
    section?.focus({preventScroll:true})
    section?.scrollIntoView({block:'center'})
  }
  return <button type="button" className="link" onClick={jump}><MailCheck size={18}/>Wallet memo check</button>
}
