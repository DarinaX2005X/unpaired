// End-to-end privacy experiment against a real sandbox server.
// Starts its own server on fresh loopback ports with a temporary data store,
// talks to it only over HTTP like the browser does, and prints step names
// with pass or fail. It never prints invitation links, answers, tokens,
// wallet destinations or which payment belongs to which participant.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { blind, finish } from '../../shared/tickets.mjs'
import { invitationHash } from '../../shared/invitations.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const reserved = new Set([4321, 4322])
const secret = () => randomBytes(32).toString('base64url')
const marker = () => 'zq' + randomBytes(9).toString('hex')
const b64sha = s => createHash('sha256').update(s).digest('base64url')
const hexsha = s => createHash('sha256').update(s).digest('hex')
const clone = value => structuredClone(value)

// Every sensitive value is registered here so that no output line can echo it.
const sensitive = new Set()
const keep = (...values) => { for (const v of values) if (typeof v === 'string' && v.length >= 8) sensitive.add(v); return values[0] }
function redact(text) {
  let out = String(text)
  for (const value of sensitive) out = out.split(value).join('[redacted]')
  return out
}

class Check extends Error {}
function expect(condition, reason) {
  if (!condition) throw new Check(reason)
}

// ---------- server lifecycle ----------

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.unref()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const {port} = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

async function portPair() {
  const ports = new Set()
  while (ports.size < 2) {
    const port = await freePort()
    if (!reserved.has(port) && port >= 1024) ports.add(port)
  }
  return [...ports]
}

function cleanEnv(dir, researchPort, treasuryPort) {
  const env = {}
  for (const [key, value] of Object.entries(process.env)) if (!key.startsWith('UNPAIRED_')) env[key] = value
  return {
    ...env, UNPAIRED_MODE: 'sandbox', UNPAIRED_DATA_DIR: dir,
    UNPAIRED_RESEARCH_PORT: String(researchPort), UNPAIRED_TREASURY_PORT: String(treasuryPort),
  }
}

async function launch(dir) {
  const [researchPort, treasuryPort] = await portPair()
  const child = spawn(process.execPath, [join(root, 'server', 'start.mjs')], {
    cwd: root, env: cleanEnv(dir, researchPort, treasuryPort), windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk })
  child.stderr.setEncoding('utf8').on('data', chunk => { output += chunk })
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Check('server did not become ready within 90 s')), 90000)
    const poll = setInterval(() => {
      if (/Private Treasury\s+http/.test(output)) { clearTimeout(timer); clearInterval(poll); resolve() }
    }, 50)
    child.once('exit', code => {
      clearTimeout(timer); clearInterval(poll)
      reject(new Check('server exited during startup (code ' + code + ')'))
    })
  })
  ready.catch(() => {})
  return {child, ready, researchUrl: 'http://127.0.0.1:' + researchPort, treasuryUrl: 'http://127.0.0.1:' + treasuryPort, ports: [researchPort, treasuryPort]}
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const exited = once(child, 'exit')
  child.kill()
  let timer
  const timeout = new Promise(resolve => { timer = setTimeout(resolve, 5000, 'timeout') })
  const outcome = await Promise.race([exited, timeout])
  clearTimeout(timer)
  if (outcome === 'timeout') { child.kill('SIGKILL'); await exited }
}

async function removeDir(dir) {
  for (let attempt = 0; attempt < 20; attempt++) {
    try { rmSync(dir, {recursive: true, force: true}); return true } catch { await new Promise(r => setTimeout(r, 150)) }
  }
  return false
}

// ---------- browser-like HTTP client ----------

