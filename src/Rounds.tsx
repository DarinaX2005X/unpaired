import {MemoEvidence} from './MemoEvidence'
import {useEffect, useState} from 'react'
import {ArrowRight, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, MessageCircle, PenLine, RotateCw} from 'lucide-react'
import type {Count, Question, RoundCompare, Summary, Study, Thread, Quote} from '../shared/types'
import {api, Button, Notice, when} from './ui'
import {Citation, describe, FindingEditor} from './Findings'
import {Quotation} from './Field'
import {evidenceFor, matchingOptions, validCount} from './roundEvidence.mjs'
import './rounds.css'

type Item = RoundCompare['findings'][number]

function Verdict({item,data,reload}:{item:Item;data:RoundCompare;reload:()=>Promise<void>}){
  const {current,previous}=data
  const [busy,setBusy]=useState('')
  const [error,setError]=useState('')
  const hand=!!item.metric&&!('questionId' in item.metric)
  const [count,setCount]=useState(item.after?String(item.after.count):'')
  const [total,setTotal]=useState(String(item.after?.total??current.responses))
  const c=item.check
  const here=c?.roundId===current.id
  async function judge(outcome:'verified'|'persists'){
    if(hand&&!validCount(count,total,current.responses)){
      setError('Enter how many people in round '+current.ordinal+', out of how many responses.');return
    }
    setBusy(outcome);setError('')
    try{
      await api('checkFinding',{id:previous.id,findingId:item.id,roundId:current.id,outcome,...(hand?{count:Number(count),total:Number(total)}:{})})
      await reload()
    }catch(e){setError((e as Error).message)}
    finally{setBusy('')}
  }
  // The counts are already on screen when the check was made against this round.
  const counted=c&&c.total!==null&&!here?': '+c.count+' of '+c.total:''
  const where=here?'round '+current.ordinal:'a later round'
  const words=item.status==='verified'?<p className="rr-said rf-fixed"><CircleCheck aria-hidden/>Team marked resolved in {where}{counted}</p>:
    item.status==='persists'?<p className="rr-said rf-persists"><CircleAlert aria-hidden/>Team reported this again in {where}{counted}</p>:null
  if(item.status==='open') return <div className="rr-verdict"><p className="muted">No change was recorded for this finding before round {current.ordinal}. <a href={'#study/'+previous.id+'/results'}>Record it on round {previous.ordinal}</a></p></div>
  if(!current.responses) return <div className="rr-verdict">{words}<p className="muted">Round {current.ordinal} {current.status==='closed'?'closed without responses.':<>has no responses yet. <a href={'#study/'+current.id+'/invite'}>Review invitations</a></>}</p></div>
  if(item.metric&&!hand&&!item.after?.total)return <p>Wait for answers to this question before deciding.</p>
  const flip=item.status==='verified'?'persists':'verified'
  return <div className="rr-verdict">
    {words}
    {(item.status==='addressed'||here)&&<>
      {item.status==='addressed'&&<p className="rr-ask">Does this issue still need work?</p>}
      {hand&&item.status==='addressed'&&<div className="row rf-hand">
        <input aria-label={'People in round '+current.ordinal} inputMode="numeric" maxLength={3} value={count} onChange={e=>{setCount(e.target.value.replace(/\D/g,''));setError('')}}/>
        <span>of</span>
        <input aria-label={'Responses in round '+current.ordinal} inputMode="numeric" maxLength={3} value={total} onChange={e=>{setTotal(e.target.value.replace(/\D/g,''));setError('')}}/>
        <span>in round {current.ordinal}</span>
      </div>}
      <div className="row">
        {item.status==='addressed'?<>
          <Button tone="soft" busy={busy==='verified'} disabled={!!busy} onClick={()=>void judge('verified')}><CircleCheck/>Mark as resolved</Button>
          <Button tone="soft" busy={busy==='persists'} disabled={!!busy} onClick={()=>void judge('persists')}><CircleAlert/>Still happening</Button>
        </>:<Button tone="ghost" busy={!!busy} onClick={()=>void judge(flip)}>{flip==='verified'?'Mark as resolved':'Mark as still happening'}</Button>}
      </div>
    </>}
    {error&&<Notice kind="error">{error}</Notice>}
  </div>
}

type Detail = {study:Study; threads:Thread[]}
type Sides = [Detail,Detail]

