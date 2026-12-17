import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createTreasury } from '../server/treasury.mjs'
import { blind, finish, generateKeys, sign } from '../shared/tickets.mjs'

const keys = await generateKeys()
const publicKey = await crypto.subtle.exportKey('jwk', keys.publicKey)
const terms = {id: 'study', title: 'Synthetic release', reward: 12000, capacity: 2,
  memoTest: true, publicKey, claimOpens: 0, claimExpires: Date.now() + 3600000, example: false}
const token = () => randomBytes(32).toString('base64url')
const address = 'shielded-synthetic-destination'
const wallet = {
  mode: 'sandbox', balance: async () => 1000000, validate: async a => a.startsWith('shielded-'),
  send: async () => ({txid: 'sim-123'}),
  lookup: async () => ({state: 'confirmed', txid: 'sim-123', height: 42})
}

async function issue(policy) {
  const {request, state} = await blind(keys.publicKey, policy)
  const ticket = await finish(keys.publicKey, state, await sign(keys.privateKey, request))
  return {policy, ticket}
}

// Independent databases can reuse these synthetic signatures. Always mint fresh receipt keys.
const samples = new Map()
async function claim(policy = terms.id, sample = 0) {
  const key = policy + '/' + sample
  if (!samples.has(key)) samples.set(key, issue(policy))
  return {pass: await samples.get(key), receiptKey: token(), address}
}

function setup(t, policy = {}, overrides = {}) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const api = createTreasury(db, {...wallet, ...overrides})
  api._publish({...terms, ...policy})
  return {api, db}
}

test('immutable policies, context verification, strict input and claim window checks', async t => {
  const body = await claim()
  const {api} = setup(t)
  api._publish(terms)
  assert.throws(() => api._publish({...terms, reward: 100000}), {code: 'CONFLICT'})
  assert.throws(() => api._publish({...terms, id: 'reuse'}), {code: 'CONFLICT'})
  const foreign = await claim('other')
  await assert.rejects(api.inspect({pass: {...foreign.pass, policy: terms.id}}), {code: 'INVALID_TICKET'})
  await assert.rejects(api.redeem({...body, answers: {}}), {code: 'BAD_INPUT'})
  await assert.rejects(api.redeem({...body, receiptKey: 'short'}), {code: 'BAD_INPUT'})
  await assert.rejects(api.redeem({...body, address: 'transparent'}), {code: 'INVALID_ADDRESS'})
  await assert.rejects(api.receipt({receiptKey: body.receiptKey}), {code: 'NOT_FOUND'})
  const locked = setup(t, {claimOpens: Date.now() + 60000}).api
  assert.equal((await locked.inspect({pass: body.pass})).reward, terms.reward)
  await assert.rejects(locked.redeem(body), {code: 'LOCKED'})
  const expired = setup(t, {claimExpires: Date.now() - 1}).api
  await assert.rejects(expired.redeem(body), {code: 'EXPIRED'})
  const example = setup(t, {example: true}, {mode: 'testnet'}).api
  await assert.rejects(example.redeem(body), {code: 'EXAMPLE'})
  const db = setup(t).db
  assert.throws(() => createTreasury(db, {...wallet, mode: 'testnet'}), /separate treasury/)
})

test('reservation is atomic across validation, replay and capacity races', async t => {
  let release
  const barrier = new Promise(resolve => { release = resolve })
  let validations = 0
  const {api} = setup(t, {capacity: 1}, {
    validate: async () => {
      if (++validations === 3) release()
      await barrier
      return true
    }
  })
  const body = await claim()
  api._close(terms.id)
  const attempts = [body, {...body, receiptKey: token()}, {...body, address: address + '2'}]
  const results = await Promise.allSettled(attempts.map(a => api.redeem(a)))
  const winner = results.findIndex(r => r.status === 'fulfilled')
  assert.equal(results.filter(r => r.reason?.code === 'USED').length, 2)
  const accepted = attempts[winner]
  assert.deepEqual(await api.redeem(accepted), results[winner].value)
  await assert.rejects(api.inspect({pass: body.pass}), {code: 'USED'})
  await assert.rejects(api.redeem(await claim(terms.id, 1)), {code: 'FULL'})
  assert.deepEqual(api._stats(terms.id), {claimed: 1, submitted: 0, confirmed: 0, acknowledged: 0})
  assert.equal((await api.finance({id: terms.id})).fund.closed, true)
})

