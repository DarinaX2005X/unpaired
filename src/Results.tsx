import {useState,useEffect} from 'react'
import {ChevronDown, ChevronLeft, Download, Lightbulb} from 'lucide-react'
import {api, Button, Empty, Intro, Notice, Reply, saveJSON, when} from './ui'
import {Quotation} from './Field'
import type {Study,Thread,Answers,Question} from '../shared/types'
export {Quotation} from './Field'

type Report = {study:Study,answers:Answers[]}
const countLabel = (count:number,label:string)=>count+' '+label+(count===1?'':'s')
const rate=(n:number,total:number)=>total?(100*n/total).toFixed(total>100?1:0)+'%':'—'

function Finding({reports,questions,percent}:{reports:Report[],questions:Map<string,Question>,percent:boolean}){
  const q=[...questions.values()][0]
  const data=reports.map(({study,answers})=>{
    const match=questions.get(study.id)
    const values=match?answers.map(a=>a[match.id]).filter(v=>v?.trim()):[]
    const total=values.length
    return {id:study.id,match,values,total,skips:answers.length-total}
  })
  const choices=q.type==='rating'?['1','2','3','4','5']:q.options
  const skipped=data.some(d=>d.match&&d.skips)
  // A count of two must occupy the same width in both studies. Percentages
  // answer a different question, using each group's non-empty answers.
  const scale=Math.max(...data.map(d=>d.total))
  const average=q.type==='rating'
  // Keep an absent question distinct from one that nobody answered.
  const missing=(asked:boolean)=>asked?'No answers':'Not asked'
  return <tbody className="rs-finding">
    <tr><th scope="rowgroup" colSpan={reports.length+1}><h2>{q.prompt}</h2></th></tr>
    {skipped&&<tr className="rs-skips"><th scope="row">Answered{percent&&<small>Percentages exclude skipped responses.</small>}</th>
      {data.map(d=><td key={d.id}>{d.match?<>{d.total}{d.skips>0&&<small> ({d.skips} skipped)</small>}</>:'—'}</td>)}
    </tr>}
    {average&&<tr className="rs-average"><th scope="row">Average out of 5</th>
      {data.map(d=><td key={d.id}>{d.total?(d.values.reduce((n,v)=>n+Number(v),0)/d.total).toFixed(2):'—'}</td>)}
    </tr>}
    {choices?choices.map((option,index)=>
      <tr key={option}>
        <th scope="row">{option}</th>
        {data.map(({id,total,match,values},i)=>{
          if(!total)return index===0?<td key={id} rowSpan={choices.length} className="rs-absent">{missing(!!match)}</td>:null
          const n=values.filter(v=>v===option).length
          const label=n+' of '+total+' ('+rate(n,total)+')'
          return <td key={id} className={'rs-series'+i}>
            <div className="rs-bar" title={label}>
              <b>{percent?rate(n,total):n}</b>
              <span className="screen-reader">{percent?' ('+n+' of '+total+')':' of '+total}</span>
              <div className="rs-track" aria-hidden="true"><div style={{width:n/(percent?total:scale)*100+'%'}}/></div>
            </div>
          </td>
        })}
      </tr>
    ):<tr className="rs-writing"><th scope="row">Written answers</th>
      {data.map(({id,values,total,match})=><td key={id}>
        {!total?missing(!!match):<>
          <blockquote>{values[0]}</blockquote>
          {total>1&&<details><summary>Read {total-1} more</summary>
            {values.slice(1).map((v,j)=><blockquote key={j}>{v}</blockquote>)}</details>}
        </>}
      </td>)}
    </tr>}
  </tbody>
}

