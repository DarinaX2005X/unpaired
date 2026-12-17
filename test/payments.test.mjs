// Payment-boundary failure scenarios that cross Treasury and the wallet adapter.
// Synthetic keys, tickets and addresses only. No network, no real wallet, no transactions.
import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { Writable } from 'node:stream'
import { start } from '../server/app.mjs'
import { createResearch } from '../server/research.mjs'
import { createTreasury } from '../server/treasury.mjs'
import { createWallet } from '../server/wallet.mjs'
import { invitationHash } from '../shared/invitations.mjs'
import { blind, finish, generateKeys, sign } from '../shared/tickets.mjs'

const keys = await generateKeys()
const publicKey = await crypto.subtle.exportKey('jwk', keys.publicKey)
const terms = {id: 'study_a', title: 'Synthetic payments', reward: 12000, capacity: 5,
  memoTest: true, publicKey, claimOpens: 0, claimExpires: Date.now() + 3600000, example: false}
const token = () => randomBytes(32).toString('base64url')
const shielded = 'utest1' + 'q'.repeat(100)

async function mint(policy, signer) {
  const {request, state} = await blind(signer.publicKey, policy)
  return {policy, ticket: await finish(signer.publicKey, state, await sign(signer.privateKey, request))}
}
// Signing is slow, and every test uses its own database, so default tickets come from a shared pool.
const pool = []
let next = 0
function ticket(policy = terms.id, signer = keys) {
  if (policy !== terms.id || signer !== keys) return mint(policy, signer)
  const index = next++ % 5
  return pool[index] ??= mint(policy, signer)
}
function fresh() { next = 0 }

function memory(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  return db
}

test('a failed lookup never erases a recorded transaction or reopens it for sending', async t => {
  let sends = 0
  const replies = [{state: 'failed'}, {state: 'failed', txid: null}, {state: 'failed', txid: 'tx-other'}]
  let reply
  const api = createTreasury(memory(t), {
    mode: 'sandbox', balance: async () => 0, validate: async () => true,
    send: async () => { sends++; return {txid: 'tx-first'} },
    lookup: async () => reply
  })
  api._publish(terms)
  const {id} = await api.redeem({pass: await ticket(), address: 'shielded-a', receiptKey: token()})
  assert.equal((await api.approve({id})).state, 'submitted')
  for (reply of replies) {
    const after = await api.reconcile({id})
    assert.equal(after.state, 'review', JSON.stringify(reply))
    assert.equal(after.txid, 'tx-first')
    assert.equal((await api.approve({id})).state, 'review')
  }
  assert.equal(sends, 1)
  // The recorded transaction can still be confirmed later.
  reply = {state: 'confirmed', txid: 'tx-first', height: 7}
  assert.equal((await api.reconcile({id})).state, 'confirmed')
  assert.equal(sends, 1)
})

test('public claims cannot pile up wallet address checks', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'unpaired-payments-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  let live = 0, peak = 0
  const held = []
  t.mock.method(childProcess, 'execFile', (_binary, args, _opts, callback) => {
    assert.equal(args.at(-1), 'validate')
    live++
    peak = Math.max(peak, live)
    held.push(() => { live--; callback(null, '{"valid":true}') })
    return {stdin: new Writable({write(_chunk, _encoding, done) { done() }})}
  })
  const wallet = createWallet(memory(t), 'testnet', {UNPAIRED_TAZ_DIR: dir, UNPAIRED_TAZ_FUNDING: 'a'.repeat(64)})
  const api = createTreasury(memory(t), wallet)
  api._publish(terms)
  const pass = await ticket()
  const flood = Promise.allSettled(Array.from({length: 24},
    () => api.redeem({pass, address: shielded, receiptKey: token()})))
  // Give every request time to authenticate and reach the address check.
  await new Promise(resolve => setTimeout(resolve, 400))
  assert.ok(peak <= 4, 'concurrent address checks: ' + peak)
  assert.ok(peak >= 1)
  for (const release of held.splice(0)) release()
  const results = await flood
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  for (const r of results.filter(r => r.status === 'rejected'))
    assert.ok(['USED', 'UNAVAILABLE'].includes(r.reason.code), r.reason.code)
  assert.equal(live, 0)
})

