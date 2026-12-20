// End-to-end privacy experiment against a real sandbox server.
// Starts its own server on fresh loopback ports with a temporary data store,
// talks to it only over HTTP like the browser does, and prints step names
// with pass or fail. It never prints invitation links, answers, tokens,
// wallet destinations or which payment belongs to which participant.
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual as equal } from 'node:util'
import { blind, finish } from '../../shared/tickets.mjs'
import { invitationHash } from '../../shared/invitations.mjs'
import { b64sha, client, expect, hexsha, keep, launch, marker, ok, redact, rejected, removeDir, runner, secret, stop } from './lib.mjs'

const clone = value => structuredClone(value)

// ---------- export auditors ----------
// Each returns a list of reasons (names only, never values). Empty means clean.

const researchKeyLeak = /address|txid|receipt|ticket|serial|signature|payment|amount|returnKey|token|hash|wallet|memoPhrase/i
const treasuryKeyLeak = /answer|returnKey|token|thread|message|conversation|invit|request|reply|notes|feedback/i

function walkKeys(value, visit, path = '$') {
  if (Array.isArray(value)) value.forEach((v, i) => walkKeys(v, visit, path + '[' + i + ']'))
  else if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) { visit(key, path); walkKeys(v, visit, path + '.' + key) }
  }
}

function scanValues(data, forbidden) {
  const text = JSON.stringify(data ?? null)
  return [...forbidden].filter(([, value]) => text.includes(value)).map(([name]) => 'contains ' + name)
}

const sameKeys = (object, keys) => object && typeof object === 'object' &&
  !Array.isArray(object) && equal(Object.keys(object).sort(), [...keys].sort())

// Use exact fixtures, including every nested key, rather than accepting arbitrary
// metadata. Only generated IDs, confirmation heights and timestamps come from responses.
function auditResearch(report, expected) {
  const reasons = []
  if (!sameKeys(report, ['study', 'answers', 'findings'])) reasons.push('unexpected top-level fields')
  if (!equal(report?.study, expected.study)) reasons.push('unexpected study fields or values')
  if (!equal(report?.findings, expected.findings)) reasons.push('unexpected finding fields or values')
  if (expected.threadIds.some(id => JSON.stringify(report ?? null).includes(id))) reasons.push('report exposes source thread id')
  const byNotes = (a, b) => a.notes.localeCompare(b.notes)
  if (!Array.isArray(report?.answers) || !report.answers.every(a => typeof a?.notes === 'string') ||
      !equal([...report.answers].sort(byNotes), [...expected.answers].sort(byNotes))) {
    reasons.push('answers differ from what participants submitted')
  }
  // Only the aggregate counters and the fixed study terms may mention payment concepts.
  walkKeys(report, (key, path) => {
    if (path === '$.study.stats') return
    if (researchKeyLeak.test(key)) reasons.push('payment field in research')
  })
  return [...reasons, ...scanValues(report, expected.forbidden)]
}

function auditTreasury(finance, expected) {
  const reasons = []
  if (!sameKeys(finance, ['fund', 'payments'])) reasons.push('unexpected top-level fields')
  if (!equal(finance?.fund, expected.fund)) reasons.push('unexpected fund fields or values')
  if (!equal(finance?.payments, expected.payments)) reasons.push('unexpected payment fields or values')
  walkKeys(finance, key => {
    if (treasuryKeyLeak.test(key)) reasons.push('research field in finance')
  })
  return [...reasons, ...scanValues(finance, expected.forbidden)]
}

// ---------- the experiment ----------

const {results, step} = runner()

