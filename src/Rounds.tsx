import {useEffect, useState} from 'react'
import {ArrowDown, ArrowRight, ArrowUp, ChevronLeft, CircleAlert, CircleCheck, Equal, RotateCw} from 'lucide-react'
import type {Count, Question, RoundCompare, Summary} from '../shared/types'
import {api, Button, Intro, Notice, when} from './ui'
import {describe, Units} from './Findings'
import './rounds.css'

type Item = RoundCompare['findings'][number]
const share = (c:Count)=>c.total?c.count/c.total:0
const percent = (c:Count)=>Math.round(share(c)*100)+'%'

// How the later round moved, in people when both rounds asked the same number, otherwise in shares.
function Shift({before,after}:{before:Count;after:Count}){
  const same=before.total===after.total
  const delta=same?after.count-before.count:Math.round((share(after)-share(before))*100)
  const Icon=delta<0?ArrowDown:delta>0?ArrowUp:Equal
  const amount=Math.abs(delta)
  return <p className="rr-shift"><Icon aria-hidden/>{!delta?'No change':same?amount+(amount===1?' person ':' people ')+(delta<0?'fewer':'more'):
    percent(before)+' before, '+percent(after)+' after'}</p>
}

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
    if(hand&&!(/^\d+$/.test(count)&&/^\d+$/.test(total)&&Number(count)<=Number(total)&&Number(total)>0)){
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
  const words=item.status==='verified'?<p className="rr-said rf-fixed"><CircleCheck aria-hidden/>Fixed in {where}{counted}</p>:
    item.status==='persists'?<p className="rr-said rf-persists"><CircleAlert aria-hidden/>Still happening in {where}{counted}</p>:null
  if(item.status==='open') return <div className="rr-verdict"><p className="muted">No change was recorded for this finding before round {current.ordinal}. <a href={'#study/'+previous.id+'/results'}>Record it on round {previous.ordinal}</a></p></div>
  if(!current.responses) return <div className="rr-verdict">{words}<p className="muted">Round {current.ordinal} has no responses yet. <a href={'#study/'+current.id+'/invite'}>Invite people</a> and check the finding once they have answered.</p></div>
  const flip=item.status==='verified'?'persists':'verified'
  return <div className="rr-verdict">
    {words}
    {(item.status==='addressed'||here)&&<>
      {item.status==='addressed'&&<p className="rr-ask">Did the change fix it?</p>}
      {hand&&item.status==='addressed'&&<div className="row rf-hand">
        <input aria-label={'People in round '+current.ordinal} inputMode="numeric" maxLength={3} value={count} onChange={e=>{setCount(e.target.value.replace(/\D/g,''));setError('')}}/>
        <span>of</span>
        <input aria-label={'Responses in round '+current.ordinal} inputMode="numeric" maxLength={3} value={total} onChange={e=>{setTotal(e.target.value.replace(/\D/g,''));setError('')}}/>
        <span>in round {current.ordinal}</span>
      </div>}
      <div className="row">
        {item.status==='addressed'?<>
          <Button busy={busy==='verified'} disabled={!!busy} onClick={()=>void judge('verified')}><CircleCheck/>It’s fixed</Button>
          <Button tone="soft" busy={busy==='persists'} disabled={!!busy} onClick={()=>void judge('persists')}><CircleAlert/>Still happening</Button>
        </>:<Button tone="ghost" busy={!!busy} onClick={()=>void judge(flip)}>{flip==='verified'?'Mark as fixed':'Mark as still happening'}</Button>}
      </div>
    </>}
    {error&&<Notice kind="error">{error}</Notice>}
  </div>
}

function Moment({item,data,questions,reload}:{item:Item;data:RoundCompare;questions:Question[];reload:()=>Promise<void>}){
  const {previous,current}=data
  const sides:[string,typeof previous,Count|null][]=[['before',previous,item.before],['after',current,item.after]]
  const both=item.before&&item.after&&item.after.total>0
  return <article className="rr-moment">
    <h2>{item.statement}</h2>
    {item.metric&&<p className="rr-what">{describe(item.metric,questions)}</p>}
    <div className="rr-pair">
      {sides.map(([key,round,value])=><div key={key} className={'rr-side rr-side-'+key}>
        <span className="rr-round">Round {round.ordinal}</span>
        {value&&value.total>0?<>
          <b className="rr-big">{value.count}<small> of {value.total}</small></b>
          <Units value={value} tone={key==='after'?'blue':'ink'}/>
        </>:<p className="rr-none">{key==='after'&&item.metric&&!('questionId' in item.metric)?'Not counted yet':item.metric?'No answers yet':'No count recorded'}</p>}
      </div>)}
      <div className="rr-middle">{both?<Shift before={item.before!} after={item.after!}/>:<ArrowRight aria-hidden className="rr-arrow"/>}</div>
      {item.quotes.length>0&&<div className="rr-quotes" aria-label={'Said in round '+previous.ordinal}>{item.quotes.slice(0,2).map(q=><blockquote key={q.threadId+q.text}>{q.text}</blockquote>)}</div>}
      <Verdict item={item} data={data} reload={reload}/>
    </div>
  </article>
}

function Bars({options,q}:{options:string[];q:RoundCompare['questions'][number]}){
  const groups:[string,Summary|null][]=[['before',q.before],['after',q.after]]
  return <div className={'rr-rows'+(q.type==='rating'?' rr-scale':'')}>{options.map(option=><div key={option} className="rr-row">
    <span className="rr-label">{option}</span>
    <div className="rr-bars">{groups.map(([key,s])=>{
      const n=s?.counts?.find(c=>c.value===option)?.count??0
      return <div key={key} className={'rr-bar rr-'+key}>
        {s&&s.answered+s.skipped>0?<><div className="rr-track" aria-hidden="true"><div style={{width:(s.answered?n/s.answered*100:0)+'%'}}/></div>
          <span>{n}<span className="screen-reader"> of {s.answered} in {key==='before'?'the earlier':'the later'} round</span></span></>:
          <span className="rr-absent">—</span>}
      </div>
    })}</div>
  </div>)}</div>
}

