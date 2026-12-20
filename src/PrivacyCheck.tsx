import {ShieldAlert} from 'lucide-react'
import {privateDetail,removeDetails} from '../shared/private-text.mjs'

export function PrivacyCheck({value,replace}:{value:string,replace:(text:string)=>void}){
  const kind=privateDetail(value)
  if(!kind)return null
  return <div className="ui-privacy-check" role="alert">
    <ShieldAlert size={20} aria-hidden/>
    <div>
      <b>This looks like a {kind}</b>
      <p>Keep it out of the study. Edit the text or remove the detected details before sending.</p>
      <button className="link" type="button" onClick={()=>replace(removeDetails(value))}>Remove private details</button>
    </div>
  </div>
}
