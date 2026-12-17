// Native wallet boundary: the real adapter runs an offline fake CLI through the real
// child-process path, with its own arguments, environment, buffer limit and timeouts.
import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { createWallet } from '../server/wallet.mjs'

const execFile = childProcess.execFile
const fake = fileURLToPath(new URL('./fixtures/fake-taz.mjs', import.meta.url))
const funding = 'a'.repeat(64)
const paid = createHash('sha256').update(funding).digest('hex')
const address = 'utest1' + 'q'.repeat(100)
const fixed = new Set(['-d', 'Ubuntu', '--exec', '/usr/bin/prlimit', '--core=0', '--', './taz',
  'sender', 'validate', 'balance', 'send', 'reconcile', 'lookup'])
const healthy = {
  validate: {out: {valid: true}},
  balance: {out: '{"txid":"$txid","zats":12001,"spent":false,"confirmations":1,"tip":5000000}'},
  send: {out: '{"status":"submitted","matches":true,"txid":"$next"}'},
  reconcile: {out: '{"status":"submitted","matches":true,"txid":"$next"}'},
  lookup: {out: '{"txid":"$txid","height":5000001,"confirmations":1}'}
}
const payment = {id: 'pay_1', address, amount: 10000, memo: 'Payment received.\nOptional phrase: $(x) "q"'}