function QuestionPair({q,data}:{q:RoundCompare['questions'][number];data:RoundCompare}){
  const {previous:p,current:c}=data
  const answered=(s:Summary|null,n:number)=>!s?'Not asked':n?s.answered+' of '+n+' answered':'No responses yet'
  return <article className="rr-q">
    <h3>{q.prompt}</h3>
    {q.previousPrompt&&<p className="muted">Round {p.ordinal} asked {'“'+q.previousPrompt+'”'}</p>}
    {!q.before&&<p className="muted">New in round {c.ordinal}</p>}
    {!q.after&&<p className="muted">Not asked in round {c.ordinal}</p>}
    {q.type==='rating'&&<p className="rr-average">Average <b>{q.before?.average?.toFixed(2)??'—'}</b> in round {p.ordinal}, <b>{q.after?.average?.toFixed(2)??'—'}</b> in round {c.ordinal}</p>}
    {q.options?<Bars options={q.options} q={q}/>:<p className="rr-text">{answered(q.before,p.responses)} in round {p.ordinal}, {q.after?answered(q.after,c.responses)+' in round '+c.ordinal:'not asked in round '+c.ordinal}.{' '}
      {q.before&&<a href={'#study/'+p.id+'/responses'}>Read round {p.ordinal}</a>}{q.before&&q.after&&' · '}{q.after&&<a href={'#study/'+c.id+'/responses'}>Read round {c.ordinal}</a>}</p>}
    {q.options&&(q.before?.skipped||q.after?.skipped)?<p className="muted">Bars use the people who answered. {q.before?.skipped??0} skipped in round {p.ordinal}, {q.after?.skipped??0} in round {c.ordinal}.</p>:null}
  </article>
}

export function RoundsPage({id}:{id:string}){
  const [data,setData]=useState<RoundCompare>()
  const [error,setError]=useState('')
  async function load(){
    setError('')
    try{setData(await api<RoundCompare>('compareRounds',{id}))}
    catch(e){setError((e as Error).message)}
  }
  useEffect(()=>{void load()},[id])
  if(error&&!data) return <Notice kind="error">{error} <button className="link" onClick={()=>void load()}>Retry</button></Notice>
  if(!data) return <p role="status">Comparing rounds…</p>
  const {previous:p,current:c}=data
  // Findings were written against the earlier round's wording.
  const questions:Question[]=data.questions.map(q=>({id:q.id,type:q.type,prompt:q.previousPrompt??q.prompt,options:q.options??undefined,required:true}))
  const counted=data.findings.filter(f=>f.metric)
  const plain=data.findings.filter(f=>!f.metric)
  return <div className="rr">
    <div className="rs-back"><a href={'#study/'+c.id+'/results'}><ChevronLeft size={16}/> Round {c.ordinal}</a></div>
    <Intro title={c.title} actions={<a className="ui-btn ui-soft" href={'#study/'+p.id+'/results'}>Open round {p.ordinal}</a>}>
      Round {p.ordinal} and round {c.ordinal} compared. {p.responses} and {c.responses} {c.responses===1?'response':'responses'}{c.example?', all synthetic':''}.
    </Intro>
    <section className="rr-change" aria-labelledby="rr-change">
      <div className="rr-when"><b>Round {p.ordinal}</b><span>{when(p.created)}</span></div>
      <div className="rr-note"><h2 id="rr-change">What changed</h2><p>{data.changeNote}</p></div>
      <div className="rr-when"><b>Round {c.ordinal}</b><span>{when(c.created)}</span></div>
    </section>
    {counted.map(item=><Moment key={item.id} item={item} data={data} questions={questions} reload={load}/>)}
    {plain.length>0&&<section className="rr-plain"><h2>Other findings from round {p.ordinal}</h2>
      {plain.map(item=><div key={item.id} className="rr-other"><h3>{item.statement}</h3><Verdict item={item} data={data} reload={load}/></div>)}</section>}
    {!data.findings.length&&<p className="rr-empty">Round {p.ordinal} has no findings. <a href={'#study/'+p.id+'/results'}>Record one on round {p.ordinal}</a> to see it measured in both rounds.</p>}
    <section className="rr-questions" aria-labelledby="rr-questions">
      <div className="between"><h2 id="rr-questions">Every question in both rounds</h2>
        <div className="rr-key" aria-hidden="true"><span className="rr-before">Round {p.ordinal}</span><span className="rr-after">Round {c.ordinal}</span></div></div>
      {data.questions.map(q=><QuestionPair key={q.id+q.type} q={q} data={data}/>)}
    </section>
    {data.later.length>0&&<section className="rr-later">
      <h2>Found in round {c.ordinal}</h2>
      {data.later.map(f=><div key={f.id} className="rr-other"><h3>{f.statement}</h3>
        {f.measure&&f.measure.total>0&&<p className="muted">{f.measure.count} of {f.measure.total}. {describe(f.metric,questions)}</p>}</div>)}
      <a className="ui-btn ui-soft" href={'#study/'+c.id+'/results'}><RotateCw/>Work on round {c.ordinal}</a>
    </section>}
    <div className="rr-fine">
      <p>Each round used its own invitations, and nothing links a person in one round to the next. These are two groups of people, so treat a small difference as a hint rather than proof.</p>
      {(p.example||c.example)&&<p>The answers in this example are synthetic. No rewards were issued for them.</p>}
    </div>
  </div>
}

export default RoundsPage