// Even a one-person or 200-person sample uses the same scale. The large round
// button is a touch and keyboard alternative to aiming for individual segments.
function Fan({value,selected}:{value:Count;selected:number}){
  const {count,total}=value
  const sweep=180/total
  return <span className="rr-fan" aria-hidden>
    <span className="rr-enamel" style={{
      background:`conic-gradient(from -90deg, #2852c8 0 ${sweep*count}deg, #c1d1f6 0 180deg, transparent 0)`,
      maskImage:total>24?'none':`repeating-conic-gradient(from -90deg, transparent 0 1deg, black 1deg ${sweep-1}deg, transparent ${sweep-1}deg ${sweep}deg)`
    }}>
      {selected>=0&&<span className="rr-picked" style={{background:`conic-gradient(from ${sweep*selected-90}deg, #0d1b49 0 ${sweep}deg, transparent 0)`}}/>}
    </span>
  </span>
}

function Evidence({detail,threads,index,setIndex,question,quotes,reload}:{detail:Detail;threads:Thread[];index:number;setIndex:(i:number)=>void;question?:Question;quotes:Quote[];reload:()=>Promise<void>}){
  const {study}=detail
  const thread=threads[index]
  const [saved,setSaved]=useState('')
  const [adding,setAdding]=useState(false)
  const selected=question&&thread?.answers[question.id]
  const note=study.questions.find(q=>q.type==='text'&&thread?.answers[q.id]?.trim())
  const words=quotes.find(q=>q.threadId===thread?.id)?.text??(note&&thread?.answers[note.id]?.trim())
  const ratings=study.questions.filter(q=>q.type==='rating'&&q.id!==question?.id&&thread?.answers[q.id])
  if(!thread)return <div className="rr-letter">
    <h3>Round {study.round.ordinal}</h3>
    <p>{!study.responses?(study.status==='closed'?'This round closed without responses.':'No responses yet.'):question?'No answers matched the finding in this group.':'The count was entered by hand. No responses were cited.'}</p>
    <a href={'#study/'+study.id+(study.responses?'/responses':study.status==='closed'?'/results':'/invite')}>{study.responses?'Read all responses':study.status==='closed'?'Open results':'Review invitations'}</a>
  </div>
  return <div className="rr-letter">
    <div className="between rr-navigate">
      <Button tone="soft" aria-label="Previous response" disabled={threads.length<2} onClick={()=>setIndex((index+threads.length-1)%threads.length)}><ChevronLeft/></Button>
      <b>Round {study.round.ordinal} · Answer {index+1} of {threads.length}</b>
      <Button tone="soft" aria-label="Next response" disabled={threads.length<2} onClick={()=>setIndex((index+1)%threads.length)}><ChevronRight/></Button>
    </div>
    <div aria-live="polite" className="rr-answer">
      {words?<><Quotation/><blockquote>{words}</blockquote></>:<h3>{selected||'Response without a written comment'}</h3>}
      {words&&selected&&<p>Chose <strong>{selected}</strong></p>}
      {ratings.map(q=><p key={q.id}>{q.prompt} <strong>{thread.answers[q.id]} of 5</strong></p>)}
    </div>
    <div className="row">
      <a className="ui-btn ui-ink" href={'#study/'+study.id+'/responses/'+thread.id}><MessageCircle/>{thread.messages.length?'Read thread':'Ask a question'} <ArrowRight/></a>
      <Button tone="ghost" onClick={()=>setAdding(true)}><PenLine/>Record a finding</Button>
    </div>
    {adding&&<FindingEditor study={study} threads={detail.threads}
      quote={words?{threadId:thread.id,text:words.slice(0,300).trim()}:undefined}
      close={()=>setAdding(false)} saved={f=>{setSaved(f.id);void reload()}}/>}
    {saved&&<p role="status">Finding saved. <a href={'#study/'+study.id+'/results'}>Open round {study.round.ordinal}</a></p>}
  </div>
}

