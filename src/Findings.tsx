import {useMemo, useState} from 'react'
import {CircleAlert, CircleCheck, Ellipsis, PenLine, Plus, RotateCw, Trash2, Wrench, X, ArrowRight} from 'lucide-react'
import type {Count, Finding, Metric, Question, Quote, Study, Thread} from '../shared/types'
import {api, Button, Menu, Modal, Notice} from './ui'
import {validCount} from './roundEvidence.mjs'
import './rounds.css'

const quoted = (s:string)=>'“'+s+'”'
function list(items:string[], last='or'){
  return items.length<2?items.join(''):items.slice(0,-1).join(', ')+' '+last+' '+items.at(-1)
}

// Says in words which answers a count includes, so "8 of 12" never stands alone.
export function describe(metric:Metric|null, questions:Question[]){
  if(!metric) return ''
  if(!('questionId' in metric)) return 'Counted by the research team'
  const q=questions.find(q=>q.id===metric.questionId)
  if(!q) return 'Counted from a question this round didn’t ask'
  if(q.type==='rating'){
    const values=metric.values.map(Number).sort()
    const range=values.length>2&&values.every((v,i)=>!i||v===values[i-1]+1)
    return 'Rated '+(range?values[0]+' to '+values.at(-1):list(values.map(String)))+' for '+quoted(q.prompt)
  }
  const rest=(q.options??[]).filter(o=>!metric.values.includes(o))
  return (rest.length&&rest.length<metric.values.length?'Answered anything except '+list(rest.map(quoted)):'Chose '+list(metric.values.map(quoted)))+' for '+quoted(q.prompt)
}

// One cell per person who answered, so a count reads as people rather than a percentage.
export function Units({value,tone='ink'}:{value:Count;tone?:'ink'|'blue'}){
  const {count,total}=value
  const label=count+' of '+total
  if(total>40) return <div className={'rf-units rf-bar rf-'+tone} role="img" aria-label={label}><span style={{width:(total?count/total*100:0)+'%'}}/></div>
  // Rows of at most twelve, balanced so a group of 30 shows as three rows of ten.
  const columns=total<=12?total:Math.ceil(total/Math.ceil(total/12))
  return <div className={'rf-units rf-'+tone} role="img" aria-label={label} style={{gridTemplateColumns:'repeat('+columns+',var(--cell))'}}>
    {Array.from({length:total},(_,i)=><span key={i} className={i<count?'rf-on':undefined}/>)}
  </div>
}

// Where a quote can come from: written answers and the participant's own replies.
type Source = {threadId:string;text:string;where:string}
function sources(study:Study,threads:Thread[]):Source[]{
  const written=study.questions.filter(q=>q.type==='text')
  return threads.flatMap(t=>[
    ...written.filter(q=>t.answers[q.id]?.trim()).map(q=>({threadId:t.id,text:t.answers[q.id].trim().slice(0,300).trim(),where:'Response '+t.id.slice(0,6)})),
    ...t.messages.filter(m=>m.from==='participant'&&!m.declined).map(m=>({threadId:t.id,text:m.text.trim().slice(0,300).trim(),where:'Reply in response '+t.id.slice(0,6)}))
  ]).filter(s=>s.text)
}

type Draft = {statement:string;quotes:Quote[];mode:'answers'|'hand'|'none';questionId:string;values:string[];count:string;total:string}
function draftOf(finding:Finding|undefined,study:Study,quote?:Quote):Draft{
  const counted=study.questions.filter(q=>q.type!=='text')
  const m=finding?.metric
  return {
    statement:finding?.statement??'',
    quotes:finding?.quotes??(quote?[quote]:[]),
    mode:!finding?(counted.length?'answers':'hand'):!m?'none':'questionId' in m?'answers':'hand',
    questionId:m&&'questionId' in m?m.questionId:counted[0]?.id??'',
    values:m&&'questionId' in m?m.values:[],
    count:m&&'count' in m?String(m.count):'',
    total:m&&'total' in m?String(m.total):String(study.responses||'')
  }
}

