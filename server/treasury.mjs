import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { verify } from '../shared/tickets.mjs'

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/)
const receiptKey = z.string().regex(/^[a-zA-Z0-9_-]{43}$/)
  .refine(s => Buffer.from(s, 'base64url').toString('base64url') === s)
const policySchema = z.strictObject({
  id, title: z.string().min(1).max(90),
  reward: z.int().min(10000).max(100000000), capacity: z.int().min(1).max(200),
  memoTest: z.boolean(), example: z.boolean(),
  publicKey: z.strictObject({
    kty: z.literal('RSA'), n: z.string().regex(/^[a-zA-Z0-9_-]{512}$/), e: z.literal('AQAB'),
    alg: z.literal('PS384').optional(), ext: z.literal(true).optional(),
    key_ops: z.tuple([z.literal('verify')]).optional()
  }),
  claimOpens: z.int().nonnegative(), claimExpires: z.int().positive()
}).refine(p => p.claimExpires > p.claimOpens)
const pass = z.strictObject({
  policy: id,
  ticket: z.strictObject({message: z.string().max(256), signature: z.string().length(512)})
})
const claims = z.strictObject({
  pass, address: z.string().regex(/^[!-~]{1,2048}$/), receiptKey
})
const byId = z.strictObject({id})
const txid = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/)
const digest = s => createHash('sha256').update(s).digest('hex')

function fail(status, code, message) {
  throw Object.assign(new Error(message), {status, code})
}

function parse(schema, value) {
  const result = schema.safeParse(value)
  if (!result.success) fail(400, 'BAD_INPUT', 'Check the supplied fields.')
  return result.data
}

const uncertain = 'Check the wallet before retrying. Payment may have been sent.'
const retry = 'Payment was not sent. Review the wallet before approving again.'
export const balanceWait = 8000

