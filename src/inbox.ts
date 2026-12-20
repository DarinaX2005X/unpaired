import type {Env, Policy} from '../shared/types'

export type Offer = Pick<Policy,'title'|'reward'|'claimOpens'|'claimExpires'|'memoTest'|'example'>
export type Pair = {title?:string;returnKey:string;ticket:string;reward:number;claimOpens?:number;expires:number}
export type Hold = {receiptKey:string;address:string;offer:Offer}
export type Entry = {savedAt:number} & (
  | {kind:'study';id:string;pair:Pair}
  | {kind:'claim';raw:string;hold:Hold}
  | {kind:'receipt';receiptKey:string;title:string}
)

// Each entry is written atomically. The two origins never exchange inbox data.
// Replacing a pending claim with its receipt removes the retry address and ticket.
function prefix(env:Env) {
  return 'up.inbox.v1.'+env.role+'.'+env.mode+'.'
}
function storageKey(env:Env, entry:Entry) {
  if((entry.kind==='study')!==(env.role==='research')) throw Error('Wrong inbox')
  return prefix(env)+(entry.kind==='study'?entry.id:
    entry.kind==='claim'?entry.hold.receiptKey:entry.receiptKey)
}

function valid(entry:Entry) {
  const key=(value:string)=>typeof value==='string' && /^[\w-]{43}$/.test(value)
  const raw=(value:string)=>typeof value==='string' && /^[\w-]{1,3000}$/.test(value)
  const date=(n:number)=>Number.isSafeInteger(n) && n>0 && n<8.64e15
  if(!date(entry.savedAt)) return false
  switch(entry.kind){
    case 'study': return key(entry.id) && key(entry.pair.returnKey) && raw(entry.pair.ticket) &&
      (entry.pair.title===undefined || typeof entry.pair.title==='string') &&
      Number.isSafeInteger(entry.pair.reward) && date(entry.pair.expires) &&
      (entry.pair.claimOpens===undefined || entry.pair.claimOpens===0 ||
        (date(entry.pair.claimOpens) && entry.pair.claimOpens<entry.pair.expires))
    case 'receipt': return key(entry.receiptKey) && typeof entry.title==='string'
    case 'claim': return raw(entry.raw) && key(entry.hold.receiptKey) && typeof entry.hold.address==='string' &&
      typeof entry.hold.offer.title==='string' && Number.isSafeInteger(entry.hold.offer.reward) &&
      date(entry.hold.offer.claimExpires)
    default: return false
  }
}
export function readInbox(env:Env) {
  let error=''
  const entries:Entry[]=[]
  try {
    for(const key of Object.keys(localStorage)){
      if(!key.startsWith(prefix(env)))continue
      const raw=localStorage.getItem(key)
      if(raw===null)continue
      try {
        const entry:Entry=JSON.parse(raw)
        if(!valid(entry)||key!==storageKey(env,entry))throw Error()
        entries.push(entry)
      }catch{
        error='Some saved items couldn’t be read. Use your original tab or a separate backup.'
      }
    }
  }catch{
    error='Browser storage is blocked. Allow storage and reload, or open a private link or backup file.'
  }
  return {items:entries.sort((a,b)=>b.savedAt-a.savedAt),error}
}
export function inbox(env:Env){return readInbox(env).items}
export function saveEntry(env:Env,entry:Entry){
  try {
    if(!valid(entry))return false
    const key=storageKey(env,entry), data=JSON.stringify(entry)
    localStorage.setItem(key,data)
    return localStorage.getItem(key)===data
  }catch{return false}
}
export function removeEntry(env:Env,entry:Entry){
  try {
    const key=storageKey(env,entry)
    localStorage.removeItem(key)
    return localStorage.getItem(key)===null
  }catch{return false}
}
