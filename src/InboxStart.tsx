import {ArrowRight, ArrowUpRight, MessagesSquare, ReceiptText, Ticket, Mail} from 'lucide-react'
import type {Env} from '../shared/types'
import {Crest} from './Field'
import {Notice} from './ui'
import './inboxStart.css'

export function InboxStart({env,error}:{env:Env;error?:string}){
  const research=env.role==='research'
  const Primary=research?MessagesSquare:ReceiptText
  const Secondary=research?Mail:Ticket
  return <div className={'uis-start '+(research?'uis-research':'uis-treasury')}>
    <div className="uis-copy">
      <h1>{research?'Private inbox':'My receipts'}</h1>
      {error?<Notice kind="error">{error}</Notice>:<p>No saved items here. {research?
        'After a study, save your passes in this browser to come back for replies and rewards.':
        'When you collect a reward, save the receipt in this browser to follow your payment.'}</p>}
    </div>
    <div className="uis-pocket">
      <section className="uis-paper">
        <div className="uis-title"><Crest gold={!research}/><h2>{research?'Conversation pass':'Payment receipt'}</h2></div>
        <p>{research?'Open your private link or file to read the team’s reply and add a clarification.':
          'Open your receipt link or file to check the destination and payment status.'}</p>
        <a className="ui-btn ui-ink" href={research?'#pass':'#receipt'}>
          <Primary aria-hidden/>{research?'Open a conversation pass':'Open a saved receipt'}<ArrowRight aria-hidden/>
        </a>
      </section>
      <section className="uis-front">
        <h2>{research?'Joining a new study?':'Still have a ticket?'}</h2>
        <a className={'ui-btn '+(research?'ui-soft':'ui-sun')} href={research?'#join':'#claim'}>
          <Secondary aria-hidden/>{research?'Open an invitation':'Open a reward ticket'}<ArrowRight aria-hidden/>
        </a>
      </section>
    </div>
    <div className="uis-help">
      {!research&&<a className="link" href="#wallet">Connect a wallet <ArrowRight size={16}/></a>}
      <p>{research?'Keep your pass private. Anyone with it can read your answers and send replies.':
        'A used ticket can’t reopen a receipt. Check the original tab or your saved files.'}</p>
      <a className="link" target="_blank" rel="noopener noreferrer"
        href={(research?env.treasuryUrl:env.researchUrl)+'/#inbox'}>
        {research?'Tickets & receipts in Treasury':'Private inbox for study replies'}<ArrowUpRight size={16} aria-hidden/>
      </a>
    </div>
  </div>
}
