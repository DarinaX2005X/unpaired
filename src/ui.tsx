import {privateDetail} from '../shared/private-text.mjs'
import {PrivacyCheck} from './PrivacyCheck'
import {useId, useRef, useEffect, useLayoutEffect, type ReactNode, type ComponentProps} from 'react'
import {X, CircleCheck, CircleAlert, Info, LoaderCircle, ChevronDown, ArrowUp} from 'lucide-react'

export class AppError extends Error {
  constructor(message:string, public code:string){ super(message) }
}

const adminVerbs = new Set(['env','studies','publish','close','invite','results','followup','report','treasury','approve','reconcile','finance','balanceCheck','saveFinding','addressFinding','checkFinding','removeFinding','compareRounds'])
export const sessionName = 'unpaired.operator'
export async function api<T>(verb:string,body:object={},credential?:string):Promise<T>{
  if(import.meta.env.MODE==='review'){
    try{
      const {trial}=await import('../hosting/browser.mjs')
      const res=await trial(verb,body)
      if(res.error)throw new AppError(res.error,res.code)
      return res.result as T
    }catch(e){
      if(e instanceof AppError)throw e
      throw new AppError('This preview needs local browser storage. Open it in a regular browser tab.','STORAGE')
    }
  }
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
  return <div className="ui-empty"><h3>{title}</h3>{children}</div>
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
  return <span className="ui-logo" aria-label="Unpaired"><svg aria-hidden="true" viewBox="0 0 36 36" fill="currentColor"><path d="M1 2h7v16c0 6 3 9 8 10l-2 6C6 33 1 28 1 18ZM28 2h7v16c0 10-7 16-17 16l2-6c5-1 8-4 8-10Z"/></svg>npaired</span>
}
// A small menu on <details>. It closes on Escape, on blur and after a choice.
export function Menu({label,children,icon,end,className='ui-soft',title}:{label:ReactNode;children:ReactNode;icon?:boolean;end?:boolean;className?:string;title?:string}){
  const ref=useRef<HTMLDetailsElement>(null)
  const close=()=>{ref.current!.open=false;ref.current!.querySelector('summary')?.focus()}
  return <details className={'ui-menu'+(end?' ui-end':'')} ref={ref}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false}}
    onKeyDown={e=>{if(e.key==='Escape'&&ref.current!.open){e.stopPropagation();close()}}}>
    <summary aria-label={title} title={title} className={'ui-btn '+className+(icon?' ui-round':'')}>{label}{!icon&&<ChevronDown/>}</summary>
    <div className="ui-popover" onMouseDown={e=>e.preventDefault()} onClick={e=>{if((e.target as HTMLElement).closest('button'))close()}}>{children}</div>
  </details>
}
// Text that edits in place and grows with its content.
export function Edit({value,set,label,limit=300,className='',id,auto}:{value:string;set:(s:string)=>void;label:string;limit?:number;className?:string;id?:string;auto?:boolean}){
  const ref=useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(()=>{
    const el=ref.current!
    const resize=()=>{el.style.height='1px';el.style.height=el.scrollHeight+'px'}
    let width=0
    const watch=new ResizeObserver(([entry])=>{if(width!==entry.contentRect.width){width=entry.contentRect.width;resize()}})
    resize();watch.observe(el);void document.fonts?.ready.then(resize)
    return ()=>watch.disconnect()
  },[value])
  return <textarea id={id} className={'ui-ink-edit '+className} ref={ref} rows={1} autoFocus={auto} maxLength={limit} aria-label={label}
    value={value} placeholder={label} onChange={e=>set(e.target.value)}/>
}
export function Ticket({kind,title,children}:Titled & {kind:'conversation'|'reward'|'invitation'}){
  return <div className={'ui-ticket ui-'+kind}><h3>{title}</h3>{children&&<div>{children}</div>}</div>
}


// The follow-up editor from the kit's Conversation variant. Ctrl or Cmd with Enter sends.
export function Reply({heading,label,value,set,send,busy,placeholder,limit=2000}:{heading:string;label:string;value:string;set:(s:string)=>void;send:()=>void;busy?:boolean;placeholder?:string;limit?:number}){
  const ref=useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(()=>{const el=ref.current!;el.style.height='auto';el.style.height=el.scrollHeight+'px'},[value])
  const blocked=!!privateDetail(value)
  return <form className="ui-reply" onSubmit={e=>{e.preventDefault();if(value.trim()&&!busy&&!blocked)send()}}>
    <span className="ui-reply-head" aria-hidden="true">{heading}</span>
    <textarea ref={ref} autoComplete="off" spellCheck={false} aria-label={label} rows={2} maxLength={limit} placeholder={placeholder} value={value} disabled={busy}
      onChange={e=>set(e.target.value)}
      onKeyDown={e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit()}}}/>
    <Button type="submit" className="ui-round" aria-label="Send message" busy={busy} disabled={!value.trim()||blocked}>{!busy&&<ArrowUp/>}</Button>
      {blocked&&<PrivacyCheck value={value} replace={set}/>}
  </form>
}