function client(origin) {
  return async (verb, body = {}) => {
    const response = await fetch(origin + '/api/' + verb, {
      method: 'POST', redirect: 'error',
      headers: {origin, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', connection: 'close'},
      body: JSON.stringify(body),
    })
    const data = await response.json()
    return {status: response.status, code: data?.code, data}
  }
}

async function ok(call, verb, body) {
  const result = await call(verb, body)
  expect(result.status === 200, verb + ' returned ' + result.status + ' ' + (result.code ?? ''))
  return result.data
}

async function rejected(call, verb, body, status, code) {
  const result = await call(verb, body)
  expect(result.status === status && result.code === code,
    verb + ' expected ' + status + ' ' + code + ', got ' + result.status + ' ' + (result.code ?? ''))
}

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
  const text = JSON.stringify(data)
  return [...forbidden].filter(([, value]) => text.includes(value)).map(([name]) => 'contains ' + name)
}

const sameKeys = (object, keys) => object && typeof object === 'object' &&
  Object.keys(object).sort().join('|') === [...keys].sort().join('|')

function auditResearch(report, expected) {
  const reasons = []
  if (report?.study?.id !== expected.id) reasons.push('missing study id')
  if (report?.study?.title !== expected.title) reasons.push('missing study title')
  if (!Array.isArray(report?.answers) || report.answers.length !== expected.answers.length) reasons.push('wrong answer count')
  else {
    const want = expected.answers.map(a => JSON.stringify(Object.entries(a).sort()))
    const got = report.answers.map(a => JSON.stringify(Object.entries(a).sort())).sort()
    if (want.sort().join('\n') !== got.join('\n')) reasons.push('answers differ from what participants submitted')
    for (const answers of report.answers) {
      if (!Object.keys(answers).every(key => expected.questionIds.has(key))) reasons.push('answer has a non-question field')
      if (!Object.values(answers).every(v => typeof v === 'string')) reasons.push('answer has a non-string value')
    }
  }
  if (!sameKeys(report, ['study', 'answers'])) reasons.push('unexpected top-level fields')
  const stats = report?.study?.stats
  if (!sameKeys(stats, ['claimed', 'submitted', 'confirmed', 'acknowledged']) ||
      !Object.values(stats).every(Number.isSafeInteger)) reasons.push('stats are not aggregate counts')
  // Only the aggregate counters and the fixed study terms may mention payment concepts.
  walkKeys(report, (key, path) => {
    if (path === '$.study.stats') return
    if (researchKeyLeak.test(key)) reasons.push('field name ' + key + ' at ' + path.replace(/\[\d+\]/g, '[]'))
  })
  return [...reasons, ...scanValues(report, expected.forbidden)]
}

const paymentKeys = ['id', 'policy', 'title', 'amount', 'address', 'state', 'txid', 'height', 'acknowledged', 'memoTest', 'issue']
const fundKeys = ['id', 'title', 'reward', 'capacity', 'memoTest', 'example', 'claimOpens', 'claimExpires',
  'claimed', 'submitted', 'confirmed', 'acknowledged', 'closed']

function auditTreasury(finance, expected) {
  const reasons = []
  if (!sameKeys(finance, ['fund', 'payments'])) reasons.push('unexpected top-level fields')
  const fund = finance?.fund
  if (!sameKeys(fund, fundKeys)) reasons.push('unexpected fund fields')
  if (fund?.id !== expected.id || fund?.reward !== expected.reward) reasons.push('fund terms differ')
  if (fund?.claimed !== 2 || fund?.confirmed !== 2) reasons.push('fund does not count two confirmed payouts')
  const payments = finance?.payments
  if (!Array.isArray(payments) || payments.length !== 2) reasons.push('expected exactly two payments')
  else for (const p of payments) {
    if (!sameKeys(p, paymentKeys)) reasons.push('unexpected payment fields')
    if (p.policy !== expected.id || p.amount !== expected.reward) reasons.push('payment terms differ')
    if (p.state !== 'confirmed' || typeof p.txid !== 'string' || !Number.isSafeInteger(p.height)) reasons.push('payment not confirmed')
    if (typeof p.address !== 'string' || !/^.{6}\.\.\..{4}$/.test(p.address)) reasons.push('destination not masked')
  }
  walkKeys(finance, (key, path) => {
    if (treasuryKeyLeak.test(key)) reasons.push('field name ' + key + ' at ' + path.replace(/\[\d+\]/g, '[]'))
  })
  return [...reasons, ...scanValues(finance, expected.forbidden)]
}

