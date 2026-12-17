import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createWallet } from '../server/wallet.mjs'

test('only issued sandbox addresses validate and networks stay separate', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const wallet = createWallet(db,'sandbox')
  const {address} = wallet.demoWallet({})
  const other = new DatabaseSync(':memory:')
  t.after(() => other.close())
  assert.equal(await createWallet(other,'sandbox').validate(address), false)
  assert.equal(await createWallet(db,'sandbox').validate(address), true)
  for (const invalid of ['sandbox-x',address+' ', 'utest1abc', null]) assert.equal(await wallet.validate(invalid),false)
  assert.throws(() => createWallet(db,'testnet'), /separate wallet/)
  assert.throws(() => createWallet(db,'mainnet'))
  assert.throws(() => wallet.demoWallet({memo:'x'}))
})

test('a lost send response recovers once and only confirmed receipts unlock memos', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const wallet = createWallet(db,'sandbox')
  const {address} = wallet.demoWallet({})
  const p = {address,id:'one',amount:10000,memo:'Hello'}
  assert.equal(await wallet.balance(),1e12)
  await assert.rejects(wallet.send({...p,address:'sandbox-x'}),{safeToRetry:true})
  assert.deepEqual(await wallet.lookup({...p,txid:null}),{state:'failed'})
  const [{txid},again] = await Promise.all([wallet.send(p),wallet.send(p)])
  assert.match(txid,/^sim-/)
  assert.equal(again.txid,txid)
  assert.throws(() => wallet.inbox({...p,txid,state:'confirmed',height:1}))
  await assert.rejects(wallet.send({...p,memo:'different'}), /conflict/)
  const recovered = createWallet(db,'sandbox')
  assert.equal(await recovered.balance(),1e12-p.amount)
  assert.deepEqual(await recovered.lookup({...p,txid:'other'}),{state:'review'})
  const confirmed = await recovered.lookup({...p,txid:null})
  assert.deepEqual(confirmed,{state:'confirmed',txid,height:1})
  assert.deepEqual(await recovered.lookup({...p,txid}),confirmed)
  assert.deepEqual(recovered.inbox({...p,...confirmed}),{address,memo:'Hello'})
  const next = {...p,id:'two',memo:''}
  await wallet.send(next)
  assert.equal(wallet.inbox({...next,...await wallet.lookup(next)}).memo,null)
})

import childProcess from 'node:child_process'
import { Writable } from 'node:stream'

test('testnet adapter uses only JSON stdin and reconciles a lost reply without rebroadcast', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const source = 'a'.repeat(64)
  const spend = 'b'.repeat(64)
  const address = 'utest1' + 'q'.repeat(100)
  const env = {UNPAIRED_TAZ_DIR:process.cwd(), UNPAIRED_TAZ_FUNDING:source}
  const input = {id:'order',address,amount:10000,memo:'$(example)'}
  let confirmations = 0, sends = 0, matches = false
  t.mock.method(childProcess,'execFile',(_binary,args,opts,callback) => {
    assert.equal(opts.shell,false)
    assert.equal(args.includes(input.memo),false)
    assert.equal(args.includes(address),false)
    assert.equal(args.at(-2),'sender')
    assert.equal(opts.env.UNPAIRED_TREASURY_TOKEN,undefined)
    return {stdin:new Writable({write(chunk,encoding,done) {
      const body = JSON.parse(chunk)
      const answer = result => callback(null,JSON.stringify(result))
      switch (args.at(-1)) {
        case 'validate': answer({valid:body.address === address}); break
        case 'balance': answer({txid:body.txid,zats:12001,spent:false,confirmations,tip:5000000}); break
        case 'send':
          if (body.txid === spend) {
            sends++
            answer({status:'submitted',matches:true,txid:'c'.repeat(64)})
            break
          }
          assert.deepEqual(body,{txid:source,address,zats:input.amount,memo:input.memo})
          sends++
          callback(Error('private CLI message'))
          break
        case 'reconcile': answer({status:'unknown',txid:spend,matches}); break
        case 'lookup': answer({txid:body.txid,height:5000001,confirmations:1}); break
        default: assert.fail()
      }
      done()
    }})}
  })
  assert.throws(() => createWallet(db,'testnet',{}))
  const wallet = createWallet(db,'testnet',env)
  assert.throws(() => wallet.demoWallet({}),{status:403})
  assert.equal(await wallet.validate('u1mainnet'),false)
  assert.equal(await wallet.validate(address + '&&'),false)
  assert.equal(await wallet.validate(address + 'q'),false)
  assert.equal(await wallet.balance(),null)
  await assert.rejects(wallet.send(input),{safeToRetry:true})
  confirmations = 1
  await assert.rejects(wallet.send({...input,amount:10001}),{safeToRetry:true})
  await assert.rejects(wallet.send(input),/^Error: Wallet unavailable\.$/)
  assert.equal(await wallet.balance(),null)
  await assert.rejects(wallet.send({...input,id:'two'}),{safeToRetry:true})
  const restored = createWallet(db,'testnet',env)
  await assert.rejects(restored.send(input),/existing payment/)
  assert.deepEqual(await restored.lookup({...input,txid:null}),{state:'review'})
  matches = true
  assert.deepEqual(await restored.lookup(input),{state:'confirmed',txid:spend,height:5000001})
  assert.deepEqual(await restored.send(input),{txid:spend})
  assert.equal(sends,1)
  const race = await Promise.allSettled(['two','three'].map(id => restored.send({...input,id})))
  assert.equal(race.filter(r => r.status === 'fulfilled').length,1)
  assert.equal(race.find(r => r.status === 'rejected').reason.safeToRetry,true)
  assert.equal(sends,2)
  assert.throws(() => createWallet(db,'testnet',{...env,UNPAIRED_TAZ_FUNDING:spend}),/origin changed/)
})

