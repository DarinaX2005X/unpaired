import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomInt } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { blind, finish } from '../shared/tickets.mjs'
import { invitationHash } from '../shared/invitations.mjs'
import { start, configuration } from '../server/app.mjs'
import { roundsTitle, seedSandbox } from '../server/seed.mjs'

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

test('existing standalone payment examples receive no new terms, relationships, messages or payments', async () => {
  const original = {example: true, title: 'Payment preview · Original', memoTest: false, round: {ordinal: 1}}
  const revised = {example: true, title: 'Payment preview · Revised', memoTest: true, round: {ordinal: 1}}
  const settings = [
    {id: 'a', example: true, title: roundsTitle, round: {ordinal: 1}},
    {id: 'b', example: true, title: roundsTitle, round: {ordinal: 2, previousId: 'a'}},
  ]
  // Read-only doubles also cover a partially populated legacy store. Any write would throw.
  for (const old of [[original, revised], [original], [revised]]) {
    const studies = [...old, ...settings]
    const before = structuredClone(studies)
    await seedSandbox({studies: async () => studies}, {treasury: async () => ({mode: 'sandbox'})})
    assert.deepEqual(studies, before)
  }
})

async function checkPaymentRounds(r, p, studies) {
  const first = studies.find(s => s.title === 'Payment preview · Original')
  const revised = studies.find(s => s.title === 'Payment preview · Revised')
  assert.deepEqual([first.round.ordinal, revised.round.ordinal], [1, 2])
  assert.equal(first.round.nextId, revised.id)
  assert.equal(revised.round.previousId, first.id)
  assert.equal(revised.round.projectId, first.id)
  assert.deepEqual([first.status, revised.status], ['closed', 'open'])
  assert.deepEqual(first.questions, revised.questions)
  assert.deepEqual([first.responses, revised.responses], [5, 6])
  assert.deepEqual(first.stats, {claimed: 4, submitted: 4, confirmed: 4, acknowledged: 3})
  assert.deepEqual(revised.stats, {claimed: 5, submitted: 4, confirmed: 3, acknowledged: 2})
  for (const s of [first, revised]) {
    const {fund, payments} = await p('finance', {id: s.id})
    assert.ok(s.memoTest && fund.memoTest)
    assert.equal(payments.filter(pay => pay.acknowledged).length, s.stats.acknowledged)
    assert.equal(payments.filter(pay => pay.state === 'confirmed').length, s.stats.confirmed)
  }
  const comparison = await r('compareRounds', {id: revised.id})
  const audience = comparison.questions.find(q => q.id === 'audience')
  assert.deepEqual(audience.before.counts.map(c => c.count), [2, 1, 2])
  assert.deepEqual(audience.after.counts.map(c => c.count), [5, 0, 1])
  const finding = comparison.findings.find(f => f.id === 'memo-audience')
  assert.deepEqual(finding.metric, {questionId: 'audience', values: ['Anyone with the transaction ID', 'I’m not sure']})
  assert.deepEqual(finding.before, {count: 3, total: 5})
  assert.deepEqual(finding.after, {count: 1, total: 6})
  assert.equal(finding.status, 'addressed')
  assert.equal(finding.changeNote, comparison.changeNote)
  const hint = 'Only you and the recipient can read this note.'
  assert.ok(finding.changeNote.includes(hint))
  assert.ok(!first.task.includes(hint) && revised.task.includes(hint))
  const [{threadId, text}] = finding.quotes
  const {threads} = await r('results', {id: first.id})
  const objection = threads.find(row => row.id === threadId)
  assert.equal(text, 'I looked for a lock next to the note.')
  assert.equal(objection.answers.notes, text)
  assert.equal(objection.answers.audience, 'I’m not sure')
  const {messages} = objection
  assert.deepEqual(messages.map(m => m.from), ['researcher', 'participant', 'researcher', 'participant'])
  assert.match(messages[1].text, /below the memo/)
  assert.equal(messages[2].decision, 'changed')
  assert.ok(messages[2].text.includes(hint) && messages[2].question)
  assert.match(messages[3].text, /lock screen notification/)
  const fresh = await r('results', {id: revised.id})
  assert.ok(!fresh.threads.some(row => threads.some(old => old.id === row.id)))
  assert.ok(!JSON.stringify(fresh.threads).includes(text))
  return objection
}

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
  // Two rounds each for the payment preview and the settings example.
  assert.equal(original.length, 4)
  assert.ok(original.every(s => s.example && s.responses > 0))
  assert.ok(original.some(s => s.status === 'closed'))
  const objection = await checkPaymentRounds(r, p, original)
  const second = original.find(s => s.title === roundsTitle && s.round.ordinal === 2)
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
  assert.equal(session.task, open.task)
  assert.ok(!Object.hasOwn(session, 'round'))
  for (const value of [open.round.previousId, open.round.changeNote, objection.answers.notes, objection.messages[3].text]) {
    assert.ok(!JSON.stringify(session).includes(value))
  }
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
  const prior = await r('results', {id: open.round.previousId})
  assert.deepEqual(prior.threads.find(row => row.id === objection.id), objection)
  assert.equal(prior.findings.length, 1)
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
