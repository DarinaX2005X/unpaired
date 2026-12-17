// Payment-boundary failure scenarios that cross Treasury and the wallet adapter.
// Synthetic keys, tickets and addresses only. No network, no real wallet, no transactions.
import test from 'node:test'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Writable } from 'node:stream'
import { createTreasury } from '../server/treasury.mjs'
import { createWallet } from '../server/wallet.mjs'
import { blind, finish, generateKeys, sign } from '../shared/tickets.mjs'

const keys = await generateKeys()
const publicKey = await crypto.subtle.exportKey('jwk', keys.publicKey)
const terms = {id: 'study_a', title: 'Synthetic payments', reward: 12000, capacity: 5,
  memoTest: true, publicKey, claimOpens: 0, claimExpires: Date.now() + 3600000, example: false}
const token = () => randomBytes(32).toString('base64url')
const shielded = 'utest1' + 'q'.repeat(100)

async function ticket(policy = terms.id, signer = keys) {
  const {request, state} = await blind(signer.publicKey, policy)
  return {policy, ticket: await finish(signer.publicKey, state, await sign(signer.privateKey, request))}
}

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