test('amounts are integer zatoshi within bounds wherever they enter Treasury or a wallet', async t => {
  const api = createTreasury(memory(t), {mode: 'sandbox', balance: async () => 0, validate: async () => true,
    send: async () => assert.fail(), lookup: async () => assert.fail()})
  const rewards = [9999, 100000001, 12000.5, '12000', NaN, Infinity, -Infinity, -12000, 0, 2 ** 53, 2 ** 53 + 2, 21e14, 12000n, null]
  for (const reward of rewards) assert.throws(() => api._publish({...terms, reward}), {code: 'BAD_INPUT'}, String(reward))
  for (const capacity of [0, 201, 1.5, '2', NaN, 2 ** 53]) assert.throws(() => api._publish({...terms, capacity}), {code: 'BAD_INPUT'})
  assert.equal((await api.treasury({})).funds.length, 0)
  for (const reward of [10000, 100000000]) api._publish({...terms, id: 'bound_' + reward, reward,
    publicKey: {...publicKey, n: (reward === 10000 ? 'A' : 'B') + publicKey.n.slice(1)}})
  assert.deepEqual((await api.treasury({})).funds.map(f => f.reward).sort(), [10000, 100000000])

  const db = memory(t)
  const sandbox = createWallet(db, 'sandbox')
  const {address} = sandbox.demoWallet({})
  for (const amount of [NaN, Infinity, 2 ** 53, 2 ** 53 + 2, 21e14, 12000n, 10000.000001])
    await assert.rejects(sandbox.send({id: 'x', address, amount, memo: ''}), {safeToRetry: true}, String(amount))
  assert.equal(db.prepare('SELECT count(*) AS n FROM simulated').get().n, 0)
  assert.equal(await sandbox.balance(), 1e12)
})

test('a wallet balance that is not a safe integer never funds a payment', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'unpaired-payments-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  let zats, sends = 0
  t.mock.method(childProcess, 'execFile', (_binary, args, _opts, callback) => ({
    stdin: new Writable({write(chunk, _encoding, done) {
      const {txid} = JSON.parse(chunk)
      const action = args.at(-1)
      if (action === 'validate') callback(null, '{"valid":true}')
      else if (action === 'balance')
        callback(null, `{"txid":"${txid}","zats":${zats},"spent":false,"confirmations":1,"tip":5000000}`)
      else { sends++; callback(Error('unexpected')) }
      done()
    }})
  }))
  const db = memory(t)
  const wallet = createWallet(db, 'testnet', {UNPAIRED_TAZ_DIR: dir, UNPAIRED_TAZ_FUNDING: 'a'.repeat(64)})
  const payment = {id: 'p1', address: shielded, amount: 10000, memo: ''}
  for (zats of ['12001.5', '9007199254740994', '"12001"', '1e400', '-12001', 'null']) {
    assert.equal(await wallet.balance(), null, zats)
    await assert.rejects(wallet.send(payment), {safeToRetry: true}, zats)
  }
  // One zat short of the amount, the 2,000-zat fee and positive change.
  zats = '12000'
  assert.equal(await wallet.balance(), 12000)
  await assert.rejects(wallet.send(payment), {safeToRetry: true})
  assert.equal(sends, 0)
  assert.equal(db.prepare('SELECT count(*) AS n FROM spends').get().n, 0)
  // The largest possible supply is still an exact integer and is accepted.
  zats = '2100000000000000'
  assert.equal(await wallet.balance(), 21e14)
})