// Use editorial wording only for the built-in example, never for a team's own study.
// Editing that finding's selection also returns it to the general comparison.
function outcome(item:Item,data:RoundCompare,compatible:boolean){
  const {previous,current}=data
  const {before,after,metric}=item
  if(!compatible||!before?.total||!after?.total||!metric)return null
  const delta=after.count*before.total-before.count*after.total
  const meaning=data.questions.find(q=>q.id==='meaning'&&q.type==='choice')
  const options=meaning?.options
  if(previous.example&&current.example&&item.id==='misread-setting'&&'questionId' in metric&&
     metric.questionId==='meaning'&&options?.length===4&&metric.values.length===3&&
     options.slice(1).every(v=>metric.values.includes(v))){
    const unsure=meaning?.after?.counts?.find(c=>c.value==='I’m not sure')?.count
    const screen=meaning?.after?.counts?.find(c=>c.value==='Hides my balance on this screen')?.count
    if(unsure&&screen&&screen+unsure===after.count&&delta<0&&before.total===after.total){
      const hid=screen===1?'one person':screen+' people'
      const uncertain=unsure===1?'one was':unsure+' were'
      return {
        title:'Fewer people missed what the switch does',
        detail:'In the new group, '+hid+' thought it hid their balance and '+uncertain+' unsure.'
      }
    }
  }
  const direction=delta===0?'was the same':delta>0?'was higher':'was lower'
  return {title:item.statement,detail:'The share matching this finding '+direction+' in round '+current.ordinal+'.'}
}

function compareMetric(item:Item,sides:Sides){
  const metric=item.metric
  const byQuestion=metric&&'questionId' in metric?metric:null
  const questions=sides.map(s=>s.study.questions.find(q=>q.id===byQuestion?.questionId))
  const compatible=!byQuestion||matchingOptions(questions[0],questions[1])
  return {metric,byQuestion,questions,compatible}
}

function Moment({item,data,sides,reload}:{item:Item;data:RoundCompare;sides:Sides;reload:()=>Promise<void>}){
  const {metric,byQuestion,questions,compatible}=compareMetric(item,sides)
  const groups=sides.map(({threads},i)=>{
    if(i===1&&(!byQuestion||!compatible))return []
    // Bring cited responses into view first. The API deliberately uses no submission-time order.
    const cited=(i===0?item.quotes:data.later.flatMap(f=>f.quotes)).map(q=>q.threadId)
    const order=(id:string)=>cited.includes(id)?cited.indexOf(id):cited.length
    return evidenceFor(threads,metric,item.quotes).sort((a,b)=>order(a.id)-order(b.id))
  })
  const [which,setWhich]=useState(groups[1].length?1:0)
  const [index,setIndex]=useState(0)
  const selected=Math.min(index,groups[which].length-1)
  const counts=[item.before,compatible?item.after:null]
  const q=data.questions.find(q=>q.id===byQuestion?.questionId&&q.before)
  const summary=outcome(item,data,compatible)
  const select=(i:number,index=0)=>{setWhich(i);setIndex(index)}
  return <article className="rr-moment">
    <div className="rr-measure">
      <h2>{summary?.title??item.statement}</h2>
      {summary&&<p className="rr-outcome">{summary.detail}</p>}
      {compatible&&q?.previousPrompt&&<p>Round {data.current.ordinal} asked “{q.prompt}”. The wording differs.</p>}
      {!compatible&&<Notice>The question or its answer choices changed. Review both tasks before making a decision.</Notice>}
      <div className="rr-pair">
        {sides.map(({study},i)=>{
          const value=counts[i]
          const answers=groups[i]
          return <button type="button" key={study.id} className="rr-side" aria-pressed={which===i}
            disabled={!answers.length} onClick={()=>select(i)}
            aria-label={'Round '+study.round.ordinal+(value?.total?' · '+value.count+' of '+value.total:'')+(answers.length?' · Read responses':'')}>
            <span className="rr-round">Round {study.round.ordinal}</span>
            {value?.total?<span className="rr-dial">
              <Fan value={value} selected={byQuestion&&which===i?selected:-1}/>
              <b className="rr-big">{value.count}<small> of {value.total}</small></b>
            </span>:<span className="rr-none">{!compatible&&i===1?'Not comparable':!byQuestion?'Not counted yet':'No answers yet'}</span>}
          </button>
        })}
      </div>
    </div>
    <Evidence detail={sides[which]} threads={groups[which]} index={selected} setIndex={setIndex}
      key={which} question={questions[which]} quotes={which===0?item.quotes:[]} reload={reload}/>
    <details className="rr-what">
      <summary>{byQuestion?'See which answers counted':'How the team counted'}</summary>
      <p><b>Round {data.previous.ordinal} finding</b> {item.statement}</p>
      <p>{describe(metric,sides[0].study.questions)}</p>
      {byQuestion&&q&&<table className="rr-breakdown">
      <thead><tr><th>Answers counted</th>{sides.map(({study})=><th key={study.id}>Round {study.round.ordinal}</th>)}</tr></thead>
      <tbody>{byQuestion.values.map(v=><tr key={v}>
        <th scope="row">{q.type==='rating'?'Rated '+v:v}</th>
        {groups.map((threads,i)=>{
          const n=threads.filter(t=>t.answers[byQuestion.questionId]===v).length
          const active=which===i&&threads[selected]?.answers[byQuestion.questionId]===v
          return <td key={i}>{!counts[i]?.total?'—':!n?'0 of '+counts[i]?.total:
            <button type="button" aria-pressed={active} aria-label={'Read “'+v+'” in round '+sides[i].study.round.ordinal}
              onClick={()=>select(i,threads.findIndex(t=>t.answers[byQuestion.questionId]===v))}>{n} of {counts[i]?.total}</button>}</td>
        })}
      </tr>)}</tbody>
      </table>}
    </details>
    {compatible&&<Verdict item={item} data={data} reload={reload}/>}
  </article>
}