// ---------- the experiment ----------

const results = []
async function step(name, fn) {
  const started = performance.now()
  try {
    const note = await fn()
    const ms = Math.round(performance.now() - started)
    results.push(true)
    console.log('PASS  ' + name + (note ? '  (' + note + ')' : '') + '  ' + ms + ' ms')
  } catch (error) {
    results.push(false)
    const reason = error instanceof Check ? error.message : 'unexpected error: ' + (error?.message ?? error)
    console.log('FAIL  ' + name + '  ' + redact(reason))
    throw Object.assign(new Error('stop'), {stop: true})
  }
}

async function experiment(state) {
  const questions = [
    {id: 'clarity', type: 'rating', prompt: 'How clear was the payment preview?', required: true},
    {id: 'audience', type: 'choice', prompt: 'Who can read the memo?', required: true,
      options: ['Only sender and recipient', 'Anyone with the transaction ID', 'Not sure']},
    {id: 'notes', type: 'text', prompt: 'What helped you decide?', required: false},
  ]
  const now = Date.now()
  const day = 86400000
  const taskMarker = marker()
  const setup = {
    title: 'Verification study ' + randomBytes(3).toString('hex'),
    intro: 'Synthetic study created by the verification experiment.',
    task: 'Read the preview and answer three questions. Reference ' + taskMarker + '.',
    capacity: 2, reward: 250000, memoTest: false,
    closes: now + day, claimOpens: 0, claimExpires: now + 2 * day, questions,
  }
  keep(taskMarker)
  const people = {
    negative: {canary: marker(), rating: '1', choice: questions[1].options[1],
      words: 'Confusing and stressful. I could not tell who sees the memo and I would not use this wallet.'},
    positive: {canary: marker(), rating: '5', choice: questions[1].options[0],
      words: 'Clear and calm. The note under the memo answered my question right away.'},
  }
  let R, T, study, key, balanceBefore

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

  for (const [label, person] of Object.entries(people)) {
    await step('participant submits ' + label + ' feedback and unblinds a reward ticket', async () => {
      const session = await ok(R, 'enter', {token: person.token})
      expect(session.id === study.id && session.reward === setup.reward, 'session terms differ')
      key = await crypto.subtle.importKey('jwk', session.publicKey, {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
      const {request, state: blindState} = await blind(key, session.id)
      person.request = keep(request)
      person.returnKey = keep(secret())
      person.answers = {clarity: person.rating, audience: person.choice, notes: person.words + ' Ref ' + person.canary + '.'}
      keep(person.canary, person.answers.notes, person.words)
      person.submission = {token: person.token, answers: person.answers, request, returnKey: person.returnKey}
      const {reply} = await ok(R, 'submit', person.submission)
      person.reply = keep(reply)
      const ticket = await finish(key, blindState, reply)
      person.pass = {policy: session.id, ticket}
      person.serial = keep(Buffer.from(ticket.message, 'base64url').subarray(-32).toString('base64url'))
      keep(ticket.message, ticket.signature, hexsha(person.serial), b64sha(person.returnKey), hexsha(person.returnKey))
      expect(ticket.signature !== reply, 'unblinded signature equals the issued blind signature')
      expect(!ticket.message.includes(request) && !request.includes(ticket.signature), 'ticket reveals the blinded request')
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
      expect(done.state === 'confirmed' && done.txid, 'payment did not confirm')
      keep(done.txid)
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

  // Values that belong to one side only.
  const researchOnly = new Map()
  const treasuryOnly = new Map()
  for (const [label, p] of Object.entries(people)) {
    for (const [name, value] of Object.entries({
      'answer marker': p.canary, 'answer text': p.words, 'invitation': p.token, 'invitation hash': p.tokenHash,
      'conversation pass': p.returnKey, 'conversation pass hash': b64sha(p.returnKey),
      'conversation pass hex hash': hexsha(p.returnKey), 'blinded request': p.request, 'blind signature': p.reply,
    })) researchOnly.set(label + ' ' + name, value)
    for (const [name, value] of Object.entries({
      'ticket message': p.pass.ticket.message, 'ticket signature': p.pass.ticket.signature,
      'ticket serial': p.serial, 'ticket serial hash': hexsha(p.serial), 'receipt key': p.receiptKey,
      'receipt key hash': hexsha(p.receiptKey), 'wallet destination': p.address,
      'masked destination': p.address.slice(0, 6) + '...' + p.address.slice(-4), 'payment id': p.paymentId,
    })) treasuryOnly.set(label + ' ' + name, value)
  }
  researchOnly.set('follow-up question', people.negative.question)
  researchOnly.set('follow-up answer', people.negative.answer)
  researchOnly.set('participant message', people.positive.unprompted)
  researchOnly.set('study task text', taskMarker)
  for (const [i, threadId] of state.threadIds.entries()) researchOnly.set('thread id ' + (i + 1), threadId)
  const researchExpect = {
    id: study.id, title: setup.title, questionIds: new Set(questions.map(q => q.id)),
    answers: Object.values(people).map(p => p.answers), forbidden: treasuryOnly,
  }
  let report, finance

  await step('Research export has the feedback and nothing from Treasury', async () => {
    report = await ok(R, 'report', {id: study.id})
    const results = await ok(R, 'results', {id: study.id})
    const studies = await ok(R, 'studies')
    const reasons = [
      ...auditResearch(report, researchExpect),
      ...scanValues(results, treasuryOnly).map(r => 'results ' + r),
      ...scanValues(studies, treasuryOnly).map(r => 'studies ' + r),
    ]
    expect(reasons.length === 0, [...new Set(reasons)].join('; '))
    const txids = (await ok(T, 'finance', {id: study.id})).payments.map(p => p.txid)
    expect(!txids.some(t => JSON.stringify([report, results]).includes(t)), 'research data contains a transaction id')
  })

  const treasuryExpect = {id: study.id, reward: setup.reward, forbidden: researchOnly}
  await step('Treasury export has the payouts and nothing from Research', async () => {
    finance = await ok(T, 'finance', {id: study.id})
    const operator = await ok(T, 'treasury')
    const receipts = await Promise.all(Object.values(people).map(p => ok(T, 'receipt', {receiptKey: p.receiptKey})))
    const reasons = [
      ...auditTreasury(finance, treasuryExpect),
      ...scanValues(operator, researchOnly).map(r => 'operator view ' + r),
      ...scanValues(receipts, researchOnly).map(r => 'receipts ' + r),
    ]
    expect(reasons.length === 0, [...new Set(reasons)].join('; '))
    const full = Object.values(people).map(p => p.address)
    expect(!full.some(a => JSON.stringify(finance).includes(a)), 'finance export shows a full destination')
  })

  await step('auditor rejects tainted in-memory copies', async () => {
    // The real exports above stay untouched; only deep copies are tainted.
    const taints = [
      ['treasury copy with an answer marker', () => {
        const copy = clone(finance); copy.payments[0].issue = 'note ' + people.negative.canary
        return auditTreasury(copy, treasuryExpect)
      }],
      ['treasury copy with a conversation pass field', () => {
        const copy = clone(finance); copy.payments[1].returnKey = marker()
        return auditTreasury(copy, treasuryExpect)
      }],
      ['research copy with a destination inside feedback', () => {
        const copy = clone(report); copy.answers[0].notes += ' ' + people.positive.address
        return auditResearch(copy, researchExpect)
      }],
      ['research copy with a per-response amount', () => {
        const copy = clone(report); copy.answers[1].amount = String(setup.reward)
        return auditResearch(copy, researchExpect)
      }],
    ]
    const missed = taints.filter(([, run]) => run().length === 0).map(([name]) => name)
    expect(missed.length === 0, 'auditor missed: ' + missed.join(', '))
    expect(auditTreasury(finance, treasuryExpect).length === 0 && auditResearch(report, researchExpect).length === 0,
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