test('the reward ceiling holds when more tickets than slots claim and approve at once', async t => {
  const walletDb = memory(t)
  const wallet = createWallet(walletDb, 'sandbox')
  const api = createTreasury(memory(t), wallet)
  const capacity = 3
  api._publish({...terms, capacity})
  fresh()
  const passes = await Promise.all(Array.from({length: 5}, () => ticket()))
  const claims = await Promise.allSettled(passes.map(pass =>
    api.redeem({pass, address: wallet.demoWallet({}).address, receiptKey: token()})))
  const accepted = claims.filter(r => r.status === 'fulfilled').map(r => r.value)
  assert.equal(accepted.length, capacity)
  assert.ok(claims.filter(r => r.status === 'rejected').every(r => r.reason.code === 'FULL'))
  // Every approval is requested twice at the same moment.
  const ids = accepted.map(p => p.id)
  await Promise.all([...ids, ...ids].map(id => api.approve({id})))
  await Promise.all([...ids, ...ids].map(id => api.reconcile({id})))
  const simulated = walletDb.prepare('SELECT amount FROM simulated').all()
  assert.equal(simulated.length, capacity)
  assert.ok(simulated.every(row => row.amount === terms.reward))
  assert.equal(await wallet.balance(), 1e12 - capacity * terms.reward)
  const report = await api.finance({id: terms.id})
  assert.equal(report.payments.reduce((sum, p) => sum + p.amount, 0), capacity * terms.reward)
  assert.ok(report.payments.every(p => p.state === 'confirmed' && Number.isInteger(p.amount)))
  assert.deepEqual(api._stats(terms.id), {claimed: 3, submitted: 3, confirmed: 3, acknowledged: 0})
  for (const pass of passes) await assert.rejects(api.redeem({pass, address: wallet.demoWallet({}).address, receiptKey: token()}),
    error => ['USED', 'FULL'].includes(error.code))
  await Promise.all(ids.map(id => api.approve({id})))
  assert.equal(walletDb.prepare('SELECT count(*) AS n FROM simulated').get().n, capacity)
})

test('replaying a ticket after a failed or uncertain payment never creates a second payment', async t => {
  const sent = []
  let outcome
  const db = memory(t)
  const api = createTreasury(db, {
    mode: 'sandbox', balance: async () => 0, validate: async () => true,
    send: async args => {
      sent.push(args)
      if (outcome === 'retry') throw Object.assign(Error('not started'), {safeToRetry: true})
      if (outcome === 'unknown') throw Error('timeout')
      return {txid: 'tx-once'}
    },
    lookup: async () => ({state: 'review'})
  })
  api._publish(terms)
  const pass = await ticket()
  const body = {pass, address: 'shielded-a', receiptKey: token()}
  const {id} = await api.redeem(body)
  for (outcome of ['retry', 'unknown']) {
    const state = (await api.approve({id})).state
    assert.equal(state, outcome === 'retry' ? 'failed' : 'review')
    assert.equal((await api.redeem(body)).id, id)
    await assert.rejects(api.redeem({...body, receiptKey: token()}), {code: 'USED'})
    await assert.rejects(api.redeem({...body, address: 'shielded-b'}), {code: 'USED'})
    await assert.rejects(api.inspect({pass}), {code: 'USED'})
    if (outcome === 'unknown') break
    // Only a definite "not started" may be approved again, with identical details.
    outcome = 'unknown'
  }
  assert.equal(sent.length, 2)
  assert.deepEqual(sent[0], sent[1])
  assert.equal((await api.approve({id})).state, 'review')
  assert.equal(sent.length, 2)
  assert.equal(db.prepare('SELECT count(*) AS n FROM payments').get().n, 1)
})

test('the optional memo never gates, delays or changes the payout', async t => {
  const sent = []
  const api = createTreasury(memory(t), {
    mode: 'sandbox', balance: async () => 0, validate: async () => true,
    send: async args => { sent.push(args); return {txid: 'tx-' + args.id} },
    lookup: async args => ({state: 'confirmed', txid: args.txid, height: 9})
  })
  api._publish(terms)
  // Each study has its own signing key.
  const plainKeys = await generateKeys()
  api._publish({...terms, id: 'plain', memoTest: false, publicKey: await crypto.subtle.exportKey('jwk', plainKeys.publicKey)})
  const withMemo = {pass: await ticket(), address: 'shielded-a', receiptKey: token()}
  const noMemo = {pass: await ticket('plain', plainKeys), address: 'shielded-a', receiptKey: token()}
  const a = await api.redeem(withMemo)
  const b = await api.redeem(noMemo)
  // A wrong phrase before payment changes nothing and does not block approval.
  await assert.rejects(api.acknowledge({receiptKey: withMemo.receiptKey, phrase: 'wrong'}), {code: 'NOT_READY'})
  await assert.rejects(api.acknowledge({receiptKey: noMemo.receiptKey, phrase: 'wrong'}), {code: 'NOT_READY'})
  for (const {id} of [a, b]) {
    assert.equal((await api.approve({id})).state, 'submitted')
    assert.equal((await api.reconcile({id})).state, 'confirmed')
  }
  assert.deepEqual(sent.map(s => s.amount), [terms.reward, terms.reward])
  assert.ok(sent[0].memo.length > 0)
  assert.equal(sent[1].memo, '')
  const before = await api.receipt({receiptKey: withMemo.receiptKey})
  for (let i = 0; i < 7; i++) await assert.rejects(api.acknowledge({receiptKey: withMemo.receiptKey, phrase: 'wrong'}),
    error => ['INVALID_PHRASE', 'RATE_LIMIT'].includes(error.code))
  // Ignoring or failing the exercise leaves the payment exactly as it was.
  assert.deepEqual(await api.receipt({receiptKey: withMemo.receiptKey}), before)
  assert.equal(sent.length, 2)
})