function Bars({options,q,sides}:{options:string[];q:RoundCompare['questions'][number];sides:Sides}){
  const choices=sides.map(s=>s.study.questions.find(question=>question.id===q.id&&question.type===q.type)?.options)
  const groups:[string,Summary|null][]=[['before',q.before],['after',q.after]]
  return <div className={'rr-rows'+(q.type==='rating'?' rr-scale':'')}>{options.map(option=><div key={option} className="rr-row">
    <span className="rr-label">{option}</span>
    <div className="rr-bars">{groups.map(([key,s],i)=>{
      const unavailable=q.type==='choice'&&!choices[i]?.includes(option)
      const n=s?.counts?.find(c=>c.value===option)?.count??0
      return <div key={key} className={'rr-bar rr-'+key}>
        {unavailable?<span className="rr-absent">Not offered</span>:s?.answered?<><div className="rr-track" aria-hidden="true"><div style={{width:(s.answered?n/s.answered*100:0)+'%'}}/></div>
          <span>{n} of {s.answered}<span className="screen-reader"> in {key==='before'?'the earlier':'the later'} round</span></span></>:
          <span className="rr-absent">—</span>}
      </div>
    })}</div>
  </div>)}</div>
}

function QuestionPair({q,data,sides}:{q:RoundCompare['questions'][number];data:RoundCompare;sides:Sides}){
  const {previous:p,current:c}=data
  const answered=(s:Summary|null,n:number)=>!s?'Not asked':n?s.answered+' of '+n+' answered':'No responses yet'
  return <article className="rr-q">
    <h3>{q.prompt}</h3>
    {q.previousPrompt&&<p className="muted">Round {p.ordinal} asked {'“'+q.previousPrompt+'”'}</p>}
    {!q.before&&<p className="muted">New in round {c.ordinal}</p>}
    {!q.after&&<p className="muted">Not asked in round {c.ordinal}</p>}
    {q.type==='rating'&&<p className="rr-average">Average <b>{q.before?.average?.toFixed(2)??'—'}</b> in round {p.ordinal}, <b>{q.after?.average?.toFixed(2)??'—'}</b> in round {c.ordinal}</p>}
    {q.options?<Bars options={q.options} q={q} sides={sides}/>:<p className="rr-text">{answered(q.before,p.responses)} in round {p.ordinal}, {q.after?answered(q.after,c.responses)+' in round '+c.ordinal:'not asked in round '+c.ordinal}.{' '}
      {q.before&&<a href={'#study/'+p.id+'/responses'}>Read round {p.ordinal}</a>}{q.before&&q.after&&' · '}{q.after&&<a href={'#study/'+c.id+'/responses'}>Read round {c.ordinal}</a>}</p>}
    {q.options&&(q.before?.skipped||q.after?.skipped)?<p className="muted">Bars use the people who answered. {q.before?.skipped??0} skipped in round {p.ordinal}, {q.after?.skipped??0} in round {c.ordinal}.</p>:null}
  </article>
}

