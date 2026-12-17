// Local reliability run against a real sandbox server.
// A synthetic cohort earns genuine RFC 9474 reward tickets, then claims them in
// concurrent bursts, including many simultaneous claims of one ticket. The server
// is killed mid-burst and mid-approval, restarted on the same data store and
// reconciled through the normal API. Invariants decide pass or fail; timings are
// printed for information only. Output never shows invitation codes, answers,
// tokens, receipt keys, destinations, payment ids or which payment is whose.
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { blind, finish } from '../../shared/tickets.mjs'
import { invitationHash } from '../../shared/invitations.mjs'
import {
  Refusal, client, expect, hexsha, keep, kill, launch, ok, redact, removeDir, runner, secret, stop,
} from './lib.mjs'

export const bounds = {cohort: {min: 6, max: 100, default: 24}, burst: {min: 2, max: 50, default: 20}}
const usage = 'Usage: node tools/verify/reliability.mjs [--cohort N] [--burst N]\n' +
  '  --cohort  participants who each earn one ticket (' + bounds.cohort.min + ' to ' + bounds.cohort.max + ', default ' + bounds.cohort.default + ')\n' +
  '  --burst   simultaneous claims of one contested ticket (' + bounds.burst.min + ' to ' + bounds.burst.max + ', default ' + bounds.burst.default + ')'

// ---------- options and refusals ----------

export function parseOptions(argv, env = process.env) {
  if (env.UNPAIRED_MODE !== undefined && env.UNPAIRED_MODE !== 'sandbox')
    throw new Refusal('Refusing to run with UNPAIRED_MODE=' + env.UNPAIRED_MODE + '. This run uses the sandbox wallet only; unset it and try again.')
  const options = {cohort: bounds.cohort.default, burst: bounds.burst.default, help: false}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') { options.help = true; continue }
    const [flag, inline] = arg.split(/=(.*)/s)
    if (/^--(host|url|research-url|treasury-url|port|ports|origin|mode|testnet|wallet)$/.test(flag))
      throw new Refusal('Refusing ' + flag + ': this run starts its own sandbox server on loopback and never targets another host, port, mode or wallet.')
    const name = flag.slice(2)
    if (!Object.hasOwn(bounds, name) || !flag.startsWith('--')) throw new Error('Unknown option ' + flag + '.\n' + usage)
    const value = inline ?? argv[++i]
    const number = Number(value)
    const {min, max} = bounds[name]
    if (!/^\d+$/.test(value ?? '') || number < min || number > max)
      throw new Error('--' + name + ' must be a whole number from ' + min + ' to ' + max + ' to stay within one machine.\n' + usage)
    options[name] = number
  }
  return options
}

// ---------- invariants (pure; values never appear in reasons) ----------

// attempts: [{ticket, variant, status, code, paymentId}], status null when the response was lost.
export function claimInvariants(attempts, allowed = ['USED', 'RECEIPT_USED']) {
  const reasons = []
  const tickets = new Map()
  let unexpected = 0
  for (const a of attempts) {
    if (a.status === 200) {
      const t = tickets.get(a.ticket) ?? {ids: new Set(), variants: new Set()}
      t.ids.add(a.paymentId)
      t.variants.add(a.variant)
      tickets.set(a.ticket, t)
    } else if (a.status !== null && !(a.status === 409 && allowed.includes(a.code))) unexpected++
  }
  if (unexpected) reasons.push(unexpected + ' claim replies were neither a payment nor an allowed refusal')
  const paid = [...tickets.values()]
  const twice = paid.filter(t => t.ids.size > 1).length
  if (twice) reasons.push(twice + ' tickets received more than one payment')
  const split = paid.filter(t => t.variants.size > 1).length
  if (split) reasons.push(split + ' tickets accepted more than one distinct claim')
  const owners = new Map()
  for (const [ticket, t] of tickets) for (const id of t.ids) owners.set(id, (owners.get(id) ?? new Set()).add(ticket))
  const shared = [...owners.values()].filter(s => s.size > 1).length
  if (shared) reasons.push(shared + ' payments are shared between tickets')
  return reasons
}