test('confirmation needs the recorded transaction and a positive safe height', async t => {
  let reply, lookups = 0
  const api = createTreasury(memory(t), {
    mode: 'sandbox', balance: async () => 0, validate: async () => true,
    send: async () => ({txid: 'tx-1'}),
    lookup: async () => { lookups++; return reply }
  })
  api._publish(terms)
  const {id} = await api.redeem({pass: await ticket(), address: 'shielded-a', receiptKey: token()})
  await api.approve({id})
  const anomalies = [0, -1, 1.5, 2 ** 53, '7', null, undefined].map(height => ({state: 'confirmed', txid: 'tx-1', height}))
  anomalies.push({state: 'confirmed', txid: 'tx-2', height: 7}, {state: 'submitted', txid: 'tx-2'}, {state: 'unknown'})
  for (reply of anomalies) {
    const p = await api.reconcile({id})
    assert.notEqual(p.state, 'confirmed', JSON.stringify(reply))
    assert.equal(p.txid, 'tx-1')
    assert.equal(p.height, null)
  }
  reply = {state: 'confirmed', txid: 'tx-1', height: 7}
  assert.equal((await api.reconcile({id})).height, 7)
  // A confirmed height is final here: later lookups are not requested, so a reorg is not rechecked.
  const asked = lookups
  reply = {state: 'confirmed', txid: 'tx-1', height: 3}
  assert.equal((await api.reconcile({id})).height, 7)
  assert.equal(lookups, asked)
})

test('claim window edges follow the server clock and accepted claims stay payable after expiry', async t => {
  fresh()
  const passes = await Promise.all([ticket(), ticket(), ticket()])
  const opens = Date.now() + 10000
  const expires = opens + 10000
  t.mock.timers.enable({apis: ['Date'], now: opens - 1})
  let sends = 0
  const api = createTreasury(memory(t), {
    mode: 'sandbox', balance: async () => 0, validate: async () => true,
    send: async () => { sends++; return {txid: 'tx-' + sends} }, lookup: async () => ({state: 'review'})
  })
  api._publish({...terms, claimOpens: opens, claimExpires: expires})
  const claim = pass => api.redeem({pass, address: 'shielded-a', receiptKey: token()})
  await assert.rejects(claim(passes[0]), {code: 'LOCKED'})
  t.mock.timers.tick(1)
  const first = await claim(passes[0])
  t.mock.timers.tick(expires - opens - 1)
  await claim(passes[1])
  t.mock.timers.tick(1)
  await assert.rejects(claim(passes[2]), {code: 'EXPIRED'})
  // A skewed clock moving backwards cannot reopen a spent ticket.
  t.mock.timers.setTime(opens)
  await assert.rejects(claim(passes[0]), {code: 'USED'})
  t.mock.timers.setTime(expires + 86400000)
  assert.equal((await api.approve({id: first.id})).state, 'submitted')
  assert.equal(sends, 1)
})

