import {useState,useEffect} from 'react'
import {ChartColumn, ChevronLeft, Download, Send, MessagesSquare} from 'lucide-react'
import {api, Button, Empty, Intro, Notice, saveJSON, when} from './ui'
import type {Study,Thread,Answers,Question} from '../shared/types'

type Report = {study:Study,answers:Answers[]}
type Metric = {label:string,count:number,total:number}
const rate = (a:number,b:number)=>b?Math.round(100*a/b)+'%':'—'
const countLabel = (count:number,label:string)=>count+' '+label+(count===1?'':'s')
function Bars({rows}:{rows:Metric[]}) {
  return <div className="rs-bars">{rows.map(({label,count,total},i)=>
    <div key={i}>
      <div className="between"><span>{label}</span><b>{count} / {total} · {rate(count,total)}</b></div>
      <progress aria-label={label} value={count} max={total||1}/>
    </div>)}</div>
}
function Group({reports}:{reports:Report[]}){
  const memo=reports.some(r=>r.study.memoTest)
  return <div className="rs-groups" style={{gridTemplateColumns:'repeat('+reports.length+',minmax(0,1fr))'}}>
    {reports.map(({study:s},i)=><article className={'panel rs-block stack rs-color'+i} key={s.id}>
      {reports.length>1 && <a href={'#study/'+s.id} className="rs-cohort">{s.title}{s.example?' (example)':''}</a>}
      <h3>Submission rate</h3>
      <strong className="rs-figure">{rate(s.responses,s.invited)}</strong>
      <p>{countLabel(s.responses,'response')} from {countLabel(s.invited,'invitation')} created</p>
      <div className="rs-rule stack">
        <h3>Reward payments</h3>
        <p>{s.stats.claimed} claimed · {s.stats.submitted} sent · {s.stats.confirmed} confirmed</p>
        {memo && (s.memoTest?<Bars rows={[
          {label:'Optional memo phrase returned',count:s.stats.acknowledged,total:s.stats.confirmed}
        ]}/>:<p className="muted">No memo task</p>)}
      </div>
    </article>)}
  </div>
}
function AnswersChart({q,answers}:{q:Question,answers:Answers[]}){
  const replies=answers.map(a=>a[q.id]).filter(v=>v?.trim())
  if(!replies.length)return <p className="muted">No answers yet</p>
  const rating=q.type==='rating'
  const choices=rating?['1','2','3','4','5']:q.options
  return <div className="stack">
    <p>{rating && <strong>{(replies.reduce((n,v)=>n+Number(v),0)/replies.length).toFixed(2)} / 5 average · </strong>}{replies.length} answered · {answers.length-replies.length} skipped</p>
    {choices?<Bars rows={choices.map(label=>({label,count:replies.filter(v=>v===label).length,total:replies.length}))}/>:
      <details><summary>Read written answers</summary>{replies.map((v,i)=><p className="rs-rule" key={i}>{v}</p>)}</details>}
  </div>
}
function summarize(reports:Report[]){
  const grouped=new Map<string,Map<string,Question>>()
  for(const {study:s} of reports){
    const seen=new Map<string,number>()
    for(const q of s.questions){
      const base=JSON.stringify([q.type,q.prompt,q.options,q.required])
      const index=seen.get(base)||0
      seen.set(base,index+1)
      const key=base+index
      if(!grouped.has(key))grouped.set(key,new Map())
      grouped.get(key)!.set(s.id,q)
    }
  }
  return grouped
}
function Charts({reports}:{reports:Report[]}){
  const compare=reports.length>1
  return <div className="stack">
    <Group reports={reports}/>
    {reports.some(r=>r.study.memoTest) && <p className="muted">Memo counts use confirmed payments. Someone may read a memo without returning the phrase. Counts can change as payments settle.</p>}
    {compare && <p>Questions line up when wording, type, options and required status match. Compare tasks and sample sizes before drawing conclusions.</p>}
    {Array.from(summarize(reports)).map(([key,questions],i)=><section key={key} className="panel rs-block stack">
      <h3>{i+1}. {Array.from(questions.values())[0].prompt}</h3>
      <div className="rs-groups" style={{gridTemplateColumns:'repeat('+reports.length+',minmax(0,1fr))'}}>
        {reports.map(({study:s,answers},j)=>{
          const q=questions.get(s.id)
          return <div key={s.id} className={'rs-color'+j}>
            {compare && <div className="rs-cohort">{s.title}</div>}
            {q?<AnswersChart q={q} answers={answers}/>:<p className="muted">Not asked</p>}
          </div>
        })}
      </div>
    </section>)}
  </div>
}
export function Results({study,threads}:{study:Study,threads:Thread[]}){
  return <div className="stack">
    <div className="between"><h2>Study results</h2>
      <Button tone="soft" onClick={()=>{location.hash='compare/'+study.id}}><ChartColumn/> Compare studies</Button>
    </div>
    {!threads.length && <Empty title="No responses yet"><a href={'#study/'+study.id+'/invite'}>Review invitations</a></Empty>}
    {threads.length>0 && <Charts reports={[{study,answers:threads.map(t=>t.answers)}]}/>}
  </div>
}