// payments: the operator view of this study; claimed: Map ticket -> payment id accepted by the API.
export function ledgerInvariants({payments, claimed, fund, reward, capacity, balanceDrop}) {
  const reasons = []
  const ids = payments.map(p => p.id)
  if (new Set(ids).size !== ids.length) reasons.push('the ledger lists a payment twice')
  const accepted = [...claimed.values()]
  if (new Set(accepted).size !== accepted.length) reasons.push('two tickets were given the same payment')
  const known = new Set(accepted)
  const orphans = ids.filter(id => !known.has(id)).length
  if (orphans) reasons.push(orphans + ' payments exist that no accepted claim produced (escaped duplicates)')
  const listed = new Set(ids)
  const missing = accepted.filter(id => !listed.has(id)).length
  if (missing) reasons.push(missing + ' accepted claims have no payment in the ledger')
  if (payments.length > capacity) reasons.push('more payments than the study capacity')
  if (payments.some(p => p.amount !== reward)) reasons.push('a payment differs from the fixed reward')
  if (payments.some(p => p.state === 'processing')) reasons.push('a payment is stuck in processing')
  const confirmed = payments.filter(p => p.state === 'confirmed').length
  // A submitted payment has already left the sandbox wallet but is not yet confirmed.
  const sent = payments.filter(p => ['submitted', 'confirmed'].includes(p.state)).length * reward
  const budget = {
    committed: capacity * reward, paid: confirmed * reward,
    reserved: (payments.length - confirmed) * reward, remaining: (capacity - payments.length) * reward,
  }
  if (budget.remaining < 0 || budget.paid + budget.reserved + budget.remaining !== budget.committed)
    reasons.push('budget is not conserved')
  if (fund) {
    if (fund.reward !== reward || fund.capacity !== capacity) reasons.push('fund terms differ from the study')
    if (fund.claimed !== payments.length || fund.confirmed !== confirmed) reasons.push('fund counters differ from the ledger')
  }
  if (balanceDrop !== undefined && balanceDrop !== sent)
    reasons.push('sandbox balance moved ' + balanceDrop + ' instead of ' + sent)
  return {reasons, budget}
}

// rows read from the stopped stores. serials: our ticket serial hashes; receipts: accepted receipt key hashes.
export function storeInvariants({payments, simulated, policy, serials, receipts, reward}) {
  const reasons = []
  const ours = payments.filter(p => p.policy === policy)
  const counts = new Map()
  for (const p of ours) counts.set(p.serial_hash, (counts.get(p.serial_hash) ?? 0) + 1)
  if ([...counts.values()].some(n => n > 1)) reasons.push('a ticket serial is paid more than once')
  if (counts.size !== serials.size || [...serials].some(s => counts.get(s) !== 1))
    reasons.push('stored ticket serials differ from the tickets the cohort earned')
  const receiptHashes = ours.map(p => p.receipt_hash)
  if (new Set(receiptHashes).size !== receiptHashes.length) reasons.push('a receipt key is attached to two payments')
  if (receiptHashes.length !== receipts.size || receiptHashes.some(h => !receipts.has(h)))
    reasons.push('stored receipts differ from the accepted claims')
  if (payments.some(p => p.state === 'processing')) reasons.push('a stored payment is stuck in processing')
  const all = new Set(payments.map(p => p.id))
  const orphans = simulated.filter(s => !all.has(s.id)).length
  if (orphans) reasons.push(orphans + ' wallet transfers have no ledger payment')
  const sent = new Map(simulated.map(s => [s.id, s]))
  let paid = 0
  for (const p of ours) {
    const row = sent.get(p.id)
    if (p.state === 'confirmed') {
      if (!row || row.amount !== reward || row.address !== p.address || row.txid !== p.txid || row.height !== p.height)
        reasons.push('a confirmed payment does not match exactly one wallet transfer')
      else paid += row.amount
    } else if (row) reasons.push('an unconfirmed payment already has a wallet transfer')
  }
  return {reasons, paid}
}

