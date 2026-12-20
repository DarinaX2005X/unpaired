// Build only from the synthetic seed. No operator database, working store or wallet
// is opened. Private issuance material never goes into the downloadable fixture.
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createWallet } from '../server/wallet.mjs'
import { createTreasury } from '../server/treasury.mjs'
import { createResearch } from '../server/research.mjs'
import { seedSandbox } from '../server/seed.mjs'
import { loadEvidence } from '../server/app.mjs'
import { fileURLToPath } from 'node:url'
const stores = [0,1,2].map(() => new DatabaseSync(':memory:'))
const [r,t,w] = stores
const wallet = createWallet(w, 'sandbox', {})
const treasury = createTreasury(t, wallet)
treasury.demoWallet = async args => Object.hasOwn(args,'receiptKey') ?
  wallet.inbox(await treasury.receipt(args)) : wallet.demoWallet(args)
const research = createResearch(r, {publish:treasury._publish,close:treasury._close,stats:treasury._stats}, 'sandbox')
await seedSandbox(research,treasury)
const tables = [['studies','invitations','threads','messages','message_context','rounds','findings'],['funds','payments'],['simulated']]
const data = stores.map((db,n) => Object.fromEntries(tables[n].map(name=>{
  const rows=db.prepare('SELECT * FROM '+name+' ORDER BY rowid').all()
  if(name==='studies') for (const row of rows) row.privateJwk=''
  if(name==='threads') for (const row of rows) row.reply=''
  if(name==='simulated') for (const row of rows) row.memo=''
  return [name,rows]
})))
const evidence=loadEvidence(fileURLToPath(new URL('../docs/',import.meta.url)))
const dir=new URL('../dist/fixture/',import.meta.url)
mkdirSync(dir,{recursive:true})
writeFileSync(new URL('studies.json',dir),JSON.stringify({data,evidence,created:Date.now()}))
for(const db of stores)db.close()
console.log('Fresh synthetic fixture',data[0].studies.length,'studies,',data[0].threads.length,'responses')