test('two valid tickets competing for the last slot cannot overspend', async t => {
  const {api} = setup(t, {capacity: 1})
  const results = await Promise.allSettled([claim(), claim(terms.id, 1)].map(async item => api.redeem(await item)))
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(results.filter(r => r.reason?.code === 'FULL').length, 1)
})

test('overlapping approvals, reconciliation, optional acknowledgement and minimized reports', async t => {
  const sends = []
  let release
  const {api, db} = setup(t, {}, {send: args => {
    sends.push(args)
    return new Promise(resolve => { release = resolve })
  }})
  const body = await claim()
  const {receiptKey} = body
  const {id} = await api.redeem(body)
  await assert.rejects(api.redeem({...await claim(terms.id, 1), receiptKey}), {code: 'RECEIPT_USED'})
  const sent = api.approve({id})
  assert.equal((await api.approve({id})).state, 'processing')
  assert.equal((await api.reconcile({id})).state, 'processing')
  assert.equal(sends.length, 1)
  release({txid: 'sim-123'})
  assert.equal((await sent).state, 'submitted')
  const memo = sends[0].memo
  assert.match(memo, /^Payment received\.\nOptional phrase: (?:[A-F0-9]{4}-){3}[A-F0-9]{4}$/)
  const phrase = memo.split(': ')[1]
  await assert.rejects(api.acknowledge({receiptKey, phrase}), {code: 'NOT_READY'})
  assert.equal((await api.reconcile({id})).height, 42)
  await assert.rejects(api.acknowledge({receiptKey, phrase: 'incorrect'}), {code: 'INVALID_PHRASE'})
  assert.equal((await api.acknowledge({receiptKey, phrase: phrase.toLowerCase().replaceAll('-', '')})).acknowledged, true)
  assert.equal((await api.approve({id})).state, 'confirmed')
  assert.equal(sends.length, 1)
  assert.deepEqual(api._stats(terms.id), {claimed: 1, submitted: 1, confirmed: 1, acknowledged: 1})
  const report = await api.finance({id: terms.id})
  assert.ok(!JSON.stringify(report).includes(address))
  const views = JSON.stringify([report, await api.treasury({}), await api.receipt({receiptKey})])
  const storage = JSON.stringify(db.prepare('SELECT * FROM payments').all())
  for (const secret of [phrase, receiptKey, body.pass.ticket.message, body.pass.ticket.signature]) {
    assert.ok(!views.includes(secret))
    assert.ok(!storage.includes(secret))
  }
  assert.ok(!views.includes(publicKey.n))
})

test('restart following interrupted broadcast requires lookup, preserves memo and receipt', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'unpaired-test-'))
  const file = join(directory, 'treasury.sqlite')
  let db = new DatabaseSync(file)
  t.after(() => {
    if (db.isOpen) db.close()
    rmSync(directory, {recursive: true})
  })
  const sends = []
  const lookups = []
  const interrupted = {...wallet, send: args => {
    sends.push(args)
    return new Promise(() => {})
  }, lookup: async args => {
    lookups.push(args)
    return wallet.lookup()
  }}
  const api = createTreasury(db, interrupted)
  api._publish(terms)
  const body = await claim()
  const {id} = await api.redeem(body)
  void api.approve({id})
  assert.equal(sends.length, 1)
  db.close()
  db = new DatabaseSync(file)
  const restarted = createTreasury(db, interrupted)
  assert.equal((await restarted.approve({id})).state, 'review')
  assert.equal((await restarted.receipt({receiptKey: body.receiptKey})).state, 'review')
  assert.equal((await restarted.reconcile({id})).state, 'confirmed')
  assert.deepEqual(lookups, [{...sends[0], txid: null}])
  assert.equal((await restarted.approve({id})).state, 'confirmed')
  assert.equal(sends.length, 1)
  await assert.rejects(restarted.redeem({...body, receiptKey: token()}), {code: 'USED'})
})

