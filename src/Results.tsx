import {privateDetail} from '../shared/private-text.mjs'
import {PrivacyCheck} from './PrivacyCheck'
import {useState,useEffect,useLayoutEffect,useRef,type ReactNode} from 'react'
import {ChevronDown, ChevronLeft, ChevronRight, Download, Lightbulb, MessagesSquare, Send} from 'lucide-react'
import {api, Button, Empty, Intro, Modal, Notice, Reply, saveJSON, when} from './ui'
import type {Study,Thread,Answers,Question,Finding as SavedFinding} from '../shared/types'
import {Quotation} from './Field'
export {Quotation}

// Keep delayed actions tied to the current view. Checking the URL alone would
// allow a response from a previous visit after navigating away and back.
export function useViewTask(scope=''){
  const revision=useRef(0)
  useLayoutEffect(()=>{
    const leave=()=>{revision.current++}
    window.addEventListener('pagehide',leave)
    window.addEventListener('hashchange',leave)
    return ()=>{
      leave()
      window.removeEventListener('pagehide',leave)
      window.removeEventListener('hashchange',leave)
    }
  },[scope])
  return ()=>{
    const current=revision.current
    const url=location.href
    return ()=>current===revision.current&&location.href===url
  }
}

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
              <b>{percent?rate(n,total):n} <small>{percent?n+' of '+total:'of '+total}</small></b>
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
  const values=reports.map(({study:s})=>[
    s.invited,s.responses,s.stats?.claimed,s.stats?.submitted,s.stats?.confirmed,
    !s.memoTest?'Off':s.stats ? s.stats.acknowledged+' / '+s.stats.confirmed : undefined
  ])
  return <tbody className="rs-totals">
    <tr><th scope="rowgroup" colSpan={reports.length+1}><h2>Participation &amp; rewards</h2></th></tr>
    {['Invitations created','Responses received','Rewards claimed','Payments sent','Payments confirmed',...(memo?['Memo phrases returned']:[])].map((row,index)=>
      <tr key={row}><th scope="row">{row}</th>{reports.map(({study:s},column)=><td key={s.id}>
        {values[column][index]??'Hidden'}
        {index===1 && s.invited>0 && <small> ({rate(s.responses,s.invited)})</small>}
        {index===5 && s.memoTest && s.stats && s.stats.confirmed>0 && <small> ({rate(s.stats.acknowledged,s.stats.confirmed)})</small>}
      </td>)}</tr>)}
    {reports.some(r=>!r.study.stats)&&<tr><td colSpan={reports.length+1}>Reload to see hidden totals after the claim deadline.
      {reports.filter(r=>!r.study.stats).map(({study:s})=><p key={s.id}>{s.title} · {when(s.claimExpires)}</p>)}
    </td></tr>}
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
function Charts({reports,sideBySide=false}:{reports:Report[],sideBySide?:boolean}){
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
    {compare&&<div className="rs-cohorts">
      <p>Each column has its own invitations. A difference between groups can’t tell you who changed their mind.</p>
      {reports.map(({study:s})=>s.round.previousId&&reports.some(r=>r.study.id===s.round.previousId)?
        <p key={s.id}><a href={'#rounds/'+s.id}>Change tested in round {s.round.ordinal} of {s.title}</a> · {s.round.changeNote}</p>:null)}
      <details><summary>Compare the tasks</summary>
        {reports.map(({study:s})=><p key={s.id}><strong>{s.title} · Round {s.round.ordinal}</strong><br/>{s.task}</p>)}
      </details>
    </div>}
    {format}
    <table aria-label={compare?'Study comparison':'Study results'}>
      <colgroup><col className="rs-answers"/>{reports.map(r=><col key={r.study.id}/>)}</colgroup>
      {compare&&<thead><tr>
        <th scope="col">Answer</th>
        {reports.map(({study:s},i)=><th scope="col" className={'rs-series'+i} key={s.id}>
          <a href={'#study/'+s.id+'/results'}>{s.title}{(s.round.previousId||s.round.nextId)&&' · Round '+s.round.ordinal}
            <small>{s.example?'Example · ':''}{countLabel(s.responses,'response')}</small>
          </a>
        </th>)}
      </tr></thead>}
      {!empty&&Array.from(summarize(reports)).filter(([,group])=>
        !sideBySide||group.get(first.study.id)?.type!=='text').map(([key,questions])=>
        <Finding key={key} questions={questions} reports={reports} percent={percent}/>)}
      <Totals reports={reports}/>
    </table>
    {compare&&<details><summary>How questions match</summary><p>Wording, type, options and required status must match. Check each study’s task before interpreting differences.</p></details>}
  </div>
}
function WrittenResponses({study,threads,question,record}:{
  study:Study, threads:Thread[], question:Question, record?:(threadId:string,text:string)=>void
}){
  const [selected,select]=useState('')
  const rows=threads.filter(t=>t.answers[question.id]?.trim())
  const index=Math.max(0,rows.findIndex(t=>t.id===selected))
  const thread=rows[index]
  const text=thread?.answers[question.id]
  const move=(offset:number)=>select(rows[(index+offset+rows.length)%rows.length].id)
  return <section className="rs-words">
    <h2>{question.prompt}</h2>
    <p className="muted">{rows.length} of {threads.length} answered</p>
    {thread&&<>
      <div className="between">
        <Quotation/>
        {rows.length>1&&<div className="row">
          <Button tone="soft" className="ui-round" aria-label="Previous answer" onClick={()=>move(-1)}><ChevronLeft/></Button>
          <span aria-live="polite">{index+1} of {rows.length}</span>
          <Button tone="soft" className="ui-round" aria-label="Next answer" onClick={()=>move(1)}><ChevronRight/></Button>
        </div>}
      </div>
      <blockquote key={thread.id}>
        <p>{text}</p>
        {study.questions.filter(q=>q.type!=='text'&&thread.answers[q.id]).map(q=>
          <div className="rs-context-answer" key={q.id}>{q.prompt} <b>{thread.answers[q.id]}{q.type==='rating'&&' of 5'}</b></div>)}
        <div className="row">
          <a className="ui-btn ui-ink" href={'#study/'+study.id+'/responses/'+thread.id}>
            <MessagesSquare/>{thread.messages.length?'Read thread':'Ask a question'}
          </a>
          {record&&<button className="link" onClick={()=>record(thread.id,text.trim().slice(0,300).trim())}>
            <Lightbulb size={17}/>Use in finding</button>}
        </div>
      </blockquote>
    </>}
  </section>
}