export function FindingEditor({study,threads,finding,quote,close,saved}:{
  study:Study;threads:Thread[];finding?:Finding;quote?:Quote;close:()=>void;saved:(f:Finding)=>void
}){
  const [d,setD]=useState(()=>draftOf(finding,study,quote))
  const [id]=useState(()=>finding?.id??crypto.randomUUID())
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [picking,setPicking]=useState(false)
  const [search,setSearch]=useState('')
  const edit=(patch:Partial<Draft>)=>{setD({...d,...patch});setError('')}
  const counted=study.questions.filter(q=>q.type!=='text')
  const q=counted.find(q=>q.id===d.questionId)
  const choices=q?.type==='rating'?['1','2','3','4','5']:q?.options??[]
  const pool=useMemo(()=>sources(study,threads),[study,threads])
  const chosen=(s:Source)=>d.quotes.some(x=>x.threadId===s.threadId&&x.text===s.text)
  const shown=pool.filter(s=>!chosen(s)&&s.text.toLowerCase().includes(search.toLowerCase().trim()))
  const live=useMemo(()=>{
    if(d.mode!=='answers'||!q) return null
    const given=threads.map(t=>t.answers[q.id]).filter(v=>v)
    return {count:given.filter(v=>d.values.includes(v)).length,total:given.length}
  },[d.mode,d.values,q,threads])
  function metric():Metric|null|undefined{
    if(d.mode==='none') return null
    if(d.mode==='answers') return q&&d.values.length?{questionId:q.id,values:choices.filter(v=>d.values.includes(v))}:undefined
    const count=Number(d.count),total=Number(d.total)
    return validCount(d.count,d.total,study.responses)?{count,total}:undefined
  }
  async function save(){
    const m=metric()
    if(!d.statement.trim()) return setError('Write what you learned in one or two sentences.')
    if(m===undefined) return setError(d.mode==='answers'?'Choose at least one answer to count.':'Enter a count up to the total. The total can’t exceed this round’s '+study.responses+' responses.')
    setBusy(true);setError('')
    try{
      saved(await api<Finding>('saveFinding',{id:study.id,finding:{id,statement:d.statement.trim(),quotes:d.quotes,metric:m},
        ...(finding?{revision:finding.revision}:{})}))
      close()
    }catch(e){setError((e as Error).message)}
    finally{setBusy(false)}
  }
  return <Modal title={finding?'Edit finding':'Record a finding'} onClose={()=>!busy&&close()}>
    <form className="rf-editor" onSubmit={e=>{e.preventDefault();void save()}}>
      <div className="rf-scroll stack">
        <label className="field"><span>What did you learn? <span className="rf-source">Round {study.round.ordinal}</span></span>
          <textarea rows={2} maxLength={280} value={d.statement} autoFocus placeholder="Describe what you noticed…"
            onChange={e=>edit({statement:e.target.value})}/>
        </label>
        <fieldset className="rf-count">
          <legend>How many people</legend>
          <div className="ui-toggle" role="group" aria-label="How to count">
            {counted.length>0&&<button type="button" aria-pressed={d.mode==='answers'} onClick={()=>edit({mode:'answers'})}>From answers</button>}
            <button type="button" aria-pressed={d.mode==='hand'} onClick={()=>edit({mode:'hand'})}>By hand</button>
            <button type="button" aria-pressed={d.mode==='none'} onClick={()=>edit({mode:'none'})}>No count</button>
          </div>
          {d.mode==='answers'&&q&&<>
            <label className="field">Question
              <select value={q.id} onChange={e=>edit({questionId:e.target.value,values:[]})}>
                {counted.map(x=><option key={x.id} value={x.id}>{x.prompt}</option>)}
              </select>
            </label>
            <div className={'rf-values'+(q.type==='rating'?' rf-ratings':'')} role="group" aria-label="Answers to count">{choices.map(v=>
              <label key={v}><input type="checkbox" checked={d.values.includes(v)}
                onChange={e=>edit({values:e.target.checked?[...d.values,v]:d.values.filter(x=>x!==v)})}/>{q.type==='rating'?<span><span className="screen-reader">Rated </span>{v}</span>:v}</label>)}
            </div>
            {live&&<p className="rf-live" role="status">{live.total?<><b>{live.count} of {live.total}</b> people who answered</>:'Nobody has answered this question yet.'}</p>}
          </>}
          {d.mode==='hand'&&<div className="row rf-hand">
            <input aria-label="People" inputMode="numeric" maxLength={3} value={d.count} onChange={e=>edit({count:e.target.value.replace(/\D/g,'')})}/>
            <span>of</span>
            <input aria-label="Responses" inputMode="numeric" maxLength={3} value={d.total} onChange={e=>edit({total:e.target.value.replace(/\D/g,'')})}/>
            <span>responses</span>
          </div>}
          {d.mode==='none'&&<p className="muted">Use this for something one person said that is worth keeping.</p>}
        </fieldset>
        <fieldset className="rf-quotes">
          <legend>In their words</legend>
          {d.quotes.map(x=><div key={x.threadId+x.text} className="rf-quote">
            <blockquote>{x.text}</blockquote>
            <Button tone="ghost" className="ui-round" aria-label="Remove quote" onClick={()=>edit({quotes:d.quotes.filter(y=>y!==x)})}><X/></Button>
          </div>)}
          {d.quotes.length<5&&(pool.length?(picking?<div className="rf-pick stack">
            {pool.length>6&&<input type="search" aria-label="Find words to quote" placeholder="Find words to quote" value={search} onChange={e=>setSearch(e.target.value)}/>}
            <div className="rf-pool">{shown.map(s=><button type="button" key={s.threadId+s.text} onClick={()=>{edit({quotes:[...d.quotes,{threadId:s.threadId,text:s.text}]});setPicking(false);setSearch('')}}>
              <span>{s.text}</span><small>{s.where}</small></button>)}
              {!shown.length&&<p className="muted">Nothing else to quote.</p>}
            </div>
          </div>:<button type="button" className="link" onClick={()=>setPicking(true)}><Plus/>Quote a participant</button>):
            <p className="muted">Quotes come from written answers and replies. This study has none yet.</p>)}
        </fieldset>
      </div>
      {error&&<Notice kind="error">{error}</Notice>}
      <div className="row rf-save"><Button type="submit" busy={busy}>{finding?'Save finding':'Record finding'}</Button>
        <Button tone="soft" disabled={busy} onClick={close}>Cancel</Button><small>Private to Research</small></div>
    </form>
  </Modal>
}