function Totals({reports}:{reports:Report[]}){
  const memo=reports.some(r=>r.study.memoTest)
  return <tbody className="rs-totals">
    <tr><th scope="rowgroup" colSpan={reports.length+1}><h2>Participation &amp; rewards</h2></th></tr>
    {['Invitations created','Responses received','Rewards claimed','Payments sent','Payments confirmed',...(memo?['Memo phrases returned']:[])].map((row,index)=>
      <tr key={row}><th scope="row">{row}</th>{reports.map(({study:s})=><td key={s.id}>
        {[s.invited,s.responses,s.stats.claimed,s.stats.submitted,s.stats.confirmed,s.memoTest?s.stats.acknowledged+' / '+s.stats.confirmed:'Off'][index]}
        {index===1 && s.invited>0 && <small> ({rate(s.responses,s.invited)})</small>}
        {index===5 && s.memoTest && s.stats.confirmed>0 && <small> ({rate(s.stats.acknowledged,s.stats.confirmed)})</small>}
      </td>)}</tr>)}
    {memo && <tr><td colSpan={reports.length+1}><details><summary>How to read memo returns</summary><p>The total includes only confirmed payments. Returning the phrase is optional. Someone who didn’t return it may still have read the memo.</p></details></td></tr>}
  </tbody>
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
  const [percent,setPercent]=useState(false)
  const empty=!compare && !first.answers.length
  const hasChoices=!empty && reports.some(({study})=>study.questions.some(q=>q.type!=='text'))
  const format=hasChoices&&<div role="group" aria-label="Answer format" className="rs-format ui-toggle">
    <button aria-pressed={!percent} onClick={()=>setPercent(false)}>Counts</button>
    <button aria-pressed={percent} onClick={()=>setPercent(true)}>Percentages</button>
  </div>
  return <div className={'rs-report rs-cols'+reports.length}>
    {empty&&<div className="rs-blank">
      <h2>No responses yet</h2>
      <a href={'#study/'+first.study.id+'/invite'}>Review invitations</a>
    </div>}
    {!compare&&format}
    <table aria-label={compare?'Study comparison':'Study results'}>
      <colgroup><col className="rs-answers"/>{reports.map(r=><col key={r.study.id}/>)}</colgroup>
      {compare&&<thead><tr>
        <th scope="col"><span className="screen-reader">Answer</span>{format}</th>
        {reports.map(({study:s},i)=><th scope="col" className={'rs-series'+i} key={s.id}>
          <a href={'#study/'+s.id+'/results'}>{s.title}
            <small>{s.example?'Example · ':''}{countLabel(s.responses,'response')}</small>
          </a>
        </th>)}
      </tr></thead>}
      {!empty&&Array.from(summarize(reports)).map(([key,questions])=>
        <Finding key={key} questions={questions} reports={reports} percent={percent}/>)}
      <Totals reports={reports}/>
    </table>
    {compare&&<details><summary>How questions match</summary><p>Wording, type, options and required status must match. Check each study’s task before interpreting differences.</p></details>}
  </div>
}
export function Results({study,threads}:{study:Study,threads:Thread[]}){
  return <Charts reports={[{study,answers:threads.map(t=>t.answers)}]}/>
}
export function Comparison({studies}:{studies:Study[]}){
  const [,a,b]=location.hash.split('/')
  const first=studies.find(s=>s.id===a)||studies[0]
  const second=studies.find(s=>s.id===b && s.id!==first?.id)
  const [ids,setIds]=useState(()=>first?[first,...(second?[second]:studies.filter(s=>s.id!==first.id && s.example===first.example).slice(0,1))].map(s=>s.id):[])
  const [reports,setReports]=useState<Report[]>()
  const [selecting,setSelecting]=useState(ids.length<2)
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
    <Intro title="Compare studies" actions={<>
      <Button tone="soft" aria-controls="rs-selection" aria-expanded={selecting} onClick={()=>setSelecting(!selecting)}>Choose studies <ChevronDown/></Button>
      {reports&&<Button onClick={()=>saveJSON('comparison.json',reports)}><Download/> Export reports</Button>}
    </>}/>
    <div className="stack">
      <div className="rs-picker" id="rs-selection" hidden={!selecting}>
        <p>Choose two or three studies.</p>
        <div className="rs-selectors">{studies.map(s=><label className="row" key={s.id}>
          <input type="checkbox" checked={ids.includes(s.id)} disabled={ids.length>=3 && !ids.includes(s.id)}
            onChange={e=>setIds(e.target.checked?[...ids,s.id]:ids.filter(id=>id!==s.id))}/>
          <span>{s.title}{s.example?' (example)':''}<small className="muted">{when(s.created)} · {countLabel(s.responses,'response')}</small></span>
        </label>)}</div>
      </div>
      {studies.length<2?<Empty title="A second study is needed"><a href="#new">Create a study</a></Empty>:
        ids.length<2?selecting?null:<p>Select at least two studies.</p>:error?<Notice kind="error">{error} <button className="link" onClick={()=>setIds([...ids])}>Retry</button></Notice>:
        reports?<Charts reports={reports}/>:<p role="status">Loading reports…</p>}
    </div>
  </>
}