export function RoundsPage({id}:{id:string}){
  const [loaded,setLoaded]=useState<{data:RoundCompare;sides:Sides}>()
  const [error,setError]=useState('')
  async function load(){
    setError('')
    try{
      const data=await api<RoundCompare>('compareRounds',{id})
      const sides=await Promise.all([api<Detail>('results',{id:data.previous.id}),api<Detail>('results',{id})])
      // If submissions arrived between reads, do not attach newer quotes to outdated totals.
      if(data.previous.responses!==sides[0].threads.length||data.current.responses!==sides[1].threads.length)
        throw new Error('More responses just arrived. Refresh to compare the latest groups.')
      setLoaded({data,sides})
    }catch(e){setError((e as Error).message)}
  }
  useEffect(()=>{void load()},[id])
  if(error) return <Notice kind="error">{error} <button className="link" onClick={()=>void load()}>Retry</button></Notice>
  if(!loaded) return <p role="status">Comparing rounds…</p>
  const {data,sides}=loaded
  const {previous:p,current:c}=data
  const counted=data.findings.filter(f=>f.metric)
  const plain=data.findings.filter(f=>!f.metric)
  const state=(s:Study)=>s.status==='closed'?'Closed':s.responses===s.capacity?'Complete':'Open'
  const ready=!!c.responses&&data.findings.some(f=>{
    const {byQuestion,compatible}=compareMetric(f,sides)
    return f.status==='addressed'&&compatible&&(!byQuestion||f.after?.total)
  })
  const originalLabel=p.example&&c.example&&sides[0].study.task.includes('Auto-shield incoming funds   [On]')?
    '“Auto-shield incoming funds”':''
  const renamed=originalLabel&&data.changeNote.startsWith('Renamed the switch to ')
  return <div className="rr">
    <nav className="rs-back row" aria-label="Study navigation">
      <a href="#studio"><ChevronLeft size={16}/> Studies</a>
      <a href={'#study/'+c.id+'/results'}>{c.title}</a>
    </nav>
    <div className="between rr-heading">
      <h1>Round comparison</h1>
      <div className="row">{sides.map(({study})=><a key={study.id} href={'#study/'+study.id+'/results'}>
        Round {study.round.ordinal} · {state(study)} <ArrowRight size={15}/>
      </a>)}</div>
    </div>
    <p className="rr-context">
      {c.example&&p.example&&p.responses===c.responses?'A different group of '+p.responses+' tried each version. Synthetic responses.':<>
        Separate invitation groups · {p.responses} {p.example?'synthetic ':''}{p.responses===1?'response':'responses'} in round {p.ordinal} and {c.responses} {c.example?'synthetic ':''}{c.responses===1?'response':'responses'} in round {c.ordinal}. Responses aren’t paired across rounds.
      </>}
    </p>
    <section className="rr-note">
      <p><b>What changed</b> {renamed?data.changeNote.replace('the switch',originalLabel):data.changeNote}</p>
      <details><summary>See both tasks</summary>
        <div>{sides.map(({study})=><div key={study.id}>
          <h3>Round {study.round.ordinal} · {when(study.created)}</h3>
          <p>{study.task}</p>
        </div>)}</div>
      </details>
    </section>
    {ready&&<p className="rr-next"><b>Decision pending</b> Read the responses, then assess the change.</p>}
    {counted.map(item=><Moment key={item.id} item={item} data={data} sides={sides} reload={load}/>)}
    {plain.length>0&&<section className="rr-plain"><h2>Other findings from round {p.ordinal}</h2>
      {plain.map(item=><div key={item.id} className="rr-other"><h3>{item.statement}</h3>{item.quotes.map(q=><Citation key={q.threadId+q.text} id={p.id} quote={q}/>)}<Verdict item={item} data={data} reload={load}/></div>)}</section>}
    {!data.findings.length&&<p className="rr-empty">Round {p.ordinal} has no findings. <a href={'#study/'+p.id+'/results'}>Record one on round {p.ordinal}</a> to see it measured in both rounds.</p>}
    <MemoEvidence groups={sides.map(side=>side.study)}/>
    <details className="rr-questions"><summary>Compare all questions</summary>
      <div className="rr-key" aria-hidden="true"><span className="rr-before">Round {p.ordinal}</span><span className="rr-after">Round {c.ordinal}</span></div>
      {data.questions.map(q=><QuestionPair key={q.id+q.type} q={q} data={data} sides={sides}/>)}
    </details>
    {data.later.length>0&&<section className="rr-later">
      <h2>Found in round {c.ordinal}</h2>
      {data.later.map(f=><div key={f.id} className="rr-other"><h3>{f.statement}</h3>
        {f.measure&&f.measure.total>0&&<p className="muted">{f.measure.count} of {f.measure.total}. {describe(f.metric,sides[1].study.questions)}</p>}
        {f.quotes.map(q=><Citation key={q.threadId+q.text} id={c.id} quote={q}/>)}</div>)}
      <a className="ui-btn ui-soft" href={'#study/'+c.id+'/results'}><RotateCw/>Work on round {c.ordinal}</a>
    </section>}
    <div className="rr-fine">
      <p>A person with another invitation could take part twice. A difference between rounds can reflect who answered, as well as what changed.</p>

    </div>
  </div>
}

export default RoundsPage