export function Results({study,threads,record}:{study:Study,threads:Thread[],record?:(threadId:string,text:string)=>void}){
  const reports=[{study,answers:threads.map(t=>t.answers)}]
  const written=study.questions.filter(q=>q.type==='text')
  if(!threads.length||!written.length)return <Charts reports={reports}/>
  return <div className="rs-reading">
    <div className="rs-comments">{written.map(q=>
      <WrittenResponses key={q.id} study={study} question={q} threads={threads} record={record}/>)}</div>
    <Charts reports={reports} sideBySide/>
  </div>
}
export function Comparison({studies}:{studies:Study[]}){
  const [,a,b]=location.hash.split('/')
  const first=studies.find(s=>s.id===a)||studies.find(s=>!s.example)||studies[0]
  const second=studies.find(s=>s.id===b && s.id!==first?.id)
  const [ids,setIds]=useState(()=>first?[first,...(second?[second]:studies.filter(s=>s.id!==first.id && s.example===first.example).slice(0,1))].map(s=>s.id):[])
  const [selection,setSelection]=useState<{ids:string[],reports:Report[]}>()
  const reports=selection?.ids===ids?selection.reports:undefined
  const [selecting,setSelecting]=useState(ids.length<2)
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    setError('')
    setSelection(undefined)
    if(ids.length>=2)Promise.all(ids.map(id=>api<Report>('report',{id}))).then(r=>{if(active)setSelection({ids,reports:r})}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[ids])
  return <>
    <div className="rs-back"><a href="#studio"><ChevronLeft size={16}/> Studies</a></div>
    <Intro title="Compare studies" actions={<>
      <Button tone="soft" aria-controls="rs-selection" aria-expanded={selecting} onClick={()=>setSelecting(!selecting)}>Choose studies <ChevronDown/></Button>
      {reports&&<span className="rs-download"><Button title="Private reports including raw answers and findings" onClick={()=>saveJSON('private-comparison.json',reports)}><Download/> Export reports</Button>
        <small>Private · raw answers</small></span>}
    </>}/>
    <div className="stack">
      <div className="rs-picker" id="rs-selection" hidden={!selecting}>
        <p>Choose two or three studies.</p>
        <div className="rs-selectors">{studies.map(s=><label className="row" key={s.id}>
          <input type="checkbox" checked={ids.includes(s.id)} disabled={ids.length>=3 && !ids.includes(s.id)}
            onChange={e=>setIds(e.target.checked?[...ids,s.id]:ids.filter(id=>id!==s.id))}/>
          <span>{s.title}{(s.round.previousId||s.round.nextId)&&' · Round '+s.round.ordinal}{s.example?' (example)':''}<small className="muted">{when(s.created)} · {countLabel(s.responses,'response')}</small></span>
        </label>)}</div>
      </div>
      {studies.length<2?<Empty title="A second study is needed"><a href="#new">Create a study</a></Empty>:
        ids.length<2?selecting?null:<p>Select at least two studies.</p>:error?<Notice kind="error">{error} <button className="link" onClick={()=>setIds([...ids])}>Retry</button></Notice>:
        reports?<Charts reports={reports}/>:<p role="status">Loading reports…</p>}
    </div>
  </>
}