// ---------- the run ----------

const day = 86400000
const reward = 250000

async function pool(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({length: Math.min(limit, items.length)}, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i) }
  }))
  return out
}

async function attempt(T, ticket, variant, claim) {
  try {
    const result = await T('redeem', claim)
    return {ticket, variant, claim, status: result.status, code: result.code,
      paymentId: result.status === 200 ? keep(result.data.id) : undefined}
  } catch {
    return {ticket, variant, claim, status: null}
  }
}

const summarize = attempts => {
  const by = {}
  for (const a of attempts) {
    const key = a.status === null ? 'lost' : a.status === 200 ? 'accepted' : String(a.code)
    by[key] = (by[key] ?? 0) + 1
  }
  return by
}

async function run(options, state) {
  const {step} = state
  const {cohort, burst} = options
  const timings = state.timings
  let R, T, study, balance0
  const people = []
  const claimed = new Map()     // ticket index -> payment id accepted by the API
  const receipts = new Set()    // receipt key hashes of accepted claims
  const contested = []          // per contested ticket: {variants, attempts}
  const dataDir = () => join(state.dir, 'sandbox')

  async function start(ports) {
    const started = performance.now()
    let server = await launch(state.dir, ports)
    state.child = server.child
    try {
      await server.ready
    } catch (error) {
      await stop(server.child)
      if (!ports) throw error
      // The previous ports are still held by the operating system; use fresh ones.
      server = await launch(state.dir)
      state.child = server.child
      await server.ready
    }
    R = client(server.researchUrl)
    T = client(server.treasuryUrl)
    const r = await ok(R, 'env'), t = await ok(T, 'env')
    if (r.mode !== 'sandbox' || t.mode !== 'sandbox' || r.role !== 'research' || t.role !== 'treasury') {
      throw new Refusal('Refusing to continue: the server did not report two sandbox roles.')
    }
    state.ports = server.ports
    const sameData = ports ? (ports.every((p, i) => p === server.ports[i]) ? 'same ports' : 'fresh ports') : null
    return {ms: Math.round(performance.now() - started), sameData}
  }
  const address = async () => {
    const value = keep((await ok(T, 'demoWallet')).address)
    expect(/^sandbox-/.test(value), 'refusing a destination that is not a sandbox wallet')
    keep(value.slice(0, 6) + '...' + value.slice(-4))
    return value
  }
  const freshClaim = async person => ({pass: person.pass, address: await address(), receiptKey: keep(secret())})
  async function view() {
    const data = await ok(T, 'treasury')
    expect(Number.isSafeInteger(data.balance), 'sandbox balance unavailable')
    return {balance: data.balance, payments: data.payments.filter(p => p.policy === study.id)}
  }
  async function ledger(balanceDrop) {
    const {balance, payments} = await view()
    const {fund} = await ok(T, 'finance', {id: study.id})
    const result = ledgerInvariants({payments, claimed, fund, reward, capacity: cohort,
      balanceDrop: balanceDrop === undefined ? balance0 - balance : balanceDrop})
    expect(result.reasons.length === 0, result.reasons.join('; '))
    return {...result, payments, balance}
  }
  function accept(attempts) {
    for (const a of attempts) if (a.status === 200) {
      claimed.set(a.ticket, a.paymentId)
      receipts.add(hexsha(a.claim.receiptKey))
    }
  }
  async function contest(person, ticket) {
    // Mixed claims of one ticket: exact retries, a shared receipt key with a new destination,
    // a shared destination with a new receipt key, and wholly separate claims.
    const count = Math.max(2, Math.ceil(burst / 3))
    const first = await freshClaim(person)
    const variants = [first, {...first, address: await address()}, {...first, receiptKey: keep(secret())}]
    while (variants.length < count) variants.push(await freshClaim(person))
    variants.length = count
    return {ticket, variants, requests: Array.from({length: burst}, (_, i) => i % count)}
  }
  async function contestReceipts(c) {
    const winners = new Set(c.attempts.filter(a => a.status === 200).map(a => a.variant))
    expect(winners.size === 1, 'the contested ticket accepted ' + winners.size + ' distinct claims')
    const [win] = winners
    const winner = c.variants[win]
    const paymentId = claimed.get(c.ticket)
    const receipt = await ok(T, 'receipt', {receiptKey: winner.receiptKey})
    expect(receipt.id === paymentId && receipt.address === winner.address, 'the winning receipt does not open the contested payment')
    for (const [i, v] of c.variants.entries()) {
      if (i === win || v.receiptKey === winner.receiptKey) continue
      const other = await T('receipt', {receiptKey: v.receiptKey})
      expect(other.status === 404, 'a refused claim left a usable receipt')
    }
    return c.attempts.filter(a => a.status === 200).length
  }

  await step('start sandbox server on fresh loopback ports', async () => {
    state.dir = mkdtempSync(join(tmpdir(), 'unpaired-reliability-'))
    for (let attempt = 1; ; attempt++) {
      try {
        const {ms} = await start()
        timings.push(['first start, including signed sandbox examples', ms])
        return 'sandbox mode on 127.0.0.1, ports avoid 4321 and 4322'
      } catch (error) {
        if (error instanceof Refusal || attempt >= 2) throw error
        await stop(state.child)
      }
    }
  })

  await step('researcher publishes a study for ' + cohort + ' participants', async () => {
    const now = Date.now()
    study = await ok(R, 'publish', {setup: {
      title: 'Reliability cohort ' + randomBytes(3).toString('hex'),
      intro: 'Synthetic study created by the reliability run.', task: 'Rate the preview.',
      capacity: cohort, reward, memoTest: false, closes: now + day, claimOpens: 0, claimExpires: now + 2 * day,
      questions: [{id: 'clarity', type: 'rating', prompt: 'How clear was the preview?', required: true}],
    }})
    keep(study.id)
    for (let i = 0; i < cohort; i++) people.push({token: keep(secret())})
    const hashes = await Promise.all(people.map(p => invitationHash(p.token)))
    hashes.forEach(h => keep(h))
    expect((await ok(R, 'invite', {id: study.id, hashes})).invited === cohort, 'invitations were not issued')
  })

  await step('cohort submits and unblinds ' + cohort + ' real tickets', async () => {
    const started = performance.now()
    await pool(people, 6, async person => {
      const session = await ok(R, 'enter', {token: person.token})
      const key = await crypto.subtle.importKey('jwk', session.publicKey, {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
      const {request, state: blindState} = await blind(key, session.id)
      person.returnKey = keep(secret())
      keep(request)
      const {reply} = await ok(R, 'submit', {token: person.token, request, returnKey: person.returnKey,
        answers: {clarity: String(1 + randomBytes(1)[0] % 5)}})
      keep(reply)
      const ticket = await finish(key, blindState, reply)
      keep(ticket.message, ticket.signature)
      person.pass = {policy: session.id, ticket}
      const serial = keep(Buffer.from(ticket.message, 'base64url').subarray(-32).toString('base64url'))
      person.serialHash = keep(hexsha(serial))
    })
    expect(new Set(people.map(p => p.serialHash)).size === cohort, 'ticket serials repeat')
    const ms = performance.now() - started
    timings.push(['ticket issuance, mean per participant at 6 in parallel', Math.round(ms / cohort)])
    balance0 = (await view()).balance
    return 'blind signatures issued by the server, unblinded locally'
  })

  const split = 3 + Math.floor((cohort - 4) / 2)
  await step('burst: ' + burst + ' simultaneous claims of one ticket alongside the other claims', async () => {
    const c = await contest(people[0], 0)
    contested.push(c)
    // Two different tickets race with one shared receipt key; only one may keep it.
    const shared = keep(secret())
    const pair = [1, 2].map(async i => ({ticket: i, variant: 0, claim: {pass: people[i].pass, address: await address(), receiptKey: shared}}))
    const others = []
    for (let i = 3; i < split; i++) others.push({ticket: i, variant: 0, claim: await freshClaim(people[i])})
    const jobs = [...c.requests.map(v => ({ticket: 0, variant: v, claim: c.variants[v]})), ...await Promise.all(pair), ...others]
    const started = performance.now()
    const attempts = await Promise.all(jobs.map(j => attempt(T, j.ticket, j.variant, j.claim)))
    timings.push(['first claim burst, ' + jobs.length + ' concurrent requests', Math.round(performance.now() - started)])
    c.attempts = attempts.filter(a => a.ticket === 0)
    const reasons = claimInvariants(attempts)
    expect(reasons.length === 0, reasons.join('; '))
    expect(!attempts.some(a => a.status === null), 'a claim got no response from a running server')
    expect(c.attempts.every(a => a.status === 200 || a.code === 'USED'), 'a contested claim was refused for the wrong reason')
    const pairs = attempts.filter(a => a.ticket === 1 || a.ticket === 2)
    expect(pairs.filter(a => a.status === 200).length === 1 && pairs.filter(a => a.code === 'RECEIPT_USED').length === 1,
      'the shared receipt key was not admitted exactly once')
    expect(attempts.filter(a => a.ticket >= 3).every(a => a.status === 200), 'an uncontested claim was refused')
    accept(attempts)
    // The ticket that lost the receipt race is still unspent and claims with a fresh key.
    const loser = pairs.find(a => a.status !== 200)
    const retry = await attempt(T, loser.ticket, 1, await freshClaim(people[loser.ticket]))
    expect(retry.status === 200, 'the ticket that lost the receipt race could not claim with a fresh key')
    accept([retry])
    const replays = await contestReceipts(c)
    return 'contested ticket: 1 of ' + c.variants.length + ' claim variants accepted with ' + replays + ' identical replies, ' +
      (burst - replays) + ' refused as used; shared receipt key admitted once; other tickets reserved once each: ' + (split - 3)
  })

  await step('ledger after the first burst: no escaped duplicates, nothing paid yet', async () => {
    const {payments, budget} = await ledger(0)
    expect(payments.length === split, 'expected ' + split + ' reservations, found ' + payments.length)
    return payments.length + ' reservations, ' + budget.reserved + ' reserved, ' + budget.remaining + ' remaining'
  })

  let lostClaims = []
  await step('hard kill during a second burst of claims', async () => {
    const c = await contest(people[split], split)
    contested.push(c)
    const jobs = c.requests.map(v => ({ticket: split, variant: v, claim: c.variants[v]}))
    for (let i = split + 1; i < cohort; i++) jobs.push({ticket: i, variant: 0, claim: await freshClaim(people[i])})
    let settled = 0
    let signal
    const quarter = new Promise(resolve => { signal = resolve })
    const threshold = Math.max(1, Math.floor(jobs.length / 4))
    const pending = jobs.map(j => attempt(T, j.ticket, j.variant, j.claim).then(a => {
      if (a.status !== null && ++settled >= threshold) signal()
      return a
    }))
    await Promise.race([quarter, Promise.all(pending)])
    await kill(state.child)
    const attempts = await Promise.all(pending)
    c.attempts = attempts.filter(a => a.ticket === split)
    state.burst2 = attempts
    const reasons = claimInvariants(attempts)
    expect(reasons.length === 0, reasons.join('; '))
    lostClaims = attempts.filter(a => a.status === null)
    return 'SIGKILL after ' + threshold + ' of ' + jobs.length + ' replies; requests without a reply: ' + lostClaims.length
  })

  await step('restart on the same data store', async () => {
    const {ms, sameData} = await start(state.ports)
    timings.push(['restart after hard kill during claims', ms])
    return sameData
  })

  await step('lost claims retried exactly; every claim resolves to one outcome', async () => {
    // Reservations that committed although the reply never reached the client.
    const acknowledged = new Set(state.burst2.filter(a => a.status === 200).map(a => a.ticket)).size
    const silent = (await view()).payments.length - claimed.size - acknowledged
    const retried = await Promise.all(lostClaims.map(a => attempt(T, a.ticket, a.variant, a.claim)))
    expect(retried.every(a => a.status !== null), 'a retried claim got no response')
    const final = [...state.burst2.filter(a => a.status !== null), ...retried]
    const reasons = claimInvariants(final)
    expect(reasons.length === 0, reasons.join('; '))
    const c = contested[1]
    c.attempts = final.filter(a => a.ticket === split)
    expect(c.attempts.every(a => a.status === 200 || a.code === 'USED'), 'a contested claim was refused for the wrong reason')
    expect(final.filter(a => a.ticket !== split).every(a => a.status === 200), 'an uncontested claim was refused after restart')
    accept(final)
    await contestReceipts(c)
    for (const a of final.filter(a => a.ticket !== split)) {
      const receipt = await ok(T, 'receipt', {receiptKey: a.claim.receiptKey})
      expect(receipt.id === claimed.get(a.ticket), 'a receipt opens a different payment')
    }
    const outcome = summarize(retried)
    return 'committed before the kill without a reply: ' + silent + '; retried ' + lostClaims.length + ', of which ' +
      (outcome.accepted ?? 0) + ' accepted and ' + (outcome.USED ?? 0) + ' refused as used'
  })

  await step('ledger after restart: one reservation per ticket, nothing paid', async () => {
    const {payments} = await ledger(0)
    expect(payments.length === cohort && claimed.size === cohort, 'expected one reservation for each of ' + cohort + ' tickets')
    expect(payments.every(p => p.state === 'queued'), 'a reservation changed state without approval')
    return cohort + ' of ' + cohort + ' tickets reserved exactly once'
  })

  const ids = [...claimed.values()]
  const [walletSent, intentOnly] = ids
  const bulk = new Set(ids.slice(2))
  let walletTxid
  let lostApprovals = 0
  state.approvedWithReply = new Set()
  await step('duplicate concurrent approvals with a hard kill midway', async () => {
    // One payment goes ahead alone and is later used for the crash-window check.
    const sent = await ok(T, 'approve', {id: walletSent})
    expect(sent.state === 'submitted' && typeof sent.txid === 'string', 'approval did not submit')
    walletTxid = keep(sent.txid)
    const jobs = [...bulk].flatMap(id => [id, id])
    let settled = 0
    let signal
    const quarter = new Promise(resolve => { signal = resolve })
    const threshold = Math.max(1, Math.floor(jobs.length / 4))
    const replies = []
    const pending = jobs.map(id => T('approve', {id}).then(r => {
      replies.push(r)
      if (r.status === 200) state.approvedWithReply.add(id)
      if (++settled >= threshold) signal()
    }, () => { lostApprovals++ }))
    await Promise.race([quarter, Promise.all(pending)])
    await kill(state.child)
    await Promise.all(pending)
    expect(replies.every(r => r.status === 200 && ['submitted', 'processing'].includes(r.data.state)),
      'an approval reply was neither submitted nor in progress')
    return 'SIGKILL after ' + threshold + ' of ' + jobs.length + ' approval replies; approvals without a reply: ' + lostApprovals
  })

  let afterKill = {}
  await step('restart and reconcile through the API until every approved payment confirms', async () => {
    const {ms, sameData} = await start(state.ports)
    timings.push(['restart after hard kill during approvals', ms])
    const {payments} = await view()
    for (const p of payments) if (bulk.has(p.id)) afterKill[p.state] = (afterKill[p.state] ?? 0) + 1
    expect(!payments.some(p => p.state === 'processing'), 'a payment is stuck in processing after restart')
    const started = performance.now()
    let rounds = 0
    for (; rounds < 6; rounds++) {
      const open = (await view()).payments.filter(p => bulk.has(p.id) && p.state !== 'confirmed')
      if (!open.length) break
      await Promise.all(open.map(p => ok(T, ['queued', 'failed'].includes(p.state) ? 'approve' : 'reconcile', {id: p.id})))
    }
    timings.push(['reconciliation of ' + bulk.size + ' payments, ' + rounds + ' API rounds', Math.round(performance.now() - started)])
    const {payments: now, budget} = await ledger()
    expect(now.filter(p => bulk.has(p.id)).every(p => p.state === 'confirmed'), 'payments did not settle within 6 rounds')
    const states = Object.entries(afterKill).map(([s, n]) => n + ' ' + s).join(' and ')
    const silent = (afterKill.submitted ?? 0) - state.approvedWithReply.size
    return sameData + '; after restart ' + states + '; submitted without a reply: ' + silent + '; ' +
      budget.paid / reward + ' confirmed'
  })

  await step('stop with SIGTERM and write two crash windows into the stopped ledger', async () => {
    await stop(state.child)
    const {DatabaseSync} = await sqlite()
    const treasury = new DatabaseSync(join(dataDir(), 'treasury.sqlite'))
    const wallet = new DatabaseSync(join(dataDir(), 'wallet.sqlite'), {readOnly: true})
    try {
      const transfer = id => wallet.prepare('SELECT txid FROM simulated WHERE id=?').get(id)
      expect(transfer(walletSent)?.txid === walletTxid, 'the wallet has no transfer for the submitted payment')
      expect(!transfer(intentOnly), 'the wallet already sent the payment that was never approved')
      // The wallet committed its transfer, but the ledger write that follows was lost.
      const a = treasury.prepare(`UPDATE payments SET state='processing', txid=NULL, height=NULL, issue=NULL, operation=?
        WHERE id=? AND state='submitted'`).run(randomBytes(16).toString('hex'), walletSent)
      // The ledger recorded the intent to pay, but the wallet was never called.
      const b = treasury.prepare(`UPDATE payments SET state='processing', operation=?
        WHERE id=? AND state='queued'`).run(randomBytes(16).toString('hex'), intentOnly)
      expect(a.changes === 1 && b.changes === 1, 'could not reproduce the crash windows')
    } finally {
      treasury.close()
      wallet.close()
    }
    return 'wallet sent but ledger not updated; intent recorded but wallet never called'
  })

  await step('restart puts both in review; reconciliation pays each exactly once', async () => {
    const {ms, sameData} = await start(state.ports)
    timings.push(['restart after SIGTERM', ms])
    const {payments} = await view()
    const find = id => payments.find(p => p.id === id)
    expect(find(walletSent)?.state === 'review' && find(intentOnly)?.state === 'review' &&
      find(walletSent).issue && find(intentOnly).issue, 'interrupted payments were not held for review')
    // Approval is refused while a payment is in review.
    expect((await ok(T, 'approve', {id: walletSent})).state === 'review', 'a payment in review could be approved again')
    const a = await ok(T, 'reconcile', {id: walletSent})
    expect(a.state === 'confirmed' && a.txid === walletTxid, 'the sent payment did not confirm with its original transfer')
    const b = await ok(T, 'reconcile', {id: intentOnly})
    expect(b.state === 'failed', 'the unsent payment was not marked safe to retry')
    expect((await ok(T, 'approve', {id: intentOnly})).state === 'submitted', 'the unsent payment could not be approved')
    expect((await ok(T, 'reconcile', {id: intentOnly})).state === 'confirmed', 'the retried payment did not confirm')
    // A second reconciliation of everything changes nothing.
    const before = await view()
    await Promise.all(ids.map(id => ok(T, 'reconcile', {id})))
    const after = await view()
    expect(after.balance === before.balance && JSON.stringify(after.payments) === JSON.stringify(before.payments),
      'repeated reconciliation changed the ledger')
    return sameData + '; sent one confirmed with its original transfer, unsent one failed safely and paid on retry'
  })

  await step('budget conserved; sandbox balance moved exactly paid count times reward', async () => {
    const {payments, budget, balance} = await ledger()
    expect(payments.length === cohort && payments.every(p => p.state === 'confirmed'), 'not every ticket was paid')
    state.summary = {budget, drop: balance0 - balance, payments: payments.length}
    return budget.paid / reward + ' × ' + reward + ' = ' + budget.paid + ' paid of ' + budget.committed + ' committed'
  })

  await step('stored ledger and wallet agree row for row', async () => {
    await stop(state.child)
    const {DatabaseSync} = await sqlite()
    const treasury = new DatabaseSync(join(dataDir(), 'treasury.sqlite'), {readOnly: true})
    const wallet = new DatabaseSync(join(dataDir(), 'wallet.sqlite'), {readOnly: true})
    try {
      const result = storeInvariants({
        payments: treasury.prepare('SELECT id, policy, serial_hash, receipt_hash, address, state, txid, height FROM payments').all(),
        simulated: wallet.prepare('SELECT id, address, amount, txid, height FROM simulated').all(),
        policy: study.id, serials: new Set(people.map(p => p.serialHash)), receipts, reward,
      })
      expect(result.reasons.length === 0, result.reasons.join('; '))
      expect(result.paid === state.summary.budget.paid, 'wallet transfers differ from the confirmed total')
    } finally {
      treasury.close()
      wallet.close()
    }
    return cohort + ' serials, ' + cohort + ' receipts, ' + cohort + ' wallet transfers, none orphaned'
  })
}

// node:sqlite prints an experimental warning on Node 22; hide only that one.
let quiet = false
async function sqlite() {
  if (quiet) return import('node:sqlite')
  quiet = true
  const listeners = process.listeners('warning')
  process.removeAllListeners('warning')
  process.on('warning', warning => {
    if (warning?.name === 'ExperimentalWarning' && /SQLite/i.test(warning.message)) return
    for (const listener of listeners) listener(warning)
  })
  return import('node:sqlite')
}

async function main() {
  let options
  try {
    options = parseOptions(process.argv.slice(2))
  } catch (error) {
    console.log(error.message)
    process.exitCode = 2
    return
  }
  if (options.help) { console.log(usage); return }
  const {results, step} = runner()
  const state = {step, timings: []}
  const started = performance.now()
  let interrupted = false
  const cleanup = async () => {
    await stop(state.child)
    return state.dir ? await removeDir(state.dir) : true
  }
  process.once('SIGINT', async () => { interrupted = true; await cleanup(); process.exit(130) })

  console.log('Unpaired reliability run (sandbox wallet, synthetic cohort of ' + options.cohort +
    ', burst of ' + options.burst + ')')
  let refused = false
  try {
    await run(options, state)
  } catch (error) {
    if (error instanceof Refusal) { refused = true; console.log('REFUSED  ' + error.message) }
    else if (!error?.stop) { results.push(false); console.log('FAIL  run  ' + redact(error?.message ?? error)) }
  } finally {
    if (!interrupted) {
      const removed = await cleanup()
      if (!removed) { results.push(false); console.log('FAIL  remove temporary data store') }
      const passed = results.filter(Boolean).length
      const failed = results.length - passed
      const seconds = ((performance.now() - started) / 1000).toFixed(1)
      console.log((failed || refused ? 'FAILED' : 'PASSED') + '  ' + passed + ' passed, ' + failed + ' failed in ' + seconds + ' s')
      if (state.summary && !failed) {
        const {budget, drop, payments} = state.summary
        const contestedClaims = 2 * options.burst
        console.log('')
        console.log('Invariants')
        console.log('  tickets earned ' + options.cohort + ', payments ' + payments + ', escaped duplicates 0')
        console.log('  contested claims ' + contestedClaims + ' across 2 tickets, 1 accepted claim per ticket')
        console.log('  budget ' + budget.committed + ' committed = ' + budget.paid + ' paid + ' + budget.reserved +
          ' reserved + ' + budget.remaining + ' remaining')
        console.log('  sandbox balance drop ' + drop + ' = ' + payments + ' × ' + reward)
        console.log('  restarts 3 (hard kill during claims, hard kill during approvals, SIGTERM)' +
          (process.platform === 'win32' ? '; on Windows Node delivers SIGTERM to a child as immediate termination' : ''))
      }
      if (state.timings.length) {
        console.log('')
        console.log('Timings on this machine (informational, never part of pass or fail)')
        for (const [label, ms] of state.timings) console.log('  ' + label + '  ' + ms + ' ms')
      }
      process.exitCode = failed || refused ? 1 : 0
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