test('unknown outcomes stay in review, only definitive failure allows retry', async t => {
  let sends = 0
  let queries = 0
  const {api} = setup(t, {memoTest: false}, {
    balance: async () => { throw Error('internal error') },
    send: async ({memo}) => {
      sends++
      if (memo !== '') throw Error('unexpected memo')
      if (sends === 1) throw Error('internal error')
      if (sends === 2) throw Object.assign(Error('internal error'), {safeToRetry: true})
      return wallet.send()
    },
    lookup: async () => {
      if (++queries === 1) throw Error('internal error')
      if (queries === 2) return {state: 'review', issue: 'internal error'}
      if (queries === 3) return {state: 'failed'}
      return wallet.lookup()
    }
  })
  const body = await claim()
  const {id} = await api.redeem(body)
  assert.equal((await api.treasury({})).balance, null)
  assert.equal((await api.approve({id})).state, 'review')
  for (let i = 0; i < 2; i++) {
    const result = await api.reconcile({id})
    assert.equal(result.state, 'review')
    assert.ok(!JSON.stringify(result).includes('internal error'))
    assert.equal((await api.approve({id})).state, 'review')
  }
  assert.equal(sends, 1)
  assert.equal((await api.reconcile({id})).state, 'failed')
  assert.equal((await api.approve({id})).state, 'failed')
  assert.equal((await api.approve({id})).state, 'submitted')
  assert.equal((await api.reconcile({id})).state, 'confirmed')
  await assert.rejects(api.acknowledge({receiptKey: body.receiptKey, phrase: 'test'}), {code: 'NOT_READY'})
})

test('acknowledgement attempts persist and receipts resume after expiration', async t => {
  const body = await claim()
  const now = Date.now()
  t.mock.timers.enable({apis: ['Date'], now})
  const {api, db} = setup(t, {claimExpires: now + 1000})
  const {id} = await api.redeem(body)
  t.mock.timers.tick(2000)
  assert.equal((await api.redeem(body)).id, id)
  await api.approve({id})
  await api.reconcile({id})
  const wrong = {receiptKey: body.receiptKey, phrase: 'incorrect'}
  for (let i = 0; i < 5; i++) await assert.rejects(api.acknowledge(wrong), {code: 'INVALID_PHRASE'})
  const restarted = createTreasury(db, wallet)
  await assert.rejects(restarted.acknowledge(wrong), {code: 'RATE_LIMIT'})
  t.mock.timers.tick(60000)
  await assert.rejects(restarted.acknowledge(wrong), {code: 'INVALID_PHRASE'})
})

import { createWallet } from '../server/wallet.mjs'
import childProcess from 'node:child_process'
import { Writable } from 'node:stream'

test('only an interrupted preflight with the same wallet can return to manual approval', async t => {
  const env = {UNPAIRED_TAZ_DIR:process.cwd(), UNPAIRED_TAZ_FUNDING:'a'.repeat(64)}
  let stopAt, sends = 0, interrupted
  t.mock.method(childProcess,'execFile',(_binary,args,opts,callback) => ({
    stdin: new Writable({write(chunk,encoding,done) {
      const action = args.at(-1)
      const {txid} = JSON.parse(chunk)
      if (action === 'send') sends++
      if (action === stopAt) interrupted()
      else if (action === 'validate') callback(null, '{"valid":true}')
      else if (action === 'balance') callback(null, JSON.stringify({txid,spent:false,tip:5000000,confirmations:1,zats:20000}))
      else callback(Error('Unavailable'))
      done()
    }})
  }))
  for (const [phase, replace, expected] of [
    ['balance', false, 'failed'],
    ['balance', true, 'review'],
    ['send', false, 'review'],
    ['send', true, 'review']
  ]) {
    const db = new DatabaseSync(':memory:')
    const journal = new DatabaseSync(':memory:')
    const other = new DatabaseSync(':memory:')
    t.after(() => { db.close(); journal.close(); other.close() })
    const api = createTreasury(db, createWallet(journal,'testnet',env))
    api._publish(terms)
    const body = {...await claim(),address:'utest1' + 'q'.repeat(100)}
    const {id} = await api.redeem(body)
    stopAt = phase
    const blocked = new Promise(resolve => { interrupted = resolve })
    void api.approve({id})
    await blocked
    const restarted = createTreasury(db,createWallet(replace ? other : journal,'testnet',env))
    assert.equal((await restarted.receipt({receiptKey:body.receiptKey})).state,expected)
    if (expected === 'review') {
      assert.equal((await restarted.reconcile({id})).state,'review')
      assert.equal((await restarted.approve({id})).state,'review')
    }
  }
  assert.equal(sends,2)
})
