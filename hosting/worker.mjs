import init from 'sql.js'
import wasm from 'sql.js/dist/sql-wasm.wasm?url'
import { createResearch } from '../server/research.mjs'
import { createTreasury } from '../server/treasury.mjs'
import { createWallet } from '../server/wallet.mjs'
import { seedSandbox } from '../server/seed.mjs'
import { generateKeys } from '../shared/tickets.mjs'
import { createHmac } from './crypto.mjs'
import fixture from '../dist/fixture/studies.json'

const sql = init({locateFile:()=>wasm})
// sql.js returns arrays by default. Match the subset of node:sqlite used by the app.
function adapter(raw) {
  const prepare = statement => {
    const query = (values,one) => {
      const q = raw.prepare(statement), rows=[]
      try {
        q.bind(values)
        while (q.step()) {
          const row=q.getAsObject()
          if(one) return row
          rows.push(row)
        }
        return one ? undefined : rows
      } finally {q.free()}
    }
    return { all:(...a)=>query(a,false),get:(...a)=>query(a,true),
      run:(...a)=>{raw.run(statement,a);return {changes:raw.getRowsModified()}} }
  }
  return {exec:query=>raw.exec(query), prepare}
}
async function populate(dbs,wallet) {
  const sample=structuredClone(fixture.data)
  const delta=Date.now()-fixture.created
  for(const row of sample[0].studies) {
    const setup=JSON.parse(row.setup)
    row.created+=delta
    setup.closes+=delta
    setup.claimExpires+=delta
    row.setup=JSON.stringify(setup)
    const fund=sample[1].funds.find(f=>f.id===row.id)
    const policy=JSON.parse(fund.policy)
    policy.claimExpires=setup.claimExpires
    if (!row.closed) {
      const keys=await generateKeys()
      policy.publicKey=await crypto.subtle.exportKey('jwk',keys.publicKey)
      fund.modulus=policy.publicKey.n
      row.publicJwk=JSON.stringify(policy.publicKey)
      row.privateJwk=JSON.stringify(await crypto.subtle.exportKey('jwk',keys.privateKey))
    }
    fund.policy=JSON.stringify(policy)
  }
  // Every browser has its own simulated wallet and memo keys. Reissue the
  // example destinations locally so an existing queued example can be approved.
  const memoKey=dbs[1].prepare('SELECT memo_key FROM treasury_config').get().memo_key
  for (const row of sample[1].payments) {
    row.address=wallet.demoWallet({}).address
    const entry=sample[2].simulated.find(payment=>payment.id===row.id)
    if(entry) {
      entry.address=row.address
      if(JSON.parse(sample[1].funds.find(f=>f.id===row.policy).policy).memoTest) {
        const phrase=createHmac('sha256',memoKey).update(row.id).digest('hex').slice(0,16).toUpperCase()
        entry.memo='Payment received.\nOptional phrase: '+phrase.match(/.{4}/g).join('-')
      }
    }
  }
  for(const row of sample[0].findings){row.created+=delta;row.updated+=delta}
  for(const [i,tables] of sample.entries()) for(const [name,rows] of Object.entries(tables)) {
    for(const row of rows){
      const cols=Object.keys(row)
      dbs[i].prepare('INSERT INTO '+name+' ('+cols.join(',')+') VALUES ('+cols.map(()=>'?').join(',')+')').run(...Object.values(row))
    }
  }
}
const permitted={
  research:'studies publish close invite results followup report saveFinding addressFinding checkFinding removeFinding compareRounds sampleInvite enter submit conversation respond',
  treasury:'treasury approve reconcile finance inspect redeem receipt acknowledge demoWallet'
}
async function call({role,verb,body,snapshot}) {
  if(verb==='evidence')return {result:fixture.evidence}
  if(!permitted[role]?.split(' ').includes(verb)) throw Error('Unknown local operation')
  const SQL=await sql
  const raw=[0,1,2].map(i=>new SQL.Database(snapshot?.[i]))
  try {
    const db=raw.map(adapter)
    const wallet=createWallet(db[2],'sandbox',{})
    const finance=createTreasury(db[1],wallet)
    finance.demoWallet = async args => Object.hasOwn(args,'receiptKey')
      ? wallet.inbox(await finance.receipt(args)) : wallet.demoWallet(args)
    const research=createResearch(db[0],{publish:finance._publish,close:finance._close,stats:finance._stats},'sandbox')
    if(!snapshot)await populate(db,wallet)
    research.sampleInvite=await seedSandbox(research,finance)
    const result=await (role==='research'?research:finance)[verb](body)
    return {result,snapshot:raw.map(d=>d.export())}
  } finally {raw.forEach(d=>d.close())}
}
self.onmessage=async ({data})=>{
  try {self.postMessage({id:data.id,...await call(data)})}
  catch(error) {
    const message=error.status ? error.message : 'The local trial could not complete this action.'
    console.error('Local trial',error.message)
    self.postMessage({id:data.id,error:message,code:error.code||'TRIAL'})
  }
}
