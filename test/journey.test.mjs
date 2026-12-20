import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomInt } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { blind, finish } from '../shared/tickets.mjs'
import { invitationHash } from '../shared/invitations.mjs'
import { start, configuration } from '../server/app.mjs'

const secret = () => randomBytes(32).toString('base64url')
const client = origin => async (verb, body = {}, expected = 200) => {
  const response = await fetch(origin + '/api/' + verb, {
    method: 'POST', headers: {origin, connection: 'close', 'Content-Type': 'application/json'}, body: JSON.stringify(body),
  })
  const data = await response.json()
  assert.equal(response.status, expected, verb + ' returned ' + (data.code ?? response.status))
  return data
}

test('testnet is explicit and requires different operator credentials', () => {
  assert.equal(configuration({}).mode, 'sandbox')
  assert.throws(() => configuration({UNPAIRED_MODE: 'mainnet'}))
  const token = secret()
  const env = {UNPAIRED_MODE: 'testnet', UNPAIRED_RESEARCH_TOKEN: token}
  assert.throws(() => configuration(env))
  assert.throws(() => configuration({...env, UNPAIRED_TREASURY_TOKEN: token}))
  assert.equal(configuration({...env, UNPAIRED_TREASURY_TOKEN: secret()}).mode, 'testnet')
})

test('two-origin invitation, independent conversation, interruption and one redemption', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'unpaired-journey-'))
  const env = {
    UNPAIRED_DATA_DIR: dir,
    UNPAIRED_RESEARCH_PORT: randomInt(15000, 25000),
    UNPAIRED_TREASURY_PORT: randomInt(25000, 35000),
  }
  let app
  t.after(async () => {
    await app?.close()
    rmSync(dir, {recursive: true, force: true})
  })
  app = await start(env)
  const r = client(app.researchUrl)
  const p = client(app.treasuryUrl)
  assert.equal((await r('env')).role, 'research')
  assert.equal((await p('env')).role, 'treasury')
  await r('treasury', {}, 404)
  await p('studies', {}, 404)
  await assert.rejects(start(env), error => error.errcode === 5)

  const original = await r('studies')
  // Two payment-memo examples and the two rounds of the settings example.
  assert.equal(original.length, 4)
  assert.ok(original.every(s => s.example && s.responses > 0))
  assert.ok(original.some(s => s.status === 'closed'))
  const second = original.find(s => s.round.ordinal === 2)
  const comparison = await r('compareRounds', {id: second.id})
  const finding = comparison.findings.find(f => f.id === 'misread-setting')
  assert.deepEqual(finding.before, {count: 8, total: 12})
  assert.deepEqual(finding.after, {count: 2, total: 12})
  assert.equal(finding.status, 'addressed')
  assert.deepEqual(comparison.questions.find(q => q.id === 'meaning').after.counts.map(c => c.count), [10, 1, 0, 1])
  const open = original.find(s => s.status === 'open')
  const token = secret()
  const hashes = (await Promise.all([token, secret()].map(invitationHash))).sort()
  const batch = {id: open.id, hashes}
  await r('invite', {id: open.id, count: 2}, 400)
  await r('invite', {...batch, token}, 400)
  assert.deepEqual(await r('invite', batch), {invited: open.invited + 2})
  assert.deepEqual(await r('invite', batch), {invited: open.invited + 2})
  await r('enter', {token: hashes[0]}, 404)
  const session = await r('enter', {token})
  assert.equal(session.id, open.id)
  const {id, publicKey} = session
  assert.ok(session.memoTest && session.claimOpens === 0)
  const key = await crypto.subtle.importKey('jwk', publicKey, {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
  const {request, state} = await blind(key, id)
  const returnKey = secret()
  const answers = {audience: session.questions[0].options[2], clarity: '1', notes: 'The fee confused me.'}
  const submission = {token, request, returnKey, answers}
  const {reply} = await r('submit', submission)
  assert.equal((await r('submit', {...submission, returnKey: secret()}, 409)).code, 'USED')
  const {threads} = await r('results', {id})
  const threadId = threads.find(thread => thread.answers.notes === answers.notes).id
  await r('followup', {id, threadId, text: 'What did you expect?'})
  await r('respond', {returnKey, text: 'A total including the fee.'})
  const update = {decision: 'changed', text: 'The preview now shows a total.', question: 'Is the fee clearer now?'}
  await r('followup', {id, threadId, ...update})
  const declined = await r('respond', {returnKey, declined: true, after: 3})
  assert.deepEqual(declined.messages[2], {from: 'researcher', ...update})
  assert.equal(declined.messages[3].declined, true)
  assert.deepEqual(declined.answers, answers)
  await r('respond', {returnKey, declined: true, after: 3, text: 'No'}, 400)
  await r('respond', {returnKey, decision: 'kept', text: 'Not a team decision'}, 400)
  await p('conversation', {returnKey}, 404)
  await r('close', {id})

  await app.close()
  app = await start(env)
  assert.equal((await r('studies')).length, original.length)
  assert.deepEqual(await r('conversation', {returnKey}), declined)
  assert.equal((await r('submit', submission)).reply, reply)
  const pass = {policy: id, ticket: await finish(key, state, reply)}
  assert.equal((await p('inspect', {pass})).reward, session.reward)
  const receiptKey = secret()
  const {address} = await p('demoWallet')
  const claim = {pass, address, receiptKey}
  await p('redeem', {...claim, address: 'mainnet'}, 422)
  const payment = await p('redeem', claim)
  assert.equal(payment.state, 'queued')
  assert.deepEqual(await p('redeem', claim), payment)
  assert.equal((await p('redeem', {...claim, receiptKey: secret()}, 409)).code, 'USED')
  const ref = {id: payment.id}
  assert.equal((await p('approve', ref)).state, 'submitted')
  await p('demoWallet', {receiptKey}, 409)
  assert.equal((await p('reconcile', ref)).state, 'confirmed')
  const {memo} = await p('demoWallet', {receiptKey})
  await p('acknowledge', {receiptKey, phrase: 'wrong'}, 422)
  await p('acknowledge', {receiptKey, phrase: memo.split('Optional phrase: ')[1]})
  assert.equal((await p('receipt', {receiptKey})).acknowledged, true)
  const before = original.find(s => s.id === id)
  const report = await r('report', {id})
  assert.equal(report.study.stats.acknowledged, before.stats.acknowledged + 1)
  assert.ok(!('replies' in report.study))
  for (const value of [update.text, update.question]) assert.ok(!JSON.stringify(report).includes(value))
  const finance = await p('finance', {id})
  assert.ok(!JSON.stringify(finance).includes(address))
  const raw = name => readFileSync(join(dir, 'sandbox', name + '.sqlite'))
  for (const value of [receiptKey, address, pass.ticket.message, payment.id]) {
    assert.ok(!JSON.stringify(report).includes(value))
    assert.ok(!raw('research').includes(value))
  }
  for (const value of [token, returnKey, answers.notes, threadId, request, update.text, update.question]) {
    assert.ok(!JSON.stringify(finance).includes(value))
    assert.ok(!raw('treasury').includes(value))
    assert.ok(!raw('wallet').includes(value))
  }
  const next = await r('sampleInvite')
  assert.notEqual((await r('enter', next)).id, id)
})
