import {useState,useEffect} from 'react'
import {ChartColumn, ChevronLeft, Download, Send, MessagesSquare} from 'lucide-react'
import {api, Button, Empty, Intro, Notice, saveJSON, when} from './ui'
import type {Study,Thread,Answers,Question} from '../shared/types'

type Report = {study:Study,answers:Answers[]}
const countLabel = (count:number,label:string)=>count+' '+label+(count===1?'':'s')
const letter=(i:number)=>'ABC'[i]
const rate=(n:number,total:number)=>total?(100*n/total).toFixed(total>100?1:0)+'%':'—'

function Finding({reports,questions,index}:{reports:Report[],questions:Map<string,Question>,index:number}){
  const q=[...questions.values()][0]
  const multiple=reports.length>1
  const data=reports.map(({study,answers},i)=>{
    const match=questions.get(study.id)
    const values=match?answers.map(a=>a[match.id]).filter(v=>v?.trim()):[]
    return {i,match,values,total:values.length,skips:answers.length-values.length}
  })
  const choices=q.type==='rating'?['1','2','3','4','5']:q.options
  const counts=(option:string)=>data.map(d=>d.values.filter(v=>v===option).length)
  const leader=choices?.map(option=>({option,count:counts(option).reduce((n,v)=>n+v,0)}))
    .sort((a,b)=>b.count-a.count)[0]
  const answered=data.some(d=>d.total)
  const [one]=data
  return <section className="rs-finding">
    <div className="rs-find-text">
      <h3><i>{String(index+1).padStart(2,'0')}</i>{q.prompt}</h3>
      {!answered?<p>No answers yet{!multiple && one.skips>0?' · '+one.skips+' skipped':''}</p>:q.type==='text'?<p>{data.map(d=>d.match&&<span key={d.i}>{multiple && letter(d.i)+' · '}{countLabel(d.total,'written answer')}, {d.skips} skipped<br/></span>)}</p>:
        <div className="rs-verdict">
          {q.type==='choice' && leader && <p>Chose “{leader.option}”</p>}
          {q.type==='rating' && <p>Average rating out of 5</p>}
          <div className="rs-display">{data.map(({i,total,values,match})=>match&&<div key={i} className={'rs-series'+i}>
            {multiple && <b>{letter(i)}</b>}
            <strong>{!total?'—':q.type==='rating'?(values.reduce((n,v)=>n+Number(v),0)/total).toFixed(2):
              <>{counts(leader!.option)[i]} <em>of</em> {total}</>}</strong>
          </div>)}</div>
          {!multiple && <span>{one.total} answered · {one.skips} skipped</span>}
        </div>}
    </div>
    <div className={q.type==='rating'?'rs-plot rs-rating':'rs-plot'}>
      {choices?choices.map(option=><div className="rs-option" key={option}>
        <strong>{option}</strong>
        {data.map(({i,total,match})=>{
          const n=counts(option)[i]
          return <div className={'rs-bar rs-series'+i} key={i}>
            {multiple && <b>{letter(i)}</b>}
            {!match || !total?<span>{match?'No answers':'Not asked'}</span>:<>
              <div className="rs-track" aria-hidden="true"><div style={{width:n/total*100+'%'}}/>
                {total<=20 && <div className="rs-notches" style={{backgroundSize:100/total+'% 100%'}}/>}</div>
              <span>{n} / {total}</span><b>{rate(n,total)}</b>
            </>}
          </div>
        })}
      </div>):data.map(({i,values,match,total})=><div key={i} className="rs-quotes">
        {multiple && <b>{reports[i].study.title}</b>}
        {!match?'Not asked':!total?'No written answers':<>
          <blockquote>{values[0]}</blockquote>
          {total>1 && <details><summary>Read {total-1} more</summary>
            {values.slice(1).map((v,j)=><blockquote key={j}>{v}</blockquote>)}</details>}
        </>}
      </div>)}
      {multiple && choices && <div className="rs-skips">{data.map(d=>d.match&&<span key={d.i}>{letter(d.i)} · {d.total} answered, {d.skips} skipped</span>)}</div>}
    </div>
  </section>
}

