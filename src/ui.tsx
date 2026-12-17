import {useId, useRef, useEffect, type ReactNode, type ComponentProps} from 'react'
import {X, CircleCheck, CircleAlert, Info, LoaderCircle} from 'lucide-react'

export class AppError extends Error {
  constructor(message:string, public code:string){ super(message) }
}

const adminVerbs = new Set(['env','studies','publish','close','invite','results','followup','report','treasury','approve','reconcile','finance','balanceCheck'])
export const sessionName = 'unpaired.operator'
export async function api<T>(verb:string,body:object={},credential?:string):Promise<T>{
  const headers = new Headers({'Content-Type':'application/json'})
  if(adminVerbs.has(verb)){
    let token = credential
    try { token ??= sessionStorage.getItem(sessionName) || '' } catch {}
    if(token) headers.set('Authorization', 'Bearer '+token)
  }
  try {
    const response = await fetch('/api/'+encodeURIComponent(verb),{
      method:'POST',headers,credentials:'omit',redirect:'error',mode:'same-origin',
      referrer:'',referrerPolicy:'same-origin',body:JSON.stringify(body)
    })
    const data = await response.json()
    if(!response.ok) throw new AppError(data.error,data.code)
    return data as T
  } catch(e){
    if(e instanceof AppError) throw e
    throw new AppError('The service did not respond. Check your connection and try again.', 'NETWORK')
  }
}
const amount = new Intl.NumberFormat('en-US',{maximumFractionDigits:8})
export const money = (zats:number)=>amount.format(zats / 1e8)+' TAZ'
const date = new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short'})
export const when = (ms:number)=>ms===0?'Immediately':date.format(ms)
export function saveJSON(name:string,data:unknown){
  const link = document.createElement('a')
  link.download=name
  link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
export async function copy(text:string){await navigator.clipboard.writeText(text)}
export function secret(){
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}
type Content={children?:ReactNode}
type Titled=Content & {title:string}
export function Button({tone='ink',busy,children,type='button',disabled,className='',...rest}:ComponentProps<'button'> & {
  busy?:boolean;tone?:'ink'|'soft'|'ghost'|'danger'|'sun'
}){
  return <button type={type} disabled={busy||disabled} aria-busy={busy} className={`ui-btn ui-${tone} ${className}`} {...rest}>
    {busy&&<LoaderCircle className="ui-spin" aria-hidden/>}{children}
  </button>
}
export function Intro({title,children,actions}:Titled & {actions?:ReactNode}){
  return <div className="ui-intro between"><div><h1>{title}</h1>{children&&<div className="ui-desc">{children}</div>}</div>
    {actions&&<div className="row">{actions}</div>}</div>
}
export function Notice({kind='info',children}:Content & {kind?:'info'|'success'|'error'}){
  const Icon = kind==='error'?CircleAlert:kind==='success'?CircleCheck:Info
  return <div role={kind==='error'?'alert':'status'} className={'ui-note ui-'+kind}><Icon size={18} aria-hidden/><div>{children}</div></div>
}
export function Empty({title,children}:Titled){
  return <div className="panel ui-empty"><h3>{title}</h3>{children}</div>
}
export function Modal({title,onClose,children}:Titled & {onClose:()=>void}){
  const ref=useRef<HTMLDialogElement>(null)
  const id=useId()
  useEffect(()=>{
    const d=ref.current!
    d.showModal()
    return ()=>d.close()
  },[])
  return <dialog className="ui-modal" aria-labelledby={id} ref={ref} onCancel={e=>{e.preventDefault(); onClose()}}>
    <div className="between ui-dialog-title"><h2 id={id}>{title}</h2>
    <Button tone="ghost" aria-label="Close" onClick={onClose}><X/></Button></div>
    {children}
  </dialog>
}
export function Logo(){
  return <span className="ui-logo"><svg width="34" height="34" viewBox="4 4 32 32" aria-hidden>
    <path fill="currentColor" d="M7 9 16 7 15 21Q14 26 19 26L17 34Q5 33 6 21ZM25 6 34 8 33 21Q32 32 20 34L22 26Q24 25 24 21Z"/>
  </svg>Unpaired</span>
}
export function Ticket({kind,title,children}:Titled & {kind:'conversation'|'reward'|'invitation'}){
  return <div className={'ui-ticket ui-'+kind}><h3>{title}</h3>{children&&<div>{children}</div>}</div>
}