async function experiment(state) {
  const questions = [
    {id: 'clarity', type: 'rating', prompt: 'How clear was the payment preview?', required: true},
    {id: 'audience', type: 'choice', prompt: 'Who can read the memo?', required: true,
      options: ['Only sender and recipient', 'Anyone with the transaction ID', 'Not sure']},
    {id: 'notes', type: 'text', prompt: 'What helped you decide?', required: false},
  ]
  const now = Date.now()
  const day = 86400000
  const taskMarker = keep(marker()), nextTaskMarker = keep(marker())
  const setup = {
    title: 'Verification study ' + randomBytes(3).toString('hex'),
    intro: 'Synthetic study created by the verification experiment.',
    task: 'Read the preview and answer three questions. Reference ' + taskMarker + '.',
    capacity: 2, reward: 250000, memoTest: false,
    closes: now + day, claimOpens: 0, claimExpires: now + 2 * day, questions,
  }
  const people = {
    negative: {canary: marker(), rating: '1', choice: questions[1].options[1],
      words: 'Confusing and stressful. I could not tell who sees the memo and I would not use this wallet.'},
    positive: {canary: marker(), rating: '5', choice: questions[1].options[0],
      words: 'Clear and calm. The note under the memo answered my question right away.'},
  }
  let R, T, study, next, nextSetup, key, balanceBefore, comparison
  const fresh = {canary: marker(), rating: '4', choice: questions[1].options[0],
    words: 'The new description says only the recipient and sender can read it.'}
  const payments = []
  const validTime = time => Number.isSafeInteger(time) && time > 0 && time < setup.closes

  await step('start sandbox server on fresh loopback ports', async () => {
    state.dir = mkdtempSync(join(tmpdir(), 'unpaired-verify-'))
    for (let attempt = 1; ; attempt++) {
      const server = await launch(state.dir)
      state.child = server.child
      try {
        await server.ready
        R = client(server.researchUrl)
        T = client(server.treasuryUrl)
        return 'ports avoid 4321 and 4322'
      } catch (error) {
        await stop(server.child)
        if (attempt >= 2) throw error
      }
    }
  })

  await step('two separate origins with separate roles', async () => {
    const r = await ok(R, 'env'), t = await ok(T, 'env')
    expect(r.role === 'research' && t.role === 'treasury', 'roles are not separated')
    expect(r.mode === 'sandbox' && t.mode === 'sandbox', 'server is not in sandbox mode')
    await rejected(R, 'finance', {id: 'x'}, 404, 'NOT_FOUND')
    await rejected(R, 'redeem', {}, 404, 'NOT_FOUND')
    await rejected(T, 'report', {id: 'x'}, 404, 'NOT_FOUND')
    await rejected(T, 'submit', {}, 404, 'NOT_FOUND')
  })

  await step('researcher publishes a study with a fixed reward', async () => {
    study = await ok(R, 'publish', {setup})
    expect(study.reward === setup.reward && study.capacity === 2 && !study.example, 'study terms differ')
    const fund = (await ok(T, 'treasury')).funds.find(f => f.id === study.id)
    expect(fund && fund.reward === setup.reward && !('publicKey' in fund), 'treasury did not receive the public policy')
    expect(!JSON.stringify(fund).includes(taskMarker), 'treasury received research-only study text')
  })

  await step('two invitations issued; capacity enforced', async () => {
    for (const person of Object.values(people)) person.token = keep(secret())
    const hashes = await Promise.all(Object.values(people).map(p => invitationHash(p.token)))
    for (const [i, person] of Object.values(people).entries()) person.tokenHash = keep(hashes[i])
    const invited = await ok(R, 'invite', {id: study.id, hashes})
    expect(invited.invited === 2, 'expected two invitations')
    await rejected(R, 'invite', {id: study.id, hashes: [await invitationHash(secret())]}, 409, 'CAPACITY')
  })

  async function submit(person, round) {
    const session = await ok(R, 'enter', {token: person.token})
    expect(session.id === round.id && session.reward === setup.reward, 'session terms differ')
    expect(!('round' in session), 'participant received internal round metadata')
    if (nextSetup) {
      const forbidden = [nextSetup.round.changeNote, taskMarker, ...state.threadIds, people.negative.canary,
        people.positive.canary, people.negative.update.text, people.negative.update.question]
      expect(!forbidden.some(value => JSON.stringify(session).includes(value)), 'fresh cohort received earlier evidence')
    }
    const publicKey = await crypto.subtle.importKey('jwk', session.publicKey, {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
    const {request, state: blindState} = await blind(publicKey, session.id)
    person.request = keep(request)
    person.returnKey = keep(secret())
    person.answers = {clarity: person.rating, audience: person.choice, notes: person.words + ' Ref ' + person.canary + '.'}
    keep(person.canary, person.answers.notes, person.words)
    person.submission = {token: person.token, answers: person.answers, request, returnKey: person.returnKey}
    const {reply} = await ok(R, 'submit', person.submission)
    person.reply = keep(reply)
    const ticket = await finish(publicKey, blindState, reply)
    person.pass = {policy: session.id, ticket}
    person.serial = keep(Buffer.from(ticket.message, 'base64url').subarray(-32).toString('base64url'))
    keep(ticket.message, ticket.signature, hexsha(person.serial), b64sha(person.returnKey), hexsha(person.returnKey))
    expect(ticket.signature !== reply, 'unblinded signature equals the issued blind signature')
    expect(!ticket.message.includes(request) && !request.includes(ticket.signature), 'ticket reveals the blinded request')
    return publicKey
  }

  for (const [label, person] of Object.entries(people)) {
    await step('participant submits ' + label + ' feedback and unblinds a reward ticket', async () => {
      key = await submit(person, study)
    })
  }

  await step('tickets are distinct and randomized', async () => {
    const [a, b] = Object.values(people)
    expect(a.pass.ticket.message !== b.pass.ticket.message && a.pass.ticket.signature !== b.pass.ticket.signature, 'tickets repeat')
    expect(a.serial !== b.serial && a.request !== b.request, 'serials or blinded requests repeat')
  })

  await step('duplicate use of an invitation is rejected', async () => {
    const p = people.negative
    await rejected(R, 'enter', {token: p.token}, 409, 'USED')
    const second = await blind(key, study.id)
    await rejected(R, 'submit', {...p.submission, request: second.request, returnKey: secret()}, 409, 'USED')
    await rejected(R, 'submit', {...p.submission, answers: people.positive.answers}, 409, 'USED')
    // An exact retry after a browser crash returns the same signature, never a second one.
    const replay = await ok(R, 'submit', p.submission)
    expect(replay.reply === p.reply, 'exact retry issued a different signature')
    const listed = (await ok(R, 'studies')).find(s => s.id === study.id)
    expect(listed.responses === 2, 'expected exactly two responses')
  })

  await step('follow-up runs through the private conversation pass', async () => {
    const neg = people.negative, pos = people.positive
    neg.question = keep('Which part felt stressful? ' + marker())
    neg.answer = keep('The memo field had no explanation. ' + marker())
    pos.unprompted = keep('One more thought: the fee line was easy to read. ' + marker())
    const {threads} = await ok(R, 'results', {id: study.id})
    expect(threads.length === 2 && threads.every(t => sameKeys(t, ['id', 'answers', 'messages'])), 'unexpected thread shape')
    const target = threads.find(t => t.answers.notes === neg.answers.notes)
    expect(target, 'researcher cannot find the thread by its feedback')
    state.threadIds = threads.map(t => keep(t.id))
    await ok(R, 'followup', {id: study.id, threadId: target.id, text: neg.question})
    const seen = await ok(R, 'conversation', {returnKey: neg.returnKey})
    expect(seen.title === setup.title && seen.messages.at(-1)?.text === neg.question &&
      seen.messages.at(-1)?.from === 'researcher', 'participant does not see the researcher question')
    await ok(R, 'respond', {returnKey: neg.returnKey, text: neg.answer})
    await ok(R, 'respond', {returnKey: pos.returnKey, text: pos.unprompted})
    const other = JSON.stringify(await ok(R, 'conversation', {returnKey: pos.returnKey}))
    expect(!other.includes(neg.question) && !other.includes(neg.answer), 'conversations are not isolated')
    await rejected(R, 'conversation', {returnKey: neg.token}, 404, 'NOT_FOUND')
    await rejected(R, 'conversation', {returnKey: secret()}, 404, 'NOT_FOUND')
    const after = (await ok(R, 'results', {id: study.id})).threads
    const thread = id => JSON.stringify(after.find(t => t.id === id)?.messages)
    expect(thread(target.id).includes(neg.answer), 'researcher does not see the participant reply')
    expect(after.some(t => t.id !== target.id && thread(t.id).includes(pos.unprompted)), 'researcher does not see the unprompted message')
  })

  await step('Research records a finding from a participant quote and counted answer', async () => {
    const {threads} = await ok(R, 'results', {id: study.id})
    const source = threads.find(t => t.answers.notes === people.negative.answers.notes)
    const statement = keep('Participant misread the memo. Finding ' + marker())
    const changeNote = keep('Explain the memo audience. Change ' + marker())
    const id = 'memo-clarity'
    const quote = people.negative.words
    const metric = {questionId: 'audience', values: [questions[1].options[1]]}
    const {created} = await ok(R, 'saveFinding', {id: study.id, finding: {id, statement, quotes: [{threadId: source.id, text: quote}], metric}})
    const {updated} = await ok(R, 'addressFinding', {id: study.id, findingId: id, changeNote})
    expect(validTime(created) && validTime(updated) && updated >= created, 'invalid finding timestamps')
    state.findings = [{id, created, updated, statement, changeNote, quotes: [quote], metric, measure: {count: 1, total: 2},
      revision: 2, status: 'addressed', check: null}]
    const before = await ok(R, 'report', {id: study.id})
    expect(equal(before.findings, state.findings), 'addressed finding differs from what the researcher recorded')
    const results = await ok(R, 'results', {id: study.id})
    expect(results.findings.length === 1 && results.findings[0].quotes[0].threadId === source.id,
      'Research workspace did not retain the expected source quote')
  })

  await step('participant sees the change and declines a new question without losing the reward', async () => {
    const person = people.negative
    person.update = {decision: 'changed', text: keep('The preview now names both readers. ' + marker()),
      question: keep('Who do you think can read the memo now? ' + marker())}
    const source = (await ok(R, 'results', {id: study.id})).threads.find(t => t.answers.notes === person.answers.notes)
    await ok(R, 'followup', {id: study.id, threadId: source.id, ...person.update})
    const {returnKey} = person
    const seen = await ok(R, 'conversation', {returnKey})
    expect(equal(seen.answers, person.answers) && seen.messages[1]?.text === person.answer &&
      equal(seen.messages.at(-1), {from: 'researcher', ...person.update}), 'missing original, clarification or decision')
    const decline = {returnKey, after: seen.messages.length, declined: true}
    const declined = await ok(R, 'respond', decline)
    expect(declined.messages.at(-1)?.declined === true && equal(await ok(R, 'respond', decline), declined),
      'decline or retry differs')
    const other = JSON.stringify(await ok(R, 'conversation', {returnKey: people.positive.returnKey}))
    expect(!other.includes(person.update.question) && !other.includes(person.update.text), 'decision crossed threads')
  })

  await step('enrollment closes; earned tickets stay valid', async () => {
    const closed = await ok(R, 'close', {id: study.id})
    expect(closed.status === 'closed', 'study did not close')
    for (const person of Object.values(people)) {
      const terms = await ok(T, 'inspect', {pass: person.pass})
      expect(terms.reward === setup.reward && terms.title === setup.title, 'ticket terms differ')
    }
  })

  await step('rewards redeemed in reverse order of submission', async () => {
    balanceBefore = (await ok(T, 'treasury')).balance
    expect(Number.isSafeInteger(balanceBefore), 'sandbox balance unavailable')
    for (const person of [people.positive, people.negative]) {
      person.address = keep((await ok(T, 'demoWallet')).address)
      keep(person.address.slice(0, 6) + '...' + person.address.slice(-4))
      person.receiptKey = keep(secret())
      keep(hexsha(person.receiptKey))
      person.claim = {pass: person.pass, address: person.address, receiptKey: person.receiptKey}
      const payment = await ok(T, 'redeem', person.claim)
      expect(payment.state === 'queued' && payment.amount === setup.reward, 'payment not queued for the fixed reward')
      person.paymentId = keep(payment.id)
    }
    expect(people.positive.paymentId !== people.negative.paymentId, 'payments share an id')
  })

  await step('repeated claim of the same ticket is rejected', async () => {
    const p = people.positive
    const exact = await ok(T, 'redeem', p.claim)
    expect(exact.id === p.paymentId, 'exact retry created a new payment')
    await rejected(T, 'redeem', {...p.claim, receiptKey: secret()}, 409, 'USED')
    await rejected(T, 'redeem', {...p.claim, receiptKey: secret(), address: (await ok(T, 'demoWallet')).address}, 409, 'USED')
    await rejected(T, 'inspect', {pass: people.negative.pass}, 409, 'USED')
  })

  await step('treasury pays exactly two fixed payouts', async () => {
    for (const person of Object.values(people)) {
      expect((await ok(T, 'approve', {id: person.paymentId})).state === 'submitted', 'approval did not submit')
      const done = await ok(T, 'reconcile', {id: person.paymentId})
      expect(done.state === 'confirmed' && typeof done.txid === 'string' && done.txid.length > 0, 'payment did not confirm')
      person.txid = keep(done.txid)
      expect(Number.isSafeInteger(done.height), 'missing confirmation height')
      payments.push({id: person.paymentId, policy: study.id, title: setup.title, amount: setup.reward,
        address: person.address.slice(0, 6) + '...' + person.address.slice(-4), state: 'confirmed',
        txid: done.txid, height: done.height, acknowledged: false, memoTest: false, issue: null})
      const receipt = await ok(T, 'receipt', {receiptKey: person.receiptKey})
      expect(receipt.id === person.paymentId && receipt.amount === setup.reward, 'receipt differs')
    }
    const view = await ok(T, 'treasury')
    const ours = view.payments.filter(p => p.policy === study.id)
    expect(ours.length === 2 && ours.every(p => p.amount === setup.reward && p.state === 'confirmed'), 'expected two confirmed payouts')
    expect(balanceBefore - view.balance === 2 * setup.reward, 'sandbox wallet did not move exactly two rewards')
    const listed = (await ok(R, 'studies')).find(s => s.id === study.id)
    expect(listed.stats.claimed === 2 && listed.stats.confirmed === 2, 'research aggregate counts differ')
  })

  await step('conversation and receipt keys cannot substitute for one another', async () => {
    const p = people.negative
    await rejected(T, 'receipt', {receiptKey: p.returnKey}, 404, 'NOT_FOUND')
    await rejected(T, 'inspect', {pass: p.returnKey}, 400, 'BAD_INPUT')
    await rejected(R, 'conversation', {returnKey: p.receiptKey}, 404, 'NOT_FOUND')
  })

  await step('a fresh cohort tests revised wording and keeps its ticket unclaimed', async () => {
    nextSetup = {...setup, capacity: 1, task: 'Memo visible only to you and the recipient. Reference ' + nextTaskMarker,
      round: {previousId: study.id, changeNote: keep('Named the two readers in the preview. ' + marker())}}
    next = await ok(R, 'publish', {setup: nextSetup})
    const check = {id: study.id, findingId: state.findings[0].id, roundId: next.id, outcome: 'verified'}
    await rejected(R, 'checkFinding', check, 422, 'NO_ANSWERS')
    fresh.token = keep(secret())
    fresh.tokenHash = keep(await invitationHash(fresh.token))
    await ok(R, 'invite', {id: next.id, hashes: [fresh.tokenHash]})
    await submit(fresh, next)
    const {threads} = await ok(R, 'results', {id: next.id})
    expect(threads.length === 1 && !state.threadIds.includes(threads[0].id) &&
      equal(threads[0].answers, fresh.answers), 'new round mixed participant responses')
    state.threadIds.push(keep(threads[0].id))
    await ok(R, 'close', {id: next.id})
    await ok(T, 'inspect', {pass: fresh.pass})
  })

  await step('researcher checks the finding against the later responses', async () => {
    const finding = state.findings[0]
    const review = {revision: finding.revision, reason: keep('Private decision ' + marker()),
      previous: {responses: 2, memo: null}, current: {responses: 1, memo: null}}
    const checked = await ok(R, 'checkFinding', {id: study.id, findingId: finding.id, roundId: next.id, outcome: 'verified', review})
    const at = checked.check?.at
    expect(validTime(at) && at >= finding.updated && validTime(checked.updated) && checked.updated >= at,
      'invalid check timestamps')
    const after = {count: 0, total: 1}
    state.findings[0] = {...finding, updated: checked.updated, status: 'verified', revision: 3,
      check: {roundId: next.id, outcome: 'verified', ...after, at, review: {...review, baseline: {count: 1, total: 2}}}}
    comparison = await ok(R, 'compareRounds', {id: next.id})
    expect(comparison.previous.id === study.id && comparison.current.id === next.id &&
      comparison.changeNote === nextSetup.round.changeNote && comparison.findings.length === 1 &&
      equal(comparison.findings[0].before, finding.measure) && equal(comparison.findings[0].after, after),
      'comparison does not show the tested change and independent denominators')
    return '1 of 2 before, 0 of 1 after'
  })

  // Values that belong to one side only.
  const researchOnly = new Map()
  const treasuryOnly = new Map()
  for (const [label, p] of Object.entries({...people, fresh})) {
    for (const [name, value] of Object.entries({
      'answer marker': p.canary, 'answer text': p.words, 'invitation': p.token, 'invitation hash': p.tokenHash,
      'conversation pass': p.returnKey, 'conversation pass hash': b64sha(p.returnKey),
      'conversation pass hex hash': hexsha(p.returnKey), 'blinded request': p.request, 'blind signature': p.reply,
    })) researchOnly.set(label + ' ' + name, value)
    for (const [name, value] of Object.entries({
      'ticket message': p.pass.ticket.message, 'ticket signature': p.pass.ticket.signature,
      'ticket serial': p.serial, 'ticket serial hash': hexsha(p.serial),
    })) treasuryOnly.set(label + ' ' + name, value)
    if (!p.receiptKey) continue
    for (const [name, value] of Object.entries({
      'transaction id': p.txid, 'receipt key': p.receiptKey,
      'receipt key hash': hexsha(p.receiptKey), 'wallet destination': p.address,
      'masked destination': p.address.slice(0, 6) + '...' + p.address.slice(-4), 'payment id': p.paymentId,
    })) treasuryOnly.set(label + ' ' + name, value)
  }
  researchOnly.set('follow-up question', people.negative.question)
  researchOnly.set('follow-up answer', people.negative.answer)
  researchOnly.set('team update', people.negative.update.text)
  researchOnly.set('optional question', people.negative.update.question)
  researchOnly.set('participant message', people.positive.unprompted)
  researchOnly.set('study task text', taskMarker)
  for (const [i, threadId] of state.threadIds.entries()) researchOnly.set('thread id ' + (i + 1), threadId)
  researchOnly.set('decision reason', state.findings[0].check.review.reason)
  researchOnly.set('finding statement', state.findings[0].statement)
  researchOnly.set('finding change', state.findings[0].changeNote)
  researchOnly.set('next task marker', nextTaskMarker)
  researchOnly.set('next change', nextSetup.round.changeNote)

  function expectedExports({id, created}, terms, round, answers, findings, paid) {
    expect(validTime(created), 'invalid study creation timestamp')
    const {title, reward, capacity, memoTest, claimOpens, claimExpires} = terms
    const n = paid.length
    const stats = {claimed: n, submitted: n, confirmed: n, acknowledged: 0}
    return {
      research: {answers, findings, threadIds: state.threadIds, forbidden: treasuryOnly,
        study: {...terms, id, created, round, example: false, status: 'closed', stats,
          responses: answers.length, invited: answers.length}},
      treasury: {forbidden: researchOnly, payments: paid,
        fund: {id, title, reward, capacity, memoTest, claimOpens, claimExpires, example: false, closed: true, ...stats}},
    }
  }
  const {research: researchExpect, treasury: treasuryExpect} = expectedExports(study, setup,
    {projectId: study.id, ordinal: 1, previousId: null, changeNote: null, nextId: next.id},
    Object.values(people).map(p => p.answers), state.findings, payments.sort((a, b) => a.id < b.id ? -1 : 1))
  const later = expectedExports(next, nextSetup,
    {projectId: study.id, ordinal: 2, ...nextSetup.round, nextId: null}, [fresh.answers], [], [])
  let report, finance, laterReport, laterFinance

  await step('Research export has the feedback and nothing from Treasury', async () => {
    report = await ok(R, 'report', {id: study.id})
    const results = await ok(R, 'results', {id: study.id})
    laterReport = await ok(R, 'report', {id: next.id})
    const laterResults = await ok(R, 'results', {id: next.id})
    const studies = await ok(R, 'studies')
    const reasons = [
      ...auditResearch(report, researchExpect),
      ...auditResearch(laterReport, later.research),
      ...scanValues([laterResults, comparison], treasuryOnly).map(r => 'rounds ' + r),
      ...scanValues(results, treasuryOnly).map(r => 'results ' + r),
      ...scanValues(studies, treasuryOnly).map(r => 'studies ' + r),
    ]
    expect(reasons.length === 0, [...new Set(reasons)].join('; '))
  })

  await step('Treasury export has the payouts and nothing from Research', async () => {
    finance = await ok(T, 'finance', {id: study.id})
    laterFinance = await ok(T, 'finance', {id: next.id})
    const operator = await ok(T, 'treasury')
    const receipts = await Promise.all(Object.values(people).map(p => ok(T, 'receipt', {receiptKey: p.receiptKey})))
    const reasons = [
      ...auditTreasury(finance, treasuryExpect),
      ...auditTreasury(laterFinance, later.treasury),
      ...scanValues(operator, researchOnly).map(r => 'operator view ' + r),
      ...scanValues(receipts, researchOnly).map(r => 'receipts ' + r),
    ]
    expect(reasons.length === 0, [...new Set(reasons)].join('; '))
    const full = Object.values(people).map(p => p.address)
    expect(!full.some(a => JSON.stringify(finance).includes(a)), 'finance export shows a full destination')
  })

  await step('auditor rejects tainted in-memory copies', async () => {
    // The real exports above stay untouched; only deep copies are tainted.
    // Require the relevant detector, even when a deep equality check would also fail.
    const taints = []
    function testCopy(audit, original, expected, change, reason) {
      const copy = clone(original)
      change(copy)
      taints.push({reason, caught: audit(copy, expected).includes(reason)})
    }
    const research = (change, reason) => testCopy(auditResearch, report, researchExpect, change, reason)
    const treasury = (change, reason) => testCopy(auditTreasury, finance, treasuryExpect, change, reason)
    treasury(c => { c.payments[0].issue = 'note ' + people.negative.canary }, 'contains negative answer marker')
    treasury(c => { c.payments[1].returnKey = marker() }, 'research field in finance')
    treasury(c => { c.payments[0].issue = state.findings[0].statement }, 'contains finding statement')
    treasury(c => { c.payments[1].issue = people.negative.update.question }, 'contains optional question')
    research(c => { c.answers[0].notes += ' ' + people.positive.address }, 'contains positive wallet destination')
    research(c => { c.answers[1].amount = String(setup.reward) }, 'payment field in research')
    research(c => { c.debug = true }, 'unexpected top-level fields')
    for (const field of ['metric', 'measure', 'check']) {
      research(c => { c.findings[0][field].extra = true }, 'unexpected finding fields or values')
    }
    research(c => { c.findings[0].quotes = [{text: people.negative.words, threadId: state.threadIds[0]}] },
      'report exposes source thread id')
    research(c => { c.findings[0].statement += ' ' + people.positive.address }, 'contains positive wallet destination')
    testCopy(auditResearch, laterReport, later.research, c => { c.study.round.extra = true },
      'unexpected study fields or values')
    testCopy(auditTreasury, laterFinance, later.treasury, c => { c.fund.changeNote = nextSetup.round.changeNote },
      'contains next change')
    research(c => { c.findings[0].check.review.current.threadId = state.threadIds[0] }, 'unexpected finding fields or values')
    research(c => { c.findings[0].check.review.baseline.address = 'misfiled' }, 'unexpected finding fields or values')
    const missed = taints.filter(t => !t.caught).map(t => t.reason)
    expect(missed.length === 0, 'auditor missed: ' + missed.join(', '))
    expect(auditTreasury(finance, treasuryExpect).length === 0 && auditResearch(report, researchExpect).length === 0 &&
      auditTreasury(laterFinance, later.treasury).length === 0 && auditResearch(laterReport, later.research).length === 0,
      'clean exports no longer pass after tainting copies')
    return taints.length + ' of ' + taints.length + ' caught'
  })

  await step('stored files keep the roles apart', async () => {
    const file = name => readFileSync(join(state.dir, 'sandbox', name + '.sqlite'))
    const leaks = []
    for (const [name, value] of treasuryOnly) if (file('research').includes(value)) leaks.push('research store ' + name)
    for (const store of ['treasury', 'wallet']) {
      for (const [name, value] of researchOnly) if (file(store).includes(value)) leaks.push(store + ' store ' + name)
    }
    expect(leaks.length === 0, leaks.join('; '))
  })
}

const state = {}
const started = performance.now()
let interrupted = false
const cleanup = async () => {
  await stop(state.child)
  const removed = state.dir ? await removeDir(state.dir) : true
  return removed
}
process.once('SIGINT', async () => { interrupted = true; await cleanup(); process.exit(130) })

console.log('Unpaired verification experiment (sandbox, synthetic data)')
try {
  await experiment(state)
} catch (error) {
  if (!error?.stop) { results.push(false); console.log('FAIL  experiment  ' + redact(error?.message ?? error)) }
} finally {
  if (!interrupted) {
    const removed = await cleanup()
    if (!removed) { results.push(false); console.log('FAIL  remove temporary data store') }
    const passed = results.filter(Boolean).length
    const failed = results.length - passed
    const seconds = ((performance.now() - started) / 1000).toFixed(1)
    console.log((failed ? 'FAILED' : 'PASSED') + '  ' + passed + ' passed, ' + failed + ' failed in ' + seconds + ' s')
    process.exitCode = failed ? 1 : 0
  }
}