test('Treasury storage and reports hold payment data only, never research records', async t => {
  const db = memory(t)
  const api = createTreasury(db, {mode: 'sandbox', balance: async () => 5, validate: async () => true,
    send: async () => ({txid: 'tx'}), lookup: async () => ({state: 'review'})})
  for (const extra of ['answers', 'invitations', 'returnKey', 'threadId', 'responses', 'token', 'questions'])
    assert.throws(() => api._publish({...terms, [extra]: 'x'}), {code: 'BAD_INPUT'})
  api._publish(terms)
  await assert.rejects(api.redeem({pass: await ticket(), address: 'shielded-a', receiptKey: token(), returnKey: token()}),
    {code: 'BAD_INPUT'})
  await api.redeem({pass: await ticket(), address: 'shielded-a', receiptKey: token()})
  const columns = name => db.prepare(`SELECT name FROM pragma_table_info('${name}')`).all().map(c => c.name)
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r => r.name),
    ['funds', 'payments', 'treasury_config'])
  assert.deepEqual(columns('payments'), ['id', 'policy', 'serial_hash', 'receipt_hash', 'address', 'state', 'operation',
    'txid', 'height', 'issue', 'acknowledged', 'attempts', 'reset_at'])
  assert.deepEqual(columns('funds'), ['id', 'modulus', 'policy', 'closed'])
  assert.deepEqual(Object.keys(JSON.parse(db.prepare('SELECT policy FROM funds').get().policy)).sort(),
    Object.keys(terms).sort())
  const {fund, payments} = await api.finance({id: terms.id})
  assert.deepEqual(Object.keys(fund).sort(), ['acknowledged', 'capacity', 'claimExpires', 'claimOpens', 'claimed', 'closed',
    'confirmed', 'example', 'id', 'memoTest', 'reward', 'submitted', 'title'])
  assert.deepEqual(Object.keys(payments[0]).sort(), ['acknowledged', 'address', 'amount', 'height', 'id', 'issue', 'memoTest',
    'policy', 'state', 'title', 'txid'])
  assert.equal(payments[0].address, '...')
})

test('an older Treasury file with an unmarked interrupted approval opens in review', async t => {
  fresh()
  const dir = mkdtempSync(join(tmpdir(), 'unpaired-payments-'))
  const file = join(dir, 'treasury.sqlite')
  let db = new DatabaseSync(file)
  t.after(() => {
    if (db.isOpen) db.close()
    rmSync(dir, {recursive: true, force: true})
  })
  const wallet = {mode: 'testnet', balance: async () => 0, validate: async () => true,
    send: async () => assert.fail('no send after recovery'), lookup: async () => ({state: 'review'}),
    preflightTag: () => 'f'.repeat(64)}
  const api = createTreasury(db, wallet)
  api._publish(terms)
  const ids = []
  for (let i = 0; i < 3; i++) ids.push((await api.redeem({pass: await ticket(), address: 'utest1x', receiptKey: token()})).id)
  // Releases before preflight markers wrote a bare operation ID while a send was in flight.
  db.prepare("UPDATE payments SET state='processing', operation=? WHERE id=?").run('0'.repeat(32), ids[0])
  db.prepare("UPDATE payments SET state='submitted', txid='tx-old' WHERE id=?").run(ids[1])
  db.close()
  db = new DatabaseSync(file)
  const reopened = createTreasury(db, wallet)
  const states = Object.fromEntries((await reopened.treasury({})).payments.map(p => [p.id, p.state]))
  assert.deepEqual([ids.map(id => states[id])], [['review', 'submitted', 'queued']])
  assert.equal((await reopened.approve({id: ids[0]})).state, 'review')
})

