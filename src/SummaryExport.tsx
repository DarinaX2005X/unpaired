import {useState} from 'react'
import {ChartNoAxesColumn, Download} from 'lucide-react'
import type {Study, Thread, Mode} from '../shared/types'
import {aggregateSummary} from './aggregateSummary.mjs'
import {Button, Modal, Notice, saveJSON} from './ui'

export function SummaryExport({study, threads, mode}:{study:Study, threads:Thread[], mode:Mode}){
  const [open,setOpen]=useState(false)
  const summary=open ? aggregateSummary(study,threads,mode) : null
  return <>
    <Button tone="soft" aria-haspopup="dialog" onClick={()=>setOpen(true)}><ChartNoAxesColumn/>Summary</Button>
    {summary && <Modal title="Counts only" onClose={()=>setOpen(false)}>
      <div className="stack">
        <p>Round {summary.round} · {summary.responses} responses · {summary.environment}{summary.example?' example':''}</p>
        <p>Questions and options use their order in the study. The file leaves out names, labels, written answers, findings and payment data.</p>
        <div className="ui-counts">
          {summary.questions.map(q=><div key={q.number}>
            <div className="between"><b>Question {q.number} · {q.type}</b><span>{q.answered} of {summary.responses} answered</span></div>
            {'counts' in q && <div className="row">{q.counts.map((count:number,i:number)=>
              <span key={i}>{q.type==='rating'?'Rating':'Option'} {i+1} · <b>{count}</b></span>)}</div>}
          </div>)}
        </div>
        <Notice>Small groups and rare answers can identify people. Review the counts before sharing. Downloading keeps the file on this device.</Notice>
        <Button onClick={()=>saveJSON('unpaired-counts-round-'+summary.round+'.json',summary)}><Download/>Download counts</Button>
      </div>
    </Modal>}
  </>
}
