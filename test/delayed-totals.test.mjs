import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import {createResearch} from '../server/research.mjs'
import {createTreasury} from '../server/treasury.mjs'
import {createWallet} from '../server/wallet.mjs'
import {invitationHash} from '../shared/invitations.mjs'
import {blind,finish} from '../shared/tickets.mjs'
import {groupEvidence,sameGroup} from '../shared/review.mjs'

const secret = () => randomBytes(32).toString('base64url')

test('hidden totals stay out of all research views while Treasury pays, including across restart', async t => {
  const start = Date.now()
  t.mock.timers.enable({apis:['Date'],now:start})
  const closes = start + 3600000
  const setup = {
    title:'Payment preview',intro:'A fictional study.',task:'Review the example.',
    questions:[{id:'score',type:'rating',prompt:'How clear?',required:true}],
    capacity:4,reward:1000000,memoTest:true,delayTotals:true,
    closes,claimOpens:closes,claimExpires:closes+3600000
  }
  const dbs = Array.from({length:3},()=>new DatabaseSync(':memory:'))
  t.after(()=>dbs.forEach(db=>db.close()))
  const wallet = createWallet(dbs[2],'sandbox')
  const finance = createTreasury(dbs[1],wallet)
  const reopen = () => createResearch(dbs[0],{
    publish:finance._publish,close:finance._close,stats:finance._stats
  },'sandbox')
  const research = reopen()
  await assert.rejects(research.publish({setup:{...setup,claimOpens:0}}),{code:'BAD_INPUT'})
  const {id,stats} = await research.publish({setup})
  assert.equal(stats,null)
  const token = secret()
  await research.invite({id,hashes:[await invitationHash(token)]})
  const {publicKey} = await research.enter({token})
  const key = await crypto.subtle.importKey('jwk',publicKey,{name:'RSA-PSS',hash:'SHA-384'},true,['verify'])
  const {request,state} = await blind(key,id)
  const {reply} = await research.submit({token,returnKey:secret(),answers:{score:'4'},request})
  const claim = {
    pass:{policy:id,ticket:await finish(key,state,reply)},
    address:wallet.demoWallet({}).address,receiptKey:secret()
  }
  await assert.rejects(finance.redeem(claim),{code:'LOCKED'})
  t.mock.timers.setTime(closes)
  const order = await finance.redeem(claim)
  await finance.approve({id:order.id})
  await finance.reconcile({id:order.id})
  assert.equal((await finance.finance({id})).fund.confirmed,1)
  await assert.rejects(finance.redeem({...claim,receiptKey:secret()}),{code:'USED'})
  t.mock.timers.setTime(setup.claimExpires-1)
  const fresh = reopen()
  const hidden = (await fresh.report({id})).study
  assert.equal(hidden.responses,1)
  assert.equal(hidden.stats,null)
  assert.equal((await fresh.studies({}))[0].stats,null)
  assert.equal((await fresh.results({id})).study.stats,null)
  assert.deepEqual(groupEvidence(hidden),{responses:1,memo:null})
  t.mock.timers.tick(1)
  const visible = (await fresh.report({id})).study
  assert.deepEqual(visible.stats,{claimed:1,submitted:1,confirmed:1,acknowledged:0})
  assert.equal(sameGroup(groupEvidence(hidden),groupEvidence(visible)),false)
})