// Each wallet directory has its own scenario, so independent variants can run concurrently.
const wallets = new Map()
function route(t) {
  if (childProcess.execFile !== execFile) return
  t.mock.method(childProcess, 'execFile', (_binary, args, opts, callback) => {
    for (const arg of args) assert.ok(fixed.has(arg), 'unexpected CLI argument')
    assert.equal(opts.shell, false)
    for (const key of Object.keys(opts.env)) assert.ok(['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'PATH'].includes(key))
    const {plan, timeouts} = wallets.get(opts.cwd)
    const action = args.at(-1)
    timeouts[action] = opts.timeout
    // Only a deliberately hanging action gets a short deadline; the kill path is Node's own.
    const timeout = plan()[action]?.hang ? 1000 : opts.timeout
    return execFile(process.execPath, [fake, ...args.slice(-2)], {...opts, timeout}, callback)
  })
}

function harness(t, scenario = {}) {
  route(t)
  const dir = mkdtempSync(join(tmpdir(), 'unpaired-fake-taz-'))
  const db = new DatabaseSync(':memory:')
  t.after(() => { db.close(); wallets.delete(dir); rmSync(dir, {recursive: true, force: true}) })
  let plan = {}
  const set = changes => {
    plan = {...plan, ...changes}
    writeFileSync(join(dir, 'scenario.json'), JSON.stringify(plan))
  }
  set({...healthy, ...scenario})
  const timeouts = {}
  wallets.set(dir, {plan: () => plan, timeouts})
  const env = {UNPAIRED_TAZ_DIR: dir, UNPAIRED_TAZ_FUNDING: funding}
  const log = () => existsSync(join(dir, 'calls.jsonl'))
    ? readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
  return {
    db, set, log, timeouts,
    wallet: createWallet(db, 'testnet', env),
    reopen: () => createWallet(db, 'testnet', env),
    actions: () => log().map(call => call.argv.at(-1)),
    sends: () => log().filter(call => call.argv.at(-1) === 'send').length,
    reserved: () => db.prepare('SELECT count(*) AS n FROM spends').get().n
  }
}

test('payment details travel only on stdin and the wallet keeps no plaintext payment data', async t => {
  const h = harness(t)
  assert.deepEqual(await h.wallet.send(payment), {txid: paid})
  assert.deepEqual(h.actions(), ['validate', 'balance', 'send'])
  assert.deepEqual(JSON.parse(h.log()[2].input), {txid: funding, address, zats: 10000, memo: payment.memo})
  assert.equal(h.timeouts.send, 240000)
  assert.equal(h.timeouts.validate, 60000)
  // The payment is not confirmed yet, so its change cannot fund another payment.
  assert.equal(await h.wallet.balance(), null)
  assert.deepEqual(await h.wallet.lookup({...payment, txid: paid}), {state: 'confirmed', txid: paid, height: 5000001})
  assert.equal(await h.wallet.balance(), 12001)
  // The signer never learns the Treasury payment ID, and storage holds no address, amount or memo.
  for (const call of h.log()) assert.equal(call.input.includes(payment.id), false)
  const tables = h.db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r => r.name)
  assert.deepEqual(tables, ['chain_origin', 'spends', 'wallet_config'])
  assert.deepEqual(Object.keys(h.db.prepare('SELECT * FROM spends').get()), ['id', 'stamp', 'source', 'txid', 'height'])
  const stored = JSON.stringify(tables.flatMap(name => h.db.prepare(`SELECT * FROM ${name}`).all()),
    (_key, value) => value instanceof Uint8Array ? '' : value)
  for (const secret of [address, 'Optional phrase', '$(x)']) assert.equal(stored.includes(secret), false)
})

test('invalid amounts, memos, IDs and non-testnet addresses never reserve or reach the signer', async t => {
  const h = harness(t)
  const invalid = [
    ...[9999, 100000001, 10000.5, '10000', 0, -10000, null].map(amount => ({amount})),
    ...['x\0', '\ud800', 'a'.repeat(513), '🪴'.repeat(128) + 'a', null, 5].map(memo => ({memo})),
    ...['', 'a/b', 'x'.repeat(97), null].map(id => ({id})),
    ...['u1' + 'q'.repeat(100), 'ztestsapling1' + 'q'.repeat(70), 'tmEXAMPLE', address + ' ', address.toUpperCase()]
      .map(address => ({address}))
  ]
  for (const change of invalid)
    await assert.rejects(h.wallet.send({...payment, ...change}), {safeToRetry: true}, JSON.stringify(change))
  assert.deepEqual(h.actions(), [])
  assert.equal(h.reserved(), 0)
  for (const change of invalid) assert.deepEqual(await h.wallet.lookup({...payment, ...change, txid: null}), {state: 'review'})
})

test('valid optional memos pass through unchanged and an absent memo equals the empty marker', async t => {
  const h = harness(t)
  const memos = [undefined, '', '🪴'.repeat(128), 'a\0b', 'Payment received.']
  for (const [index, memo] of memos.entries()) {
    const input = {...payment, id: 'memo_' + index, memo}
    const {txid} = await h.wallet.send(input)
    assert.equal(JSON.parse(h.log().at(-1).input).memo, memo ?? '')
    assert.equal((await h.wallet.lookup({...input, txid})).state, 'confirmed')
  }
  const blank = {...payment, id: 'memo_0'}
  delete blank.memo
  const first = await h.wallet.send(blank)
  assert.deepEqual(await h.wallet.send({...blank, memo: ''}), first)
  await assert.rejects(h.wallet.send({...blank, memo: 'different'}), /existing payment/)
  assert.equal(h.sends(), memos.length)
})

test('garbage, partial, oversized, failing or hung replies before reservation mean nothing was sent', async t => {
  const replies = [
    {out: 'not json'},
    {out: '{"valid":tr'},
    {out: {valid: true}, code: 1},
    {out: 'x', repeat: 70000},
    {out: '{"valid":', hang: true},
    {out: {valid: 'yes'}},
    {out: {valid: false}}
  ]
  await Promise.all(replies.map(async reply => {
    const h = harness(t, {validate: reply})
    await assert.rejects(h.wallet.send(payment), {safeToRetry: true})
    if (reply.out?.valid === false) assert.equal(await h.wallet.validate(address), false)
    else await assert.rejects(h.wallet.validate(address))
    assert.equal(h.sends(), 0)
    assert.equal(h.reserved(), 0)
  }))
  const balances = [
    {out: 'garbage'},
    {out: '{"txid":"$txid","zats":12001,"spent":false,"confirmations":0,"tip":5000000}'},
    {out: '{"txid":"$txid","zats":12001,"spent":true,"confirmations":1,"tip":5000000}'},
    {out: '{"txid":"$txid","zats":12000,"spent":false,"confirmations":1,"tip":5000000}'},
    {out: '{"txid":"$txid","zats":-1,"spent":false,"confirmations":1,"tip":5000000}'},
    {out: '{"txid":"$txid","zats":12001,"spent":false,"confirmations":2,"tip":1}'},
    {out: '{"txid":"ffff","zats":12001,"spent":false,"confirmations":1,"tip":5000000}'},
    {out: '{"txid":"$txid","zats":12001,"spent":false,"confirmations":1,"tip":5000000}', code: 1},
    {hang: true}
  ]
  await Promise.all(balances.map(async reply => {
    const h = harness(t, {balance: reply})
    await assert.rejects(h.wallet.send(payment), {safeToRetry: true})
    assert.notEqual(await h.wallet.balance(), 12001)
    assert.equal(h.sends(), 0)
    assert.equal(h.reserved(), 0)
  }))
})

test('any unclear broadcast reply stays reconcilable and is never submitted twice', async t => {
  const unclear = [
    {hang: true},
    {out: '{"status":"submitted","matches":true,', hang: true},
    {out: 'garbage'},
    {out: '{"status":"submitted","matches":true,"txid":"$next"}', code: 1},
    {out: '{"error":"operation failed"}', code: 1},
    {out: 'x', repeat: 70000},
    {out: '{"status":"unknown","matches":true,"txid":"$next"}'},
    {out: '{"status":"submitted","matches":false,"txid":"$next"}'},
    {out: '{"status":"submitted","matches":true,"txid":"not-a-txid"}'},
    {out: '{"status":"absent","matches":false,"txid":null}'}
  ]
  await Promise.all(unclear.map(async reply => {
    const h = harness(t, {send: reply})
    const error = await h.wallet.send(payment).then(() => assert.fail('unclear reply accepted'), e => e)
    assert.notEqual(error.safeToRetry, true, JSON.stringify(reply))
    assert.equal(error.message.includes(address), false)
    assert.equal(h.reserved(), 1)
    // The single note stays reserved: no balance, no other payment, no second broadcast.
    assert.equal(await h.wallet.balance(), null)
    await assert.rejects(h.wallet.send({...payment, id: 'pay_2'}), {safeToRetry: true})
    const restarted = h.reopen()
    await assert.rejects(restarted.send(payment), /existing payment/)
    h.set({reconcile: {out: '{"status":"absent","matches":false,"txid":null}'}})
    assert.deepEqual(await restarted.lookup({...payment, txid: null}), {state: 'review'})
    h.set({reconcile: {out: '{"status":"unknown","matches":false,"txid":"$next"}'}})
    assert.deepEqual(await restarted.lookup({...payment, txid: null}), {state: 'review'})
    h.set({reconcile: {out: '{"status":"unknown","matches":true,"txid":"$next"}'},
      lookup: {out: '{"error":"operation failed"}', code: 1}})
    assert.deepEqual(await restarted.lookup({...payment, txid: null}), {state: 'review'})
    h.set({lookup: {out: '{"txid":"ffff","height":5000001,"confirmations":1}'}})
    assert.deepEqual(await restarted.lookup({...payment, txid: null}), {state: 'review'})
    h.set({lookup: healthy.lookup})
    assert.deepEqual(await restarted.lookup({...payment, memo: 'other', txid: null}), {state: 'review'})
    assert.deepEqual(await restarted.lookup({...payment, txid: null}), {state: 'confirmed', txid: paid, height: 5000001})
    assert.deepEqual(await restarted.send(payment), {txid: paid})
    assert.equal(h.sends(), 1)
  }))
})

test('an acknowledged broadcast that is not mined yet stays submitted instead of review', async t => {
  const pending = {lookup: {out: '{"error":"operation failed"}', code: 1}}
  const h = harness(t, pending)
  assert.deepEqual(await h.wallet.send(payment), {txid: paid})
  assert.deepEqual(await h.wallet.lookup({...payment, txid: paid}), {state: 'submitted', txid: paid})
  assert.deepEqual(await h.reopen().lookup({...payment, txid: null}), {state: 'submitted', txid: paid})
  h.set({lookup: {hang: true}})
  assert.deepEqual(await h.wallet.lookup({...payment, txid: paid}), {state: 'submitted', txid: paid})
  // Anomalies are never relabelled as progress.
  h.set({lookup: {out: '{"txid":"ffff","height":5000001,"confirmations":1}'}})
  assert.deepEqual(await h.wallet.lookup({...payment, txid: paid}), {state: 'review'})
  assert.deepEqual(await h.wallet.lookup({...payment, txid: 'd'.repeat(64)}), {state: 'review'})
  assert.deepEqual(await h.wallet.lookup({...payment, amount: 10001, txid: paid}), {state: 'review'})
  h.set({lookup: healthy.lookup})
  assert.deepEqual(await h.wallet.lookup({...payment, txid: paid}), {state: 'confirmed', txid: paid, height: 5000001})

  // After a lost send reply, only a saved acknowledgement can upgrade review to submitted.
  const lost = harness(t, {...pending, send: {hang: true},
    reconcile: {out: '{"status":"unknown","matches":true,"txid":"$next"}'}})
  await assert.rejects(lost.wallet.send(payment), error => error.safeToRetry !== true)
  assert.deepEqual(await lost.wallet.lookup({...payment, txid: null}), {state: 'review'})
  lost.set({reconcile: healthy.reconcile})
  assert.deepEqual(await lost.wallet.lookup({...payment, txid: null}), {state: 'submitted', txid: paid})
  // The acknowledgement is now stored, so the reconcile step is not needed again.
  lost.set({reconcile: {out: 'garbage'}})
  assert.deepEqual(await lost.wallet.lookup({...payment, txid: paid}), {state: 'submitted', txid: paid})
  assert.equal(await lost.wallet.balance(), null)
  await assert.rejects(lost.wallet.send({...payment, id: 'pay_2'}), {safeToRetry: true})
  assert.equal(h.sends() + lost.sends(), 2)
})

test('an approval withdrawn before handoff releases its reservation without invoking the signer', async t => {
  const h = harness(t)
  let seen
  await assert.rejects(h.wallet.send(payment, () => {
    seen = h.reserved()
    throw Error('Approval is no longer active.')
  }), {safeToRetry: true})
  assert.equal(seen, 1)
  assert.equal(h.reserved(), 0)
  assert.equal(h.sends(), 0)
  assert.equal(await h.wallet.balance(), 12001)
  let handoffs = 0
  assert.deepEqual(await h.wallet.send(payment, () => { handoffs++ }), {txid: paid})
  assert.equal(handoffs, 1)
  assert.equal(h.sends(), 1)
})