export function Responses({study,threads,update,quote}:{study:Study,threads:Thread[],update:(t:Thread)=>void,quote?:(q?:{threadId:string,text:string})=>void}){
  const [selected,setSelected]=useState('')
  const [filter,setFilter]=useState('')
  const [drafts,setDrafts]=useState<Record<string,string>>({})
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  if(!threads.length)return <Empty title="No conversations yet">Open a response here after someone submits.</Empty>
  const items=threads.filter(t=>[...Object.values(t.answers),...t.messages.map(m=>m.text)].some(v=>v.toLowerCase().includes(filter.toLowerCase()))||!filter)
  const t=items.find(t=>t.id===selected)||items.find(x=>x.messages.at(-1)?.from==='participant')||items[0]
  const draft=drafts[t?.id]||''
  async function send(){
    setBusy(true);setError('')
    try{
      update(await api<Thread>('followup',{id:study.id,threadId:t.id,text:draft.trim()}))
      setDrafts({...drafts,[t.id]:''})
    }catch(e){setError((e as Error).message+' Refresh before resending.')}
    finally{setBusy(false)}
  }
  const written=t?study.questions.filter(q=>q.type==='text'&&t.answers[q.id]?.trim()):[]
  const lead=written[0]
  return <div className="rs-inbox">
    <aside className="stack">
      <input type="search" aria-label="Search responses and messages" placeholder="Search responses" disabled={busy} value={filter} onChange={e=>{setFilter(e.target.value);setError('')}}/>
      <div className="rs-threads">{items.map(x=><button key={x.id} disabled={busy} aria-pressed={t?.id===x.id} onClick={()=>{setSelected(x.id);setError('')}}>
        <strong>Response {x.id.slice(0,6)}{x.messages.at(-1)?.from==='participant'&&<em>Replied</em>}</strong>
        <span>{x.messages.at(-1)?.text||study.questions.filter(q=>q.type==='text').map(q=>x.answers[q.id]).find(Boolean)||Object.values(x.answers).filter(Boolean).join(', ')||'No written answers'}</span>
        <small>{drafts[x.id]?'Unsent draft':x.messages.length?countLabel(x.messages.length,'message'):'No follow-up yet'}</small>
      </button>)}</div>
    </aside>
    {t?<section className="rs-exchange" aria-label={'Response '+t.id.slice(0,6)}>
      <div className="rs-origin">
        <Quotation/>
        {lead?<><h2>{lead.prompt}</h2><blockquote>{t.answers[lead.id]}</blockquote></>:<h2>Response {t.id.slice(0,6)}</h2>}
        {quote&&<Button tone="soft" className="rs-quote-it" onClick={()=>quote(lead?{threadId:t.id,text:t.answers[lead.id].trim().slice(0,300).trim()}:undefined)}><Lightbulb/>{lead?'Record a finding with this answer':'Record a finding'}</Button>}
        <dl>{study.questions.filter(q=>q!==lead).map(q=><div key={q.id}><dt>{q.prompt}</dt>
          <dd>{t.answers[q.id]?t.answers[q.id]+(q.type==='rating'?' out of 5':''):'Skipped'}</dd></div>)}</dl>
      </div>
      <div className="rs-replies">
        <ol className="ui-thread" aria-live="polite">{t.messages.map((m,i)=>
          <li key={i} className={'ui-message'+(m.from==='researcher'?' ui-sent':'')}><b>{m.from==='participant'?'Participant':'Research team'}</b><p>{m.text}</p></li>)}
        </ol>
        {!t.messages.length&&<p className="rs-hint">Ask what they meant. They read your message with their conversation pass, and nothing here reveals who they are or where they were paid.</p>}
        {error && <Notice kind="error">{error}</Notice>}
        <Reply heading="Ask the participant" label="Follow-up message" placeholder="Leave out names, contact details and wallet information" value={draft} busy={busy}
          set={v=>setDrafts({...drafts,[t.id]:v})} send={()=>void send()}/>
      </div>
    </section>:<p>No matching responses.</p>}
  </div>
}





