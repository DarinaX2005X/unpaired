import type {Env, Policy} from '../shared/types'

export type Offer = Pick<Policy,'title'|'reward'|'claimOpens'|'claimExpires'|'memoTest'|'example'>
export type Pair = {title?:string;returnKey:string;ticket:string;reward:number;expires:number}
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
      Number.isSafeInteger(entry.pair.reward) && date(entry.pair.expires)
    case 'receipt': return key(entry.receiptKey) && typeof entry.title==='string'
    case 'claim': return raw(entry.raw) && key(entry.hold.receiptKey) && typeof entry.hold.address==='string' &&
      typeof entry.hold.offer.title==='string' && Number.isSafeInteger(entry.hold.offer.reward) &&
      date(entry.hold.offer.claimExpires)
    default: return false
  }
}
export function inbox(env:Env):Entry[] {
  const entries:Entry[]=[]
  try {
    for(const key of Object.keys(localStorage)){
      if(!key.startsWith(prefix(env)))continue
      try {
        const entry:Entry=JSON.parse(localStorage.getItem(key) || 'null')
        if(valid(entry) && key===storageKey(env,entry)) entries.push(entry)
      }catch{ /* Bad storage must not block the remaining entries or portable recovery. */ }
    }
  }catch{ /* Storage can be blocked. The UI also offers separate files. */ }
  return entries.sort((a,b)=>b.savedAt-a.savedAt)
}
export function saveEntry(env:Env,entry:Entry){
  try {
    if(!valid(entry))return false
    localStorage.setItem(storageKey(env,entry),JSON.stringify(entry))
    return true
  }catch{return false}
}
export function removeEntry(env:Env,entry:Entry){
  try {
    localStorage.removeItem(storageKey(env,entry))
    return true
  }catch{return false}
}