export function Comparison({studies}:{studies:Study[]}){
  const first=studies.find(s=>s.id===location.hash.split('/')[1])||studies[0]
  const [ids,setIds]=useState(()=>first?[first,...studies.filter(s=>s.id!==first.id && s.example===first.example).slice(0,1)].map(s=>s.id):[])
  const [reports,setReports]=useState<Report[]>()
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    setError('')
    setReports(undefined)
    if(ids.length>=2)Promise.all(ids.map(id=>api<Report>('report',{id}))).then(r=>{if(active)setReports(r)}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[ids])
  return <>
    <div className="rs-back"><a href="#studio"><ChevronLeft size={16}/> Studies</a></div>
    <Intro title="Compare studies" actions={reports && <Button onClick={()=>saveJSON('comparison.json',reports)}><Download/> Export reports</Button>}>Choose two or three studies. Each study represents a separate cohort.</Intro>
    <div className="stack">
      <div className="panel rs-block rs-selectors">{studies.map(s=><label className="row" key={s.id}>
        <input type="checkbox" checked={ids.includes(s.id)} disabled={ids.length>=3 && !ids.includes(s.id)}
          onChange={e=>setIds(e.target.checked?[...ids,s.id]:ids.filter(id=>id!==s.id))}/>
        <span>{s.title}{s.example?' (example)':''}<small className="muted">{when(s.created)} · {countLabel(s.responses,'response')}</small></span>
      </label>)}</div>
      {studies.length<2?<Empty title="A second study is needed"><a href="#new">Create a study</a></Empty>:
        ids.length<2?<p>Select at least two studies.</p>:error?<Notice kind="error">{error} <button className="link" onClick={()=>setIds([...ids])}>Retry</button></Notice>:
        reports?<Charts reports={reports}/>:<p role="status">Loading reports…</p>}
    </div>
  </>
}

export function Responses({study,threads,update}:{study:Study,threads:Thread[],update:(t:Thread)=>void}){
  const [selected,setSelected]=useState('')
  const [filter,setFilter]=useState('')
  const [drafts,setDrafts]=useState<Record<string,string>>({})
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  if(!threads.length)return <Empty title="No conversations yet">Open a response here after someone submits.</Empty>
  const items=threads.filter(t=>[...Object.values(t.answers),...t.messages.map(m=>m.text)].some(v=>v.toLowerCase().includes(filter.toLowerCase()))||!filter)
  const t=items.find(t=>t.id===selected)||items[0]
  const draft=drafts[t?.id]||''
  async function send(){
    setBusy(true);setError('')
    try{
      update(await api<Thread>('followup',{id:study.id,threadId:t.id,text:draft.trim()}))
      setDrafts({...drafts,[t.id]:''})
    }catch(e){setError((e as Error).message+' Refresh before resending.')}
    finally{setBusy(false)}
  }
  return <div className="rs-inbox">
    <aside className="stack">
      <input type="search" aria-label="Search responses and messages" placeholder="Search responses and messages" disabled={busy} value={filter} onChange={e=>{setFilter(e.target.value);setError('')}}/>
      <div className="rs-threads">{items.map(x=><button key={x.id} disabled={busy} aria-pressed={t.id===x.id} onClick={()=>{setSelected(x.id);setError('')}}>
        <strong>Response {x.id.slice(0,6)}</strong>
        <span>{x.messages.at(-1)?.text||study.questions.filter(q=>q.type==='text').map(q=>x.answers[q.id]).find(Boolean)||Object.values(x.answers).filter(Boolean).join(' · ')||'No written answers'}</span>
        <small>{drafts[x.id]?'Draft · ':''}{x.messages.at(-1)?.from==='participant'?'Participant replied':countLabel(x.messages.length,'message')}</small>
      </button>)}</div>
    </aside>
    {t?<div className="panel rs-block stack">
      <h2>Response {t.id.slice(0,6)}</h2>
      {study.questions.map(q=><div key={q.id} className="rs-rule"><strong>{q.prompt}</strong>
        <p>{t.answers[q.id]?t.answers[q.id]+(q.type==='rating'?' / 5':''):'Skipped'}</p></div>)}
      <h3 className="row"><MessagesSquare/> Private follow-up</h3>
      <p className="muted">The participant can return with their conversation pass. Keep names, contact details and wallet information out of this thread.</p>
      {t.messages.map((m,i)=><div key={i} className={'rs-message rs-'+m.from}><b>{m.from==='participant'?'Participant':'Research team'}</b><p>{m.text}</p></div>)}
      <textarea aria-label="Follow-up message" placeholder="Ask about their experience…" value={draft} disabled={busy} rows={3} maxLength={2000} onChange={e=>setDrafts({...drafts,[t.id]:e.target.value})}/>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="between"><small>{draft.length} / 2000</small><Button disabled={busy||!draft.trim()} busy={busy} onClick={send}><Send/> Send message</Button></div>
    </div>:<p>No matching responses.</p>}
  </div>
}

