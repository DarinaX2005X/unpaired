import {Eye, MessageSquareText} from 'lucide-react'
import './taskPreview.css'

// Match the complete plain-text payment block, never infer a transaction from a
// stray amount. Every word, including the absence of a memo hint, is evidence.
const paymentBlock = /^([\s\S]+)\n\nSend (\d+(?:\.\d+)? TAZ)\nMemo: ([^\n]+)\n(?:(Only you and the recipient can read this note\.)\n)?Fee: (\d+(?:\.\d+)? TAZ)\nConfirm$/

export function TaskPreview({task}:{task:string}){
  const match=paymentBlock.exec(task.replaceAll('\r\n','\n'))
  if(!match)return <div className="ut-task ut-text"><p dir="auto">{task}</p></div>
  const [,prompt,amount,memo,hint,fee]=match
  const instruction=prompt==='Imagine paying a friend for lunch. Read the payment preview below and decide who could read the memo.'
    ? 'Imagine paying a friend for lunch. Look at the preview and decide who can read the memo.'
    : prompt
  return <div className="ut-task">
    <p className="ut-prompt" dir="auto">{instruction}</p>
    <figure className="ut-payment">
      <figcaption><Eye size={16} aria-hidden/>Read-only preview</figcaption>
      <div className="ut-send">Send <strong>{amount}</strong></div>
      <div className="ut-memo">
        <MessageSquareText size={20} aria-hidden/>
        <div><span>Memo:</span> <b>{memo}</b>{hint&&<p>{hint}</p>}</div>
      </div>
      <div className="ut-payment-end">
        <span>Fee: <b>{fee}</b></span>
        <span className="ut-disabled">Confirm</span>
      </div>
    </figure>
  </div>
}
