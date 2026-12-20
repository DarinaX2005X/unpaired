import test from 'node:test'
import assert from 'node:assert/strict'
import init from 'sql.js'
import {createRoleRun} from '../hosting/role-run.mjs'
import {roleStudy} from '../hosting/role-example.mjs'
import {adapter} from '../hosting/sql-adapter.mjs'

test('the isolated roles walkthrough declines a follow-up and pays the blind ticket once', async t=>{
  const SQL = await init()
  function createStores(){
    const raw = [0,1,2].map(()=>new SQL.Database())
    t.after(()=>raw.forEach(db=>db.close()))
    return raw.map(adapter)
  }
  const dbs = createStores()
  const run = createRoleRun(dbs)
  const view = async role => (await run.view(role)).data
  const empty = await view('treasury')
  assert.equal(empty.count,0)
  assert.equal(empty.remaining,roleStudy.reward*roleStudy.capacity)
  assert.equal(await run.act('submit',{answer:roleStudy.answers[0]}),'followup')
  assert.equal((await view('research')).threads[0].answer,roleStudy.answers[0])
  assert.equal((await view('participant')).ticketReady,true)
  assert.equal((await view('treasury')).count,0)
  await run.act('followup',{text:roleStudy.followups[0]})
  await run.act('decline')
  assert.equal((await view('participant')).messages.at(-1).declined,true)
  assert.equal((await view('research')).threads[0].messages.at(-1).declined,true)
  await run.act('claim')
  const queued = await view('treasury')
  assert.equal(queued.payment.state,'queued')
  assert.equal(queued.payment.amount,roleStudy.reward)
  assert.equal(queued.count,1)
  await run.act('approve')
  const confirmed = await view('treasury')
  assert.equal(confirmed.payment.state,'confirmed')
  assert.equal(confirmed.walletBalance,empty.walletBalance-roleStudy.reward)
  assert.equal((await view('participant')).receipt.state,'confirmed')
  await run.act('replay')
  assert.equal((await view('participant')).replayCode,'USED')
  const after = await view('treasury')
  assert.deepEqual(after.replay.before,after.replay.after)
  assert.equal(after.count,1)
  assert.equal(after.confirmed,1)
  assert.equal(after.remaining,roleStudy.reward*(roleStudy.capacity-1))
  const research = JSON.stringify(await view('research'))
  const finance = JSON.stringify(after)
  assert.ok(!research.includes(queued.payment.address))
  assert.ok(!finance.includes(roleStudy.answers[0]))
  assert.ok(!finance.includes(roleStudy.followups[0]))
  const storedFeedback = dbs[0].prepare('SELECT * FROM threads').get()
  const records = [1,2].map(i=>JSON.stringify(dbs[i].prepare(
    i===1?'SELECT * FROM payments':'SELECT * FROM simulated').all()))
  for(const record of records){
    assert.ok(!record.includes(roleStudy.answers[0]))
    assert.ok(!record.includes(storedFeedback.id))
    assert.ok(!record.includes(storedFeedback.returnHash))
  }
  const spent = dbs[1].prepare('SELECT * FROM payments').get()
  assert.ok(!JSON.stringify(storedFeedback).includes(spent.serial_hash))
  assert.ok(!JSON.stringify(storedFeedback).includes(spent.address))

  const freshDbs = createStores()
  const fresh = createRoleRun(freshDbs)
  assert.deepEqual((await fresh.view('treasury')).data,empty)
  assert.deepEqual((await fresh.view('research')).data,{threads:[]})
  assert.equal((await fresh.view('participant')).data.ticketReady,false)
})