type Draft={mode:'ask'|'changed'|'kept',ask:string,changed:string,kept:string,question:string}
const emptyDraft:Draft={mode:'ask',ask:'',changed:'',kept:'',question:''}
const replied=(t:Thread)=>t.messages.at(-1)?.from==='participant'&&!t.messages.at(-1)?.declined
const hasDraft=(d?:Draft)=>d&&(d.ask||d.changed||d.kept||d.question)
const excerpt=(t:Thread)=>t.messages.at(-1)?.text||Object.values(t.answers).filter(Boolean).join(' · ')||'No written answers'

export function Responses({study,threads,threadId,findings,edit,update,quote,navigation}:{
  navigation:ReactNode,
  study:Study,threads:Thread[],threadId?:string,findings:SavedFinding[],edit:(finding:SavedFinding)=>void,
  update:(t:Thread)=>void,quote:(q?:{threadId:string,text:string})=>void
}){
  const [picking,setPicking]=useState(false)
  const [filter,setFilter]=useState('')
  const [drafts,setDrafts]=useState<Record<string,Draft>>({})
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const log=useRef<HTMLOListElement>(null)
  // A refresh must never move the composer to another recipient.
  const [initial,setInitial]=useState<string>()
  const t=threadId||initial?threads.find(t=>t.id===(threadId||initial)):threads.find(replied)||threads[0]
  useEffect(()=>{if(!threadId&&t)setInitial(t.id)},[threadId,t?.id])
  useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight},[t?.id,t?.messages.length])
  useEffect(()=>{setError('')},[threadId])
  if(!threads.length)return <>{navigation}<Empty title="No conversations yet">Open a response here after someone submits.</Empty></>
  const href='#study/'+study.id+'/responses'
  if(!t)return <>{navigation}<Empty title="Response unavailable"><a href={href}>Browse responses</a></Empty></>
  const current=t
  const index=threads.indexOf(t)
  const items=threads.filter(x=>!filter||[...Object.values(x.answers),...x.messages.flatMap(m=>[m.text,m.question||''])].some(v=>v.toLowerCase().includes(filter.toLowerCase())))
  const draft=drafts[t.id]||emptyDraft
  const change=(fields:Partial<Draft>)=>setDrafts(d=>({...d,[current.id]:{...(d[current.id]||emptyDraft),...fields}}))
  const {mode,question}=draft
  const blocked=!!privateDetail(draft[mode])||(mode!=='ask'&&!!privateDetail(question))
  async function send(){
    if(busy||blocked||!draft[mode].trim())return
    setBusy(true);setError('')
    try{
      const decision=mode==='ask'?{}:{decision:mode,...(question.trim()?{question:question.trim()}:{})}
      update(await api<Thread>('followup',{id:study.id,threadId:current.id,text:draft[mode].trim(),...decision}))
      change({mode:'ask',[mode]:'',...(mode==='ask'?{}:{question:''})})
    }catch(e){setError((e as Error).message+' Refresh before resending.')}
    finally{setBusy(false)}
  }
  const lead=study.questions.find(q=>q.type==='text'&&t.answers[q.id]?.trim())
  const related=findings.filter(f=>f.quotes.some(q=>q.threadId===t.id))
  return <section className="rs-inbox" aria-label={'Response '+t.id.slice(0,6)}>
    <div className="rs-thread-nav between">
      {navigation}
      <div className="row">
        <Button tone="soft" disabled={busy} onClick={()=>setPicking(true)}><MessagesSquare/>Browse responses</Button>
        <Button tone="ghost" aria-label="Previous response" disabled={busy||!index} onClick={()=>{location.hash=href+'/'+threads[index-1].id}}><ChevronLeft/></Button>
        <span>{index+1} of {threads.length}</span>
        <Button tone="ghost" aria-label="Next response" disabled={busy||index===threads.length-1} onClick={()=>{location.hash=href+'/'+threads[index+1].id}}><ChevronRight/></Button>
      </div>
    </div>
    {picking&&<Modal title="Responses" onClose={()=>setPicking(false)}>
      <div className="stack">
        <input type="search" aria-label="Search responses and messages" placeholder="Search answers and messages" value={filter} onChange={e=>setFilter(e.target.value)}/>
        <div className="rs-threads">{items.map(x=><button key={x.id} aria-pressed={t.id===x.id} onClick={()=>{location.hash=href+'/'+x.id;setPicking(false)}}>
          <strong>Response {x.id.slice(0,6)}{replied(x)&&<em>Replied</em>}</strong>
          <span>{excerpt(x)}</span>
          <small>{hasDraft(drafts[x.id])?'Unsent draft':x.messages.at(-1)?.declined?'Question declined':x.messages.length?countLabel(x.messages.length,'message'):'No follow-up yet'}</small>
        </button>)}
        {!items.length&&<p>No matches. <button className="link" onClick={()=>setFilter('')}>Clear search</button></p>}
        </div>
      </div>
    </Modal>}
    <div className="rs-exchange">
      <div className="rs-origin">
        <details open={study.task.length<280}><summary>What they saw</summary><p>{study.task}</p></details>
        <dl>{study.questions.filter(q=>q!==lead).map(q=><div key={q.id}><dt>{q.prompt}</dt>
          <dd>{t.answers[q.id]?t.answers[q.id]+(q.type==='rating'?' out of 5':''):'Skipped'}</dd></div>)}</dl>
        {related.map(f=><button key={f.id} className="rs-related" onClick={()=>edit(f)}><Lightbulb size={18}/><span>{f.statement}<small>Edit this finding</small></span></button>)}
        <Button tone="soft" className="rs-quote-it" onClick={()=>quote(lead?{threadId:t.id,text:t.answers[lead.id].trim().slice(0,300).trim()}:undefined)}><Lightbulb/>{lead?'Record a finding with this answer':'Record a finding'}</Button>
      </div>
      <div className="rs-replies">
        {lead&&<div className="rs-observation">
          <span>{lead.prompt}</span><blockquote>{t.answers[lead.id]}</blockquote>
        </div>}
        <ol ref={log} className="ui-thread" aria-live="polite">{t.messages.map((m,i)=>
          <li key={i} className={'ui-message'+(m.from==='researcher'?' ui-sent':'')}>
            <b>{m.declined?'Question declined':m.from==='participant'?'Participant':m.decision==='changed'?'What we changed':m.decision==='kept'?'Why we kept it':'Research team'}</b>
            <p>{m.text}</p>{m.question&&<p>{m.question}</p>}
          </li>)}
        </ol>
        {error && <Notice kind="error">{error}</Notice>}
        <div className="ui-toggle rs-decision" role="group" aria-label="Message type">
          {(['ask','changed','kept'] as const).map(k=><button key={k} disabled={busy} aria-pressed={mode===k} onClick={()=>change({mode:k})}>
            {k==='ask'?'Ask':'changed'===k?'Changed':'Kept as is'}</button>)}
        </div>
        {mode==='ask'?<Reply heading="Ask the participant" label="Follow-up message" placeholder="What did you expect to happen?" value={draft.ask} busy={busy}
          set={v=>change({ask:v})} send={()=>void send()}/>:
          <form className="stack" onSubmit={e=>{e.preventDefault();void send()}}>
            <label className="field">{mode==='changed'?'What did you change?':'Why did you keep it?'}
              <textarea aria-label="Decision details" required rows={3} maxLength={2000} value={draft[mode]} disabled={busy}
                onChange={e=>change({[mode]:e.target.value})}/>
            </label>
            <PrivacyCheck value={draft[mode]} replace={v=>change({[mode]:v})}/>
            <label className="field">Optional question
              <textarea rows={2} maxLength={500} value={question} disabled={busy} onChange={e=>change({question:e.target.value})}/>
            </label>
            <PrivacyCheck value={question} replace={v=>change({question:v})}/>
            <Button type="submit" disabled={!draft[mode].trim()||blocked} busy={busy}><Send/> Send decision</Button>
          </form>}
        <p className="rs-hint">Only this thread receives your message. Leave out contact and wallet details. A reply is optional and never affects the reward.</p>
      </div>
    </div>
  </section>
}