export function createTreasury(db, wallet) {
  const mode = wallet.mode
  if (!['sandbox', 'testnet'].includes(mode)) throw Error('Unsupported treasury mode.')
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS treasury_config (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), mode TEXT NOT NULL, memo_key BLOB NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS funds (
      id TEXT PRIMARY KEY, modulus TEXT UNIQUE NOT NULL, policy TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY, policy TEXT NOT NULL REFERENCES funds(id),
      serial_hash TEXT NOT NULL, receipt_hash TEXT UNIQUE NOT NULL, address TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('queued','processing','review','submitted','confirmed','failed')),
      operation TEXT, txid TEXT, height INTEGER, issue TEXT,
      acknowledged INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, reset_at INTEGER NOT NULL DEFAULT 0,
      UNIQUE(policy, serial_hash)
    ) STRICT;
  `)
  const get = (sql, ...args) => db.prepare(sql).get(...args)
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const update = (sql, ...args) => db.prepare(sql).run(...args)
  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  update('INSERT OR IGNORE INTO treasury_config VALUES (1,?,?)', mode, randomBytes(32))
  const config = get('SELECT * FROM treasury_config')
  if (config.mode !== mode) throw Error('Use a separate treasury database for this wallet mode.')
  // The spent-ticket ledger lives only here. A deleted or restored older copy would let paid
  // tickets claim again, so refuse to start while the wallet knows payments this ledger lacks.
  if (wallet.journal) {
    const known = db.prepare('SELECT 1 FROM payments WHERE id=?')
    if (wallet.journal().some(key => !known.get(key)))
      throw Error('The Treasury database is missing payments the wallet already recorded. Restore the latest Treasury database before starting.')
  }
  // The supervised service opens its own database once, before accepting requests.
  // Only a matching testnet wallet with no reservation AND a surviving preflight
  // marker can establish that handoff to the native signer never occurred.
  if (mode === 'testnet' && wallet.preflightTag) {
    for (const {id, operation} of all("SELECT id, operation FROM payments WHERE state='processing' AND txid IS NULL")) {
      const marker = /^([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(operation)
      if (marker && wallet.preflightTag(id, marker[1]) === marker[2])
        update("UPDATE payments SET state='failed', operation=NULL, issue=? WHERE id=? AND operation=?", retry, id, operation)
    }
  }
  update("UPDATE payments SET state='review', operation=NULL, issue=? WHERE state='processing'", uncertain)

  function policyRow(key) {
    const row = get('SELECT * FROM funds WHERE id=?', key)
    if (!row) fail(404, 'NOT_FOUND', 'Study not found.')
    return row
  }

  function _publish(input) {
    const policy = parse(policySchema, input)
    const encoded = JSON.stringify(policy)
    atomic(() => {
      update('INSERT OR IGNORE INTO funds (id,modulus,policy) VALUES (?,?,?)',
        policy.id, policy.publicKey.n, encoded)
      if (get('SELECT policy FROM funds WHERE id=?', policy.id)?.policy !== encoded)
        fail(409, 'CONFLICT', 'Study terms and signing keys must be unique and immutable.')
    })
  }

  function _close(key) {
    policyRow(key)
    update('UPDATE funds SET closed=1 WHERE id=?', key)
  }

  function _stats(key) {
    return {...get(`SELECT count(*) AS claimed,
      count(*) FILTER (WHERE state IN ('submitted','confirmed')) AS submitted,
      count(*) FILTER (WHERE state='confirmed') AS confirmed,
      count(*) FILTER (WHERE acknowledged=1) AS acknowledged FROM payments WHERE policy=?`, key)}
  }

  function fund(row) {
    const {publicKey, ...terms} = JSON.parse(row.policy)
    return {...terms, ..._stats(row.id), closed: Boolean(row.closed)}
  }

  const paymentQuery = `SELECT p.*, f.policy AS terms FROM payments p JOIN funds f ON p.policy=f.id`
  function payment(row, mask = false) {
    if (!row) fail(404, 'NOT_FOUND', 'Payment not found.')
    const {title, reward, memoTest} = JSON.parse(row.terms)
    const {id, policy, state, txid, height, issue, address} = row
    const redacted = address.length > 16 ? address.slice(0, 6) + '...' + address.slice(-4) : '...'
    return {id, policy, title, amount: reward, address: mask ? redacted : address, state,
      txid, height, acknowledged: Boolean(row.acknowledged), memoTest, issue}
  }
  const read = key => payment(get(paymentQuery + ' WHERE p.id=?', key))
  const byReceipt = hash => get(paymentQuery + ' WHERE receipt_hash=?', hash)
  const spent = (policy, serial) => get(paymentQuery + ' WHERE p.policy=? AND serial_hash=?', policy, serial)
  const used = () => fail(409, 'USED', 'This ticket was already redeemed. Use your receipt to check payment.')

  async function authenticate(pass) {
    const policy = JSON.parse(policyRow(pass.policy).policy)
    let serial
    try {
      const key = await crypto.subtle.importKey('jwk', policy.publicKey,
        {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
      serial = await verify(key, policy.id, pass.ticket)
    } catch {}
    if (!serial) fail(403, 'INVALID_TICKET', 'This ticket could not be verified.')
    return {policy, serial: digest(serial)}
  }

  async function inspect(input) {
    const {policy, serial} = await authenticate(parse(z.strictObject({pass}), input).pass)
    if (spent(policy.id, serial)) used()
    const {title, reward, memoTest, claimOpens, claimExpires, example} = policy
    return {title, reward, memoTest, claimOpens, claimExpires, example}
  }

  async function redeem(input) {
    const body = parse(claims, input)
    const {policy, serial} = await authenticate(body.pass)
    const hash = digest(body.receiptKey)
    function check() {
      const prior = spent(policy.id, serial)
      if (prior) {
        if (prior.receipt_hash !== hash || prior.address !== body.address) used()
        return payment(prior)
      }
      if (policy.example && mode !== 'sandbox') fail(403, 'EXAMPLE', 'Examples are sandbox only.')
      const now = Date.now()
      if (now < policy.claimOpens) fail(409, 'LOCKED', 'The claim window has not opened yet.')
      if (now >= policy.claimExpires) fail(409, 'EXPIRED', 'The claim window has closed.')
      if (_stats(policy.id).claimed >= policy.capacity) fail(409, 'FULL', 'This study has reached its payment limit.')
      if (byReceipt(hash)) fail(409, 'RECEIPT_USED', 'Use a fresh payment receipt key.')
    }
    const prior = check()
    if (prior) return prior
    let valid
    try {
      valid = await wallet.validate(body.address)
    } catch {
      fail(422, 'UNAVAILABLE', 'Could not check this destination. Try again later.')
    }
    if (valid !== true) fail(422, 'INVALID_ADDRESS', 'Use a supported shielded destination for this network.')

    // Repeat every reservation check under the write lock after asynchronous validation.
    return atomic(() => {
      const replay = check()
      if (replay) return replay
      const key = randomBytes(18).toString('base64url')
      update(`INSERT INTO payments (id,policy,serial_hash,receipt_hash,address,state)
        VALUES (?,?,?,?,?,'queued')`, key, policy.id, serial, hash, body.address)
      return read(key)
    })
  }

  // Reconstruct an unpredictable, stable phrase across restarts without recording it in payment rows.
  const phrase = key => createHmac('sha256', config.memo_key).update(key).digest('hex').slice(0, 16).toUpperCase()
  function memo(p) {
    if (!p.memoTest) return ''
    return 'Payment received.\nOptional phrase: ' + phrase(p.id).match(/.{4}/g).join('-')
  }

  async function operate(input, sending) {
    const {id} = parse(byId, input)
    const current = read(id)
    const allowed = sending ? ['queued', 'failed'] : ['submitted', 'review']
    if (!allowed.includes(current.state)) return current
    if (mode !== 'sandbox' && JSON.parse(policyRow(current.policy).policy).example)
      fail(403, 'EXAMPLE', 'Examples are sandbox only.')
    // Commit the intent before any wallet call. A crash leaves a durable reconciliation obligation.
    const op = randomBytes(16).toString('hex')
    const tag = sending && mode === 'testnet' && wallet.preflightTag?.(id, op)
    let operation = tag ? op + '.' + tag : op
    if (!update(`UPDATE payments SET state='processing', operation=?, issue=NULL
      WHERE id=? AND state=?`, operation, id, current.state).changes) return read(id)
    function beforeBroadcast() {
      if (!update("UPDATE payments SET operation=? WHERE id=? AND state='processing' AND operation=?",
        op, id, operation).changes) throw Error('Approval is no longer active.')
      operation = op
    }

    const args = {id, address: current.address, amount: current.amount, memo: memo(current)}
    let state = 'review'
    let reference = current.txid
    let height = null
    try {
      const result = sending ? await wallet.send(args, beforeBroadcast) : await wallet.lookup({...args, txid: reference})
      const next = sending ? 'submitted' : result.state
      const candidate = result.txid ?? reference
      // A recorded transaction ID means a broadcast was acknowledged. A later "failed"
      // reply contradicts it, so it stays in review instead of reopening the payment.
      if (next === 'failed' && !reference) {
        state = 'failed'
        reference = null
      } else if (txid.safeParse(candidate).success && (!reference || reference === candidate)) {
        reference = candidate
        if (next === 'submitted') state = next
        if (next === 'confirmed' && Number.isSafeInteger(result.height) && result.height > 0) {
          state = next
          height = result.height
        }
      }
    } catch (error) {
      if (sending && error?.safeToRetry === true) state = 'failed'
    }
    const issue = state === 'review' ? uncertain : state === 'failed' ? retry : null
    update(`UPDATE payments SET state=?, txid=?, height=?, issue=?, operation=NULL
      WHERE id=? AND operation=?`, state, reference, height, issue, id, operation)
    return read(id)
  }

  async function acknowledge(input) {
    const body = parse(z.strictObject({receiptKey, phrase: z.string().min(1).max(100)}), input)
    const hash = digest(body.receiptKey)
    // Return the error after commit so incorrect attempts persist, including across restarts.
    const result = atomic(() => {
      const row = byReceipt(hash)
      const p = payment(row)
      if (!p.memoTest || p.state !== 'confirmed') fail(409, 'NOT_READY', 'No confirmed memo exercise is available.')
      if (p.acknowledged) return p
      const now = Date.now()
      const active = row.reset_at > now
      if (active && row.attempts >= 5) fail(409, 'RATE_LIMIT', 'Too many attempts. Try again in a minute.')
      const normalized = body.phrase.replace(/[\s-]/g, '').toUpperCase()
      if (!/^[0-9A-F]{16}$/.test(normalized) ||
          !timingSafeEqual(Buffer.from(normalized), Buffer.from(phrase(p.id)))) {
        update('UPDATE payments SET attempts=?,reset_at=? WHERE id=?',
          active ? row.attempts + 1 : 1, active ? row.reset_at : now + 60000, p.id)
        return null
      }
      update('UPDATE payments SET acknowledged=1, attempts=0, reset_at=0 WHERE id=?', p.id)
      return read(p.id)
    })
    if (!result) fail(422, 'INVALID_PHRASE', 'The phrase did not match. Check your payment memo.')
    return result
  }

  // A slow wallet must not hold the ledger hostage or pile up wallet processes.
  // Dashboards share one lookup and show an unknown balance after a short wait.
  let pendingBalance = null
  async function currentBalance() {
    pendingBalance ??= Promise.resolve().then(() => wallet.balance()).finally(() => { pendingBalance = null })
    let timer
    try {
      const value = await Promise.race([pendingBalance,
        new Promise(resolve => { timer = setTimeout(resolve, balanceWait, null) })])
      return Number.isSafeInteger(value) && value >= 0 ? value : null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    _publish, _close, _stats, inspect, redeem, acknowledge,
    approve: body => operate(body, true),
    reconcile: body => operate(body, false),
    async receipt(input) {
      return payment(byReceipt(digest(parse(z.strictObject({receiptKey}), input).receiptKey)))
    },
    async finance(input) {
      const {id} = parse(byId, input)
      return {fund: fund(policyRow(id)), payments: all(paymentQuery + ' WHERE p.policy=? ORDER BY p.id', id)
        .map(row => payment(row, true))}
    },
    async treasury(input) {
      parse(z.strictObject({}), input)
      const balance = await currentBalance()
      return {balance, mode, funds: all('SELECT * FROM funds ORDER BY rowid DESC').map(fund),
        payments: all(paymentQuery + ' ORDER BY p.id').map(row => payment(row))}
    }
  }
}