function Totals({reports}:{reports:Report[]}){
  const memo=reports.some(r=>r.study.memoTest)
  return <section className="rs-totals">
    <h3>Participation &amp; rewards</h3>
    <table>
      <thead><tr><th scope="col">Study totals</th>{reports.map(({study:s},i)=><th scope="col" key={s.id}>{reports.length>1?letter(i):'Count'}</th>)}</tr></thead>
      <tbody>{['Invitations created','Responses received','Rewards claimed','Payments sent','Payments confirmed',...(memo?['Memo phrases returned']:[])].map((row,index)=>
        <tr key={row}><th scope="row">{row}</th>{reports.map(({study:s})=><td key={s.id}>
          {[s.invited,s.responses,s.stats.claimed,s.stats.submitted,s.stats.confirmed,s.memoTest?s.stats.acknowledged+' / '+s.stats.confirmed:'Off'][index]}
          {index===1 && s.invited>0 && <small> ({rate(s.responses,s.invited)})</small>}
          {index===5 && s.memoTest && s.stats.confirmed>0 && <small> ({rate(s.stats.acknowledged,s.stats.confirmed)})</small>}
        </td>)}</tr>)}</tbody>
    </table>
    {memo && <details><summary>How to read memo returns</summary><p>The denominator counts confirmed payments. Returning the phrase is optional. Someone who didn’t return it may still have read the memo.</p></details>}
  </section>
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
  const [first]=reports
  return <div className="rs-report">
    <div className="rs-mast">
      <h2>{compare?'Side by side':'Study results'}</h2>
      {!compare && <>
        <span>{countLabel(first.study.responses,'response')} · {countLabel(first.study.questions.length,'question')}</span>
        <button className="rs-compare" onClick={()=>{location.hash='compare/'+first.study.id}}><ChartColumn size={18}/> Compare studies</button>
      </>}
      {compare && <details><summary>How questions match</summary><p>Wording, type, options and required status must match. Check each study’s task before interpreting differences.</p></details>}
    </div>
    {compare && <div className="rs-key">{reports.map(({study:s},i)=>
      <a key={s.id} className={'rs-series'+i} href={'#study/'+s.id+'/results'}><b>{letter(i)}</b>
        <span>{s.title}<small>{s.example?'Example · ':''}{countLabel(s.responses,'response')}</small></span>
      </a>)}</div>}
    {!compare && !first.answers.length?<div className="rs-blank">
      <h3>No responses yet</h3>
      <a href={'#study/'+first.study.id+'/invite'}>Review invitations</a>
    </div>:Array.from(summarize(reports)).map(([key,questions],index)=>
      <Finding key={key} questions={questions} reports={reports} index={index}/>)}
    <Totals reports={reports}/>
  </div>
}
export function Results({study,threads}:{study:Study,threads:Thread[]}){
  return <Charts reports={[{study,answers:threads.map(t=>t.answers)}]}/>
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
    <Intro title="Compare studies" actions={reports && <Button onClick={()=>saveJSON('comparison.json',reports)}><Download/> Export reports</Button>}></Intro>
    <div className="stack">
      <details className="rs-picker" open={ids.length<2}><summary>Choose studies ({ids.length} selected, up to 3)</summary><div className="rs-selectors">{studies.map(s=><label className="row" key={s.id}>
        <input type="checkbox" checked={ids.includes(s.id)} disabled={ids.length>=3 && !ids.includes(s.id)}
          onChange={e=>setIds(e.target.checked?[...ids,s.id]:ids.filter(id=>id!==s.id))}/>
        <span>{s.title}{s.example?' (example)':''}<small className="muted">{when(s.created)} · {countLabel(s.responses,'response')}</small></span>
      </label>)}</div></details>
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





