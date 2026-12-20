import {useState} from 'react'
import {CircleCheck, CircleAlert, RotateCw, PenLine} from 'lucide-react'
import type {Count, ReviewGroup, RoundCompare, Study} from '../shared/types'
import {groupEvidence,sameGroup} from '../shared/review.mjs'
import {privateDetail} from '../shared/private-text.mjs'
import {api, AppError, Button, Modal, Notice, when} from './ui'
import {PrivacyCheck} from './PrivacyCheck'
import {validCount} from './roundEvidence.mjs'
import './decision.css'

type Item=RoundCompare['findings'][number]
type Props={item:Item;data:RoundCompare;sides:{study:Study}[];reload:()=>Promise<void>}
type Outcome='verified'|'persists'|'inconclusive'

function ratio(value:Count|null){
  return value?.total ? value.count+' of '+value.total : 'No count'
}
function phrase(group:ReviewGroup){
  const m=group.memo
  return !m?'Not included':m.confirmed?m.acknowledged+' of '+m.confirmed:'Waiting'
}

// Each column is a cohort. Never join a memo acknowledgement to a response.
function EvidenceTable({ordinals,groups,counts}:{ordinals:number[];groups:ReviewGroup[];counts:(Count|null)[]}){
  const memo=groups.some(g=>g.memo)
  return <div className="rv-proof">
    <table aria-label="Evidence for the decision">
      <thead><tr><th scope="col">Evidence</th>{ordinals.map(n=><th scope="col" key={n}>Round {n}</th>)}</tr></thead>
      <tbody>
        <tr><th scope="row">Responses</th>{groups.map((g,i)=><td key={i}>{g.responses}</td>)}</tr>
        {counts.some(Boolean)&&<tr><th scope="row">Fit the finding</th>{counts.map((v,i)=><td key={i}>{ratio(v)}</td>)}</tr>}
        {memo&&<tr className="rv-memo"><th scope="row">Memo replies</th>{groups.map((g,i)=><td key={i}>{phrase(g)}</td>)}</tr>}
      </tbody>
    </table>
    {memo&&<p>Only confirmed payments count for memo replies. A missing reply doesn’t tell us whether the person found the memo.</p>}
  </div>
}