export function ChangeEditor({study,finding,close,saved}:{study:Study;finding:Finding;close:()=>void;saved:(f:Finding)=>void}){
  const [note,setNote]=useState(finding.changeNote??'')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  async function save(){
    if(!note.trim()) return setError('Describe the change in a sentence.')
    setBusy(true);setError('')
    try{saved(await api<Finding>('addressFinding',{id:study.id,findingId:finding.id,changeNote:note.trim()}));close()}
    catch(e){setError((e as Error).message)}
    finally{setBusy(false)}
  }
  return <Modal title="What did the team change?" onClose={()=>!busy&&close()}>
    <form className="stack" onSubmit={e=>{e.preventDefault();void save()}}>
      <p>{finding.statement}</p>
      <label className="field">The change<textarea rows={3} maxLength={500} autoFocus value={note} placeholder="Renamed the switch and added one line that says what it does not do."
        onChange={e=>{setNote(e.target.value);setError('')}}/></label>
      <p className="muted">When you run the study again, this note sits between the two rounds so you can see whether the change worked.</p>
      {error&&<Notice kind="error">{error}</Notice>}
      <div className="row"><Button type="submit" busy={busy}>Save change</Button><Button tone="soft" disabled={busy} onClick={close}>Cancel</Button></div>
    </form>
  </Modal>
}

export function Status({finding,study}:{finding:Finding;study:Pick<Study,'round'>}){
  const c=finding.check
  const where=c&&(c.roundId===study.round.nextId?'the next round':'a later round')
  const counted=c&&c.total!==null?': '+c.count+' of '+c.total:''
  if(c?.outcome==='inconclusive') return <p className="rf-status"><CircleAlert aria-hidden/>More evidence needed after {where}{counted}</p>
  if(finding.status==='verified') return <p className="rf-status rf-fixed"><CircleCheck aria-hidden/>Team marked resolved in {where}{counted}</p>
  if(finding.status==='persists') return <p className="rf-status rf-persists"><CircleAlert aria-hidden/>Team reported this again in {where}{counted}</p>
  if(finding.status==='addressed') return <p className="rf-status"><Wrench aria-hidden/><span><b>Changed.</b> {finding.changeNote}</span></p>
  return null
}

export function Citation({id,quote}:{id:string;quote:Quote}){
  return <div className="rf-citation">
    <blockquote>{quote.text}</blockquote>
    <a href={'#study/'+id+'/responses/'+quote.threadId}>Read thread <ArrowRight size={15}/></a>
  </div>
}