// The real testnet adapter drives the offline fake CLI through Node's own child-process path.
const execFile = childProcess.execFile
const fake = fileURLToPath(new URL('./fixtures/fake-taz.mjs', import.meta.url))
const funding = 'a'.repeat(64)
const healthy = {
  validate: {out: {valid: true}},
  balance: {out: '{"txid":"$txid","zats":1000000,"spent":false,"confirmations":1,"tip":5000000}'},
  send: {out: '{"status":"submitted","matches":true,"txid":"$next"}'},
  reconcile: {out: '{"status":"submitted","matches":true,"txid":"$next"}'},
  lookup: {out: '{"txid":"$txid","height":5000001,"confirmations":1}'}
}
function chain(t, scenario) {
  const dir = mkdtempSync(join(tmpdir(), 'unpaired-payments-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  let plan = {}
  const set = changes => {
    plan = {...plan, ...changes}
    writeFileSync(join(dir, 'scenario.json'), JSON.stringify(plan))
  }
  set({...healthy, ...scenario})
  t.mock.method(childProcess, 'execFile', (_binary, args, opts, callback) => {
    const timeout = plan[args.at(-1)]?.hang ? 1000 : opts.timeout
    return execFile(process.execPath, [fake, ...args.slice(-2)], {...opts, timeout}, callback)
  })
  const db = memory(t)
  const env = {UNPAIRED_TAZ_DIR: dir, UNPAIRED_TAZ_FUNDING: funding}
  const calls = () => existsSync(join(dir, 'calls.jsonl'))
    ? readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
  const sent = () => calls().filter(call => call.argv.at(-1) === 'send').map(call => JSON.parse(call.input))
  return {db, set, sent, wallet: () => createWallet(db, 'testnet', env)}
}

test('two studies share one note chain without double payment or crossed budgets', async t => {
  const h = chain(t)
  const api = createTreasury(memory(t), h.wallet())
  const otherKeys = await generateKeys()
  const studies = [
    {terms: {...terms, capacity: 2}, signer: keys},
    {terms: {...terms, id: 'study_b', reward: 15000, capacity: 2,
      publicKey: await crypto.subtle.exportKey('jwk', otherKeys.publicKey)}, signer: otherKeys}
  ]
  fresh()
  const ids = {}
  for (const {terms: policy, signer} of studies) {
    api._publish(policy)
    const passes = policy.id === terms.id ? [await ticket(), await ticket()]
      : [await mint(policy.id, signer), await mint(policy.id, signer)]
    ids[policy.id] = []
    for (const pass of passes) ids[policy.id].push((await api.redeem({pass, address: shielded, receiptKey: token()})).id)
  }
  const [a1, a2] = ids.study_a
  const [b1, b2] = ids.study_b
  // Both studies approve at once. The single note lets one through; the other did not start.
  const first = await Promise.all([api.approve({id: a1}), api.approve({id: b1})])
  assert.deepEqual(first.map(p => p.state).sort(), ['failed', 'submitted'])
  const [done, waiting] = first[0].state === 'submitted' ? [a1, b1] : [b1, a1]
  assert.equal((await api.approve({id: waiting})).state, 'failed')
  assert.equal(h.sent().length, 1)
  assert.equal((await api.reconcile({id: done})).state, 'confirmed')
  for (const id of [waiting, a2, b2]) {
    assert.equal((await api.approve({id})).state, 'submitted')
    assert.equal((await api.reconcile({id})).state, 'confirmed')
  }
  await Promise.all([a1, a2, b1, b2].map(id => api.approve({id})))
  const sent = h.sent()
  assert.equal(sent.length, 4)
  // Each broadcast spends the previous change note exactly once.
  assert.equal(new Set(sent.map(s => s.txid)).size, 4)
  assert.equal(sent[0].txid, funding)
  const amounts = {study_a: 0, study_b: 0}
  for (const {terms: policy} of studies) {
    const report = await api.finance({id: policy.id})
    assert.deepEqual(api._stats(policy.id), {claimed: 2, submitted: 2, confirmed: 2, acknowledged: 0})
    for (const p of report.payments) {
      assert.equal(p.amount, policy.reward)
      amounts[policy.id] += p.amount
    }
  }
  assert.deepEqual(amounts, {study_a: 24000, study_b: 30000})
  assert.equal(sent.reduce((sum, s) => sum + s.zats, 0), 54000)
})

test('a stalled or unavailable signer holds the queue safely and pays each claim once when it returns', async t => {
  const h = chain(t, {validate: {out: '{"error":"unavailable"}', code: 1}})
  const db = memory(t)
  const api = createTreasury(db, h.wallet())
  api._publish(terms)
  fresh()
  const ids = []
  // Claims are accepted first, then the wallet becomes unavailable for approvals.
  h.set({validate: healthy.validate})
  for (let i = 0; i < 3; i++) ids.push((await api.redeem({pass: await ticket(), address: shielded, receiptKey: token()})).id)
  h.set({validate: {out: '{"error":"unavailable"}', code: 1}})
  for (const id of ids) assert.equal((await api.approve({id})).state, 'failed')
  assert.equal(h.sent().length, 0)

  // The signer accepts the first payment and then hangs. The service restarts meanwhile.
  h.set({validate: healthy.validate, send: {hang: true}, reconcile: {out: 'garbage'}})
  const stale = api.approve({id: ids[0]})
  while (h.sent().length === 0) await new Promise(resolve => setTimeout(resolve, 20))
  const restarted = createTreasury(db, h.wallet())
  const states = () => restarted.treasury({}).then(v => v.payments.map(p => [p.id, p.state, p.txid]))
  assert.deepEqual((await states()).find(p => p[0] === ids[0]).slice(1), ['review', null])
  // Nothing else can spend while the first broadcast is unresolved.
  for (const id of ids) assert.notEqual((await restarted.approve({id})).state, 'submitted')
  // The killed process's late reply cannot overwrite the recovered state.
  assert.equal((await stale).state, 'review')
  assert.equal((await restarted.reconcile({id: ids[0]})).state, 'review')
  assert.equal(h.sent().length, 1)

  // The wallet returns and proves the original broadcast.
  h.set({send: healthy.send, reconcile: healthy.reconcile})
  assert.equal((await restarted.reconcile({id: ids[0]})).state, 'confirmed')
  for (const id of ids.slice(1)) {
    assert.equal((await restarted.approve({id})).state, 'submitted')
    assert.equal((await restarted.reconcile({id})).state, 'confirmed')
  }
  await Promise.all(ids.map(id => restarted.approve({id})))
  assert.equal(h.sent().length, 3)
  assert.equal(new Set(h.sent().map(s => s.txid)).size, 3)
  assert.deepEqual((await states()).map(p => p[1]), ['confirmed', 'confirmed', 'confirmed'])
})

// Lost or restored Treasury ledger. The spent-ticket set lives only in treasury.sqlite.
const closes = Date.now() + 3600000
const studySetup = {title: 'Synthetic ledger', intro: 'Synthetic.', task: 'Synthetic task.', capacity: 2, reward: 10000,
  closes, claimOpens: 0, claimExpires: closes + 3600000, memoTest: false,
  questions: [{id: 'score', type: 'rating', prompt: 'How easy?', required: true}]}

test('a restored or deleted Treasury ledger refuses to start instead of reopening paid tickets', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'unpaired-ledger-'))
  const env = {UNPAIRED_DATA_DIR: dir, UNPAIRED_RESEARCH_PORT: randomInt(15000, 25000),
    UNPAIRED_TREASURY_PORT: randomInt(25000, 35000)}
  let app
  t.after(async () => {
    await app?.close()
    rmSync(dir, {recursive: true, force: true})
  })
  const file = name => join(dir, 'sandbox', name + '.sqlite')
  const call = origin => async (verb, body = {}, expected = 200) => {
    const response = await fetch(origin + '/api/' + verb, {method: 'POST',
      headers: {origin, connection: 'close', 'Content-Type': 'application/json'}, body: JSON.stringify(body)})
    const data = await response.json()
    assert.equal(response.status, expected, verb + ' returned ' + (data.code ?? response.status))
    return data
  }
  app = await start(env)
  const r = call(app.researchUrl)
  const p = call(app.treasuryUrl)
  const study = await r('publish', {setup: studySetup, requestId: token()})
  const invites = [token(), token()]
  await r('invite', {id: study.id, hashes: await Promise.all(invites.map(invitationHash))})
  const passes = []
  for (const invite of invites) {
    const session = await r('enter', {token: invite})
    const key = await crypto.subtle.importKey('jwk', session.publicKey, {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
    const {request, state} = await blind(key, study.id)
    const {reply} = await r('submit', {token: invite, request, returnKey: token(), answers: {score: '3'}})
    passes.push({policy: study.id, ticket: await finish(key, state, reply)})
  }
  await app.close()
  app = null
  // A backup taken after enrollment and before any reward was paid.
  copyFileSync(file('treasury'), join(dir, 'backup.sqlite'))
  app = await start(env)
  const address = (await p('demoWallet')).address
  const claim = {pass: passes[0], address, receiptKey: token()}
  const {id} = await p('redeem', claim)
  await p('approve', {id})
  assert.equal((await p('reconcile', {id})).state, 'confirmed')
  await app.close()
  app = null
  copyFileSync(file('treasury'), join(dir, 'latest.sqlite'))
  // A service that starts anyway is closed at once, so a regression fails instead of hanging.
  async function refused() {
    const outcome = await start(env).then(service => service, error => error)
    if (!(outcome instanceof Error)) {
      await outcome.close()
      assert.fail('Treasury started with a ledger that lacks paid rewards.')
    }
    assert.match(outcome.message, /missing payments the wallet already recorded/)
  }

  // Restoring the older backup would forget that the first ticket was paid.
  copyFileSync(join(dir, 'backup.sqlite'), file('treasury'))
  await refused()
  // A deleted ledger is refused the same way, and stays refused on the next plain restart.
  rmSync(file('treasury'))
  await refused()
  await refused()

  // The latest ledger resumes exactly where it stopped.
  copyFileSync(join(dir, 'latest.sqlite'), file('treasury'))
  app = await start(env)
  assert.equal((await p('redeem', {...claim, receiptKey: token()}, 409)).code, 'USED')
  assert.equal((await p('receipt', {receiptKey: claim.receiptKey})).state, 'confirmed')
  const second = await p('redeem', {pass: passes[1], address, receiptKey: token()})
  await p('approve', {id: second.id})
  assert.equal((await p('reconcile', {id: second.id})).state, 'confirmed')
  await app.close()
  app = null
  const wallet = new DatabaseSync(file('wallet'))
  try {
    assert.equal(wallet.prepare('SELECT count(*) AS n FROM simulated WHERE address=?').get(address).n, 2)
  } finally {
    wallet.close()
  }
})

test('no path re-registers an existing study with a fresh Treasury, so its tickets cannot claim there', async t => {
  const researchDb = memory(t)
  const first = createTreasury(memory(t), {mode: 'sandbox', balance: async () => 0, validate: async () => true,
    send: async () => ({txid: 'tx'}), lookup: async () => ({state: 'review'})})
  const bridge = api => ({publish: api._publish, close: api._close, stats: api._stats})
  const research = createResearch(researchDb, bridge(first))
  const requestId = token()
  const study = await research.publish({setup: studySetup, requestId})
  const invite = token()
  await research.invite({id: study.id, hashes: [await invitationHash(invite)]})
  const session = await research.enter({token: invite})
  const key = await crypto.subtle.importKey('jwk', session.publicKey, {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
  const {request, state} = await blind(key, study.id)
  const {reply} = await research.submit({token: invite, request, returnKey: token(), answers: {score: '3'}})
  const pass = {policy: study.id, ticket: await finish(key, state, reply)}
  assert.equal((await first.inspect({pass})).reward, studySetup.reward)

  // Research restarts against an empty Treasury. Nothing is published at startup.
  const fresh = createTreasury(memory(t), {mode: 'sandbox', balance: async () => 0, validate: async () => true,
    send: async () => assert.fail(), lookup: async () => assert.fail()})
  const restarted = createResearch(researchDb, bridge(fresh))
  assert.equal((await fresh.treasury({})).funds.length, 0)
  // Replaying the original publish returns the stored study without registering it again.
  assert.equal((await restarted.publish({setup: studySetup, requestId})).id, study.id)
  assert.equal((await fresh.treasury({})).funds.length, 0)
  await assert.rejects(fresh.inspect({pass}), {code: 'NOT_FOUND'})
  await assert.rejects(fresh.redeem({pass, address: 'shielded-a', receiptKey: token()}), {code: 'NOT_FOUND'})
  // A new publish is a new study with a new ID and key, which the old ticket cannot satisfy.
  const other = await restarted.publish({setup: studySetup})
  assert.notEqual(other.id, study.id)
  await assert.rejects(fresh.inspect({pass: {...pass, policy: other.id}}), {code: 'INVALID_TICKET'})
  await assert.rejects(fresh.inspect({pass}), {code: 'NOT_FOUND'})
  // Closing the old study cannot register it either.
  await assert.rejects(restarted.close({id: study.id}), {code: 'NOT_FOUND'})
  assert.deepEqual((await fresh.treasury({})).funds.map(f => f.id), [other.id])
})