export default function Verdict({item,data,sides,reload}:Props){
  const {previous,current}=data
  const c=item.check
  const here=c?.roundId===current.id
  const record=here?c?.review:undefined
  const hand=!!item.metric&&!('questionId' in item.metric)
  const [open,setOpen]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [refresh,needsRefresh]=useState(false)
  const [draftRevision,keepDraft]=useState<number>()
  const [choice,choose]=useState<Outcome>()
  const [reason,write]=useState(record?.reason??'')
  const [count,setCount]=useState(String(item.after?.count??''))
  const [total,setTotal]=useState(String(item.after?.total??current.responses))
  const groups=sides.map(s=>groupEvidence(s.study))
  const ordinals=[previous.ordinal,current.ordinal]
  const stale=!!record&&(!sameGroup(groups[0],record.previous)||!sameGroup(groups[1],record.current))
  const manual=validCount(count,total,current.responses)?{count:Number(count),total:Number(total)}:null
  const disabled=busy||refresh||!choice||!reason.trim()||!!privateDetail(reason)||(hand&&!manual)
  if(item.status==='open')return <p className="rr-verdict muted">No change was recorded. <a href={'#study/'+previous.id+'/results'}>Record the change on round {previous.ordinal}</a></p>
  if(!current.responses)return <p className="rr-verdict muted">Round {current.ordinal} has no responses yet.
    {current.status==='open'&&<a href={'#study/'+current.id+'/invite'}>Review invitations</a>}</p>
  if(item.metric&&!hand&&!item.after?.total)return <p className="rr-verdict">Wait for answers to this question before deciding.</p>
  function edit(){
    choose(here?c?.outcome:undefined)
    if(draftRevision!==item.revision)write(record?.reason??'')
    keepDraft(undefined)
    setError('')
    needsRefresh(false)
    setCount(String(item.after?.count??''))
    setTotal(String(item.after?.total??current.responses))
    setOpen(true)
  }
  async function save(){
    if(disabled)return
    setBusy(true)
    setError('')
    try{
      await api('checkFinding',{id:previous.id,roundId:current.id,findingId:item.id,outcome:choice,
        ...(hand?manual:{}),review:{revision:item.revision,reason:reason.trim(),previous:groups[0],current:groups[1]}})
      setOpen(false)
      await reload()
    }catch(e){
      needsRefresh(e instanceof AppError&&e.code==='REVIEW_CHANGED')
      setError((e as Error).message)
    }finally{setBusy(false)}
  }
  return <div className="rr-verdict">
    {c?<div className="rv-saved">
      <p className={'rr-said '+(c.outcome==='verified'?'rf-fixed':c.outcome==='persists'?'rf-persists':'')}>
        {c.outcome==='verified'?<CircleCheck/>:<CircleAlert/>}
        {c.outcome==='verified'?'Team marked resolved':c.outcome==='inconclusive'?'Team needs more evidence':'Team reported this again'} in {here?'round '+current.ordinal:'a different round'}
      </p>
      {record&&<>
        <p className="rv-reason">{record.reason}</p>
        <details><summary>Evidence when saved · {when(c.at)}</summary>
          <EvidenceTable groups={[record.previous,record.current]} ordinals={ordinals}
            counts={[record.baseline,c.total===null||c.count===null?null:{count:c.count,total:c.total}]}/>
        </details>
      </>}
      {stale&&<Notice>New evidence arrived after this decision. The live results above may differ from the saved counts.</Notice>}
    </div>:<p className="rr-ask">Does this issue still need work?</p>}
    {(!c||here)&&<Button tone="ink" onClick={edit}><PenLine/>{!c?'Record decision':stale?'Review new evidence':'Edit decision'}</Button>}
    {open&&<Modal title="Review the change" onClose={()=>{if(!busy)setOpen(false)}}>
      <form className="rv-form stack" onSubmit={e=>{e.preventDefault();void save()}}>
        <div><b>{item.statement}</b><p>{data.changeNote}</p></div>
        {hand&&<div className="row rf-hand">
          <input aria-label="People matching in the later round" inputMode="numeric" maxLength={3} value={count} onChange={e=>setCount(e.target.value.replace(/\D/g,''))}/>
          of <input aria-label="Later responses counted" inputMode="numeric" maxLength={3} value={total} onChange={e=>setTotal(e.target.value.replace(/\D/g,''))}/> in round {current.ordinal}
          {!manual&&<Notice>Enter a count and a total of up to {current.responses}.</Notice>}
        </div>}
        <EvidenceTable groups={groups} counts={[item.before,hand?manual:item.after]} ordinals={ordinals}/>
        <div className="ui-toggle" role="group" aria-label="Team decision">
          <button type="button" aria-pressed={choice==='verified'} onClick={()=>choose('verified')}>Resolved</button>
          <button type="button" aria-pressed={choice==='persists'} onClick={()=>choose('persists')}>Still happening</button>
          <button type="button" aria-pressed={choice==='inconclusive'} onClick={()=>choose('inconclusive')}>Need more data</button>
        </div>
        <label className="field">Why did you decide this?
          <textarea value={reason} maxLength={500} rows={3} onChange={e=>write(e.target.value)}
            placeholder="Explain what the responses support and what you’ll test next." required/>
        </label>
        <PrivacyCheck value={reason} replace={write}/>
        <p className="muted">Saved in Research and its private report. This sends no message and has no effect on rewards.</p>
        {error&&<Notice kind="error">{error}</Notice>}
        <div className="row">
          <Button tone="ghost" disabled={busy} onClick={()=>setOpen(false)}>Cancel</Button>
          {refresh?<Button onClick={()=>{keepDraft(item.revision);setOpen(false);void reload()}}><RotateCw/>Refresh comparison</Button>:
            <Button type="submit" busy={busy} disabled={disabled}>Save decision</Button>}
        </div>
      </form>
    </Modal>}
  </div>
}