type Open = {kind:'edit';finding?:Finding;quote?:Quote}|{kind:'change';finding:Finding}
export function useFindingDialogs(study:Study|undefined,threads:Thread[],update:(f:Finding)=>void){
  const [open,setOpen]=useState<Open>()
  const dialog=!study?null:open?.kind==='edit'?<FindingEditor study={study} threads={threads} finding={open.finding} quote={open.quote} close={()=>setOpen(undefined)} saved={update}/>:
    open?.kind==='change'?<ChangeEditor study={study} finding={open.finding} close={()=>setOpen(undefined)} saved={update}/>:null
  return {dialog,record:(quote?:Quote)=>setOpen({kind:'edit',quote}),edit:(finding:Finding)=>setOpen({kind:'edit',finding}),change:(finding:Finding)=>setOpen({kind:'change',finding})}
}

export function Findings({study,findings,dialogs,removed}:{
  study:Study;findings:Finding[];dialogs:ReturnType<typeof useFindingDialogs>;removed:(id:string)=>void
}){
  const [error,setError]=useState('')
  const [confirm,setConfirm]=useState<Finding>()
  const [busy,setBusy]=useState(false)
  const next=study.round.nextId
  const addressed=findings.some(f=>f.status==='addressed')
  async function remove(f:Finding){
    setBusy(true);setError('')
    try{await api('removeFinding',{id:study.id,findingId:f.id});removed(f.id);setConfirm(undefined)}
    catch(e){setError((e as Error).message)}
    finally{setBusy(false)}
  }
  const again=<a className={'ui-btn '+(addressed&&!next?'ui-ink':'ui-soft')} href={'#new/'+study.id+'/round'}><RotateCw/>Run again after a change</a>
  return <section className="rf-findings" aria-labelledby="rf-title">
    <div className="between rf-head">
      <h2 id="rf-title">{findings.length?'Findings':'Study results'}</h2>
      <div className="row">
        {findings.length>0&&!next&&again}
        <Button tone="soft" disabled={!study.responses||findings.length>=20} onClick={()=>dialogs.record()}><Plus/>Record a finding</Button>
      </div>
    </div>
    {error&&<Notice kind="error">{error}</Notice>}
    {findings.length>0&&<div className="rf-list">{findings.map(f=><article key={f.id} className="rf-card">
      <div className="rf-main">
        <h3>{f.statement}</h3>
        {f.measure&&f.measure.total>0&&<div className="rf-measure">
          <b>{f.measure.count} of {f.measure.total}</b>
          <Units value={f.measure}/>
          <small>{describe(f.metric,study.questions)}</small>
        </div>}
        {f.quotes.length>0&&<div className="rf-said">{f.quotes.slice(0,2).map(q=><Citation key={q.threadId+q.text} id={study.id} quote={q}/>)}
          {f.quotes.length>2&&<details><summary>{f.quotes.length-2} more {f.quotes.length===3?'quote':'quotes'}</summary>
            {f.quotes.slice(2).map(q=><Citation key={q.threadId+q.text} id={study.id} quote={q}/>)}</details>}
        </div>}
        <Status finding={f} study={study}/>
        {f.check?.review&&<p className="rv-reason">{f.check.review.reason}</p>}
      </div>
      <div className="row rf-actions">
        {f.status==='open'&&<Button tone="soft" onClick={()=>dialogs.change(f)}><Wrench/>Record the change</Button>}
        {f.status==='addressed'&&next&&!f.check&&<a className="ui-btn ui-ink" href={'#rounds/'+next}>Check in the next round<ArrowRight/></a>}
        {f.check&&<a className="ui-btn ui-soft" href={'#rounds/'+f.check.roundId}>Compare rounds<ArrowRight/></a>}
        <Menu icon end title="Finding options" label={<Ellipsis/>}>
          <button type="button" onClick={()=>dialogs.edit(f)}><PenLine/>Edit finding</button>
          {f.status!=='open'&&f.status!=='verified'&&<button type="button" onClick={()=>dialogs.change(f)}><Wrench/>{f.status==='addressed'?'Edit the change':'Record another change'}</button>}
          <button type="button" onClick={()=>setConfirm(f)}><Trash2/>Remove finding</button>
        </Menu>
      </div>
    </article>)}</div>}
    {confirm&&<Modal title="Remove this finding?" onClose={()=>!busy&&setConfirm(undefined)}>
      <div className="stack"><p>{confirm.statement}</p><p>The answers and conversations stay as they are.</p>
        <div className="row"><Button tone="danger" busy={busy} onClick={()=>void remove(confirm)}>Remove finding</Button>
          <Button tone="soft" disabled={busy} onClick={()=>setConfirm(undefined)}>Keep it</Button></div></div>
    </Modal>}
  </section>
}
