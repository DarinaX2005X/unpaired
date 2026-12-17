import childProcess from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

// The memo is optional and mirrors the native signer: well-formed UTF-8 text of at most
// 512 bytes, without trailing NUL padding. An absent memo means the no-memo marker.
const memo = z.string()
  .refine(s => s.isWellFormed() && Buffer.byteLength(s) <= 512 && !s.endsWith('\0'))
  .default('')
const request = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,96}$/),
  amount: z.int().min(10000).max(100000000),
  address: z.string().regex(/^[!-~]{1,2048}$/),
  memo
})
const review = () => ({state: 'review'})
function retry() {
  throw Object.assign(Error('Payment did not start.'), {safeToRetry: true})
}
// Rejected details never reach the database or the signer, so nothing was sent.
function details(input) {
  const result = request.safeParse(input)
  if (!result.success) throw Object.assign(Error('Check the payment details.'), {safeToRetry: true})
  return result.data
}
function forbidden() {
  throw Object.assign(Error('The demo wallet is available only in the sandbox.'), {status: 403, code: 'SANDBOX_ONLY'})
}

export function createWallet(db, mode, env = process.env) {
  if (!['sandbox','testnet'].includes(mode)) throw Error('Unknown wallet mode.')
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS wallet_config (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), mode TEXT NOT NULL, secret BLOB NOT NULL
    ) STRICT;
  `)
  db.prepare('INSERT OR IGNORE INTO wallet_config VALUES (1,?,?)').run(mode, randomBytes(32))
  const config = db.prepare('SELECT * FROM wallet_config').get()
  if (config.mode !== mode) throw Error('Use a separate wallet database for each network.')
  if (mode === 'testnet') return testnet(db, config.secret, env)
  return sandbox(db, config.secret)
}

function sandbox(db, secret) {
  db.exec(`CREATE TABLE IF NOT EXISTS simulated (
    id TEXT PRIMARY KEY, address TEXT NOT NULL, amount INTEGER NOT NULL, memo TEXT NOT NULL,
    txid TEXT UNIQUE NOT NULL, height INTEGER
  ) STRICT`)
  // Stateless issuance keeps the public address generator from filling the database.
  const issue = nonce => 'sandbox-' + nonce + '-' +
    createHmac('sha256', secret).update(nonce).digest('hex').slice(0,32)
  function valid(address) {
    return typeof address === 'string' && /^sandbox-[a-f0-9]{32}-[a-f0-9]{32}$/.test(address) &&
      timingSafeEqual(Buffer.from(address), Buffer.from(issue(address.slice(8,40))))
  }
  const balance = () => db.prepare('SELECT 1000000000000 - coalesce(sum(amount),0) AS available FROM simulated').get().available
  const find = id => db.prepare('SELECT * FROM simulated WHERE id=?').get(id)
  const matches = (row,p) => row && row.amount === p.amount && row.address === p.address && row.memo === p.memo
  return {
    mode: 'sandbox',
    // Every payment ID this wallet ever accepted, so Treasury can detect a stale ledger.
    journal: () => db.prepare('SELECT id FROM simulated').all().map(row => row.id),
    async balance() { return balance() },
    async validate(address) { return valid(address) },
    demoWallet(body) {
      if (!z.strictObject({}).safeParse(body).success)
        throw Object.assign(Error('Check the supplied fields.'), {status:400, code:'BAD_INPUT'})
      return {address: issue(randomBytes(16).toString('hex'))}
    },
    inbox(p) {
      const row = find(p.id)
      if (p.state !== 'confirmed' || !row?.height || row.txid !== p.txid ||
          row.address !== p.address || row.amount !== p.amount || row.height !== p.height)
        throw Object.assign(Error('Confirm the simulated payment first.'), {status:409, code:'NOT_READY'})
      return {address: row.address, memo: row.memo || null}
    },
    async send(input) {
      const p = details(input)
      db.exec('BEGIN IMMEDIATE')
      try {
        const row = find(p.id)
        if (row && !matches(row,p)) throw Error('Payment conflict.')
        if (!row) {
          if (!valid(p.address) || p.amount > balance()) retry()
          db.prepare('INSERT INTO simulated VALUES (?,?,?,?,?,NULL)')
            .run(p.id,p.address,p.amount,p.memo,'sim-' + randomBytes(24).toString('hex'))
        }
        const {txid} = find(p.id)
        db.exec('COMMIT')
        return {txid}
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    async lookup(input) {
      const parsed = request.safeParse(input)
      if (!parsed.success) return review()
      const p = parsed.data
      const row = find(p.id)
      if (!row && input.txid == null) return {state:'failed'}
      if (!matches(row,p) || (input.txid != null && row.txid !== input.txid)) return review()
      db.prepare('UPDATE simulated SET height=rowid WHERE id=? AND height IS NULL').run(p.id)
      return {state:'confirmed', txid:row.txid, height:find(p.id).height}
    }
  }
}


const hash = z.string().regex(/^[a-f0-9]{64}$/)
const mined = z.object({txid:hash, confirmations:z.int().positive(), height:z.int().positive()})
const spend = z.object({txid:hash, matches:z.literal(true), status:z.enum(['submitted','unknown'])})

function cli(dir, action, body) {
  // The only arguments are fixed commands. Payment details travel over a pipe.
  const windows = process.platform === 'win32'
  const {SystemRoot, WINDIR, TEMP, TMP} = process.env
  const binary = windows ? join(SystemRoot,'System32','wsl.exe') : join(dir,'taz')
  const args = windows ? ['-d','Ubuntu','--exec','/usr/bin/prlimit','--core=0','--','./taz','sender',action] : ['sender',action]
  return new Promise((resolve,reject) => {
    const failed = () => reject(Error('Wallet unavailable.'))
    const child = childProcess.execFile(binary, args, {
      cwd:dir, windowsHide:true, shell:false, encoding:'utf8',
      env:windows ? {SystemRoot,WINDIR,TEMP,TMP} : {PATH:'/usr/bin:/bin'},
      timeout:action === 'send' ? 240000 : 60000, maxBuffer:65536
    }, (error,out) => {
      if (error) return failed()
      try { resolve(JSON.parse(out)) } catch { failed() }
    })
    child.stdin.on('error',failed)
    child.stdin.end(JSON.stringify(body))
  })
}

function testnet(db, secret, env) {
  const dir = env.UNPAIRED_TAZ_DIR
  const funding = env.UNPAIRED_TAZ_FUNDING
  if (!dir || !isAbsolute(dir) || !hash.safeParse(funding).success)
    throw Error('Set UNPAIRED_TAZ_DIR and UNPAIRED_TAZ_FUNDING for testnet.')
  db.exec(`
    CREATE TABLE IF NOT EXISTS chain_origin (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), funding TEXT NOT NULL, directory TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS spends (
      id TEXT PRIMARY KEY, stamp TEXT NOT NULL, source TEXT UNIQUE NOT NULL,
      txid TEXT UNIQUE, height INTEGER
    ) STRICT;
  `)
  db.prepare('INSERT OR IGNORE INTO chain_origin VALUES (1,?,?)').run(funding,dir)
  const origin = db.prepare('SELECT * FROM chain_origin').get()
  if (origin.directory !== dir || origin.funding !== funding) throw Error('Wallet origin changed.')
  const find = id => db.prepare('SELECT * FROM spends WHERE id=?').get(id)
  function source() {
    const last = db.prepare('SELECT * FROM spends ORDER BY rowid DESC LIMIT 1').get()
    if (!last) return funding
    return last.height ? last.txid : null
  }
  // The current two-action transaction costs 2,000 zats and requires positive change.
  const overhead = 2000 + 1
  const stamp = p => createHmac('sha256',secret).update(JSON.stringify([p.id,p.address,p.amount,p.memo])).digest('hex')
  async function validate(address) {
    if (typeof address !== 'string' || !/^utest1[a-z0-9]{20,2042}$/.test(address)) return false
    const data = await cli(dir,'validate',{address})
    return z.boolean().parse(data.valid)
  }
  // Public claims reach the address check, so one ticket holder could otherwise start an
  // unbounded number of signer processes. Excess checks fail fast as unavailable.
  const checkLimit = 4
  let checking = 0
  async function publicValidate(address) {
    if (typeof address !== 'string' || !/^utest1[a-z0-9]{20,2042}$/.test(address)) return false
    if (checking >= checkLimit) throw Error('Wallet busy.')
    checking++
    try {
      return await validate(address)
    } finally {
      checking--
    }
  }
  async function available(txid) {
    const data = await cli(dir,'balance',{txid})
    if (data.txid !== txid || data.spent !== false || !Number.isSafeInteger(data.tip) || data.tip < 1 ||
        !Number.isSafeInteger(data.confirmations) || data.confirmations < 1 || data.confirmations > data.tip)
      return null
    return z.int().nonnegative().parse(data.zats)
  }
  function remember(id, txid) {
    if (!db.prepare('UPDATE spends SET txid=? WHERE id=? AND (txid IS NULL OR txid=?)')
      .run(txid,id,txid).changes) throw Error('Wallet transaction conflict.')
  }
  return {
    mode:'testnet', validate:publicValidate, inbox:forbidden, demoWallet:forbidden,
    // Every reservation that may have reached the signer. Released reservations are deleted.
    journal: () => db.prepare('SELECT id FROM spends').all().map(row => row.id),
    // Proof is meaningful only while Treasury still holds the matching preflight
    // marker. Never infer non-broadcast from a missing wallet row alone.
    preflightTag(id, op) {
      if (find(id)) return null
      return createHmac('sha256',secret).update(JSON.stringify(['preflight',funding,dir,id,op])).digest('hex')
    },
    async balance() {
      const txid = source()
      if (!txid) return null
      try {
        const funds = await available(txid)
        return source() === txid ? funds : null
      } catch { return null }
    },
    async send(input, beforeBroadcast) {
      const p = details(input)
      const fingerprint = stamp(p)
      const row = find(p.id)
      if (row) {
        if (row.stamp !== fingerprint || !row.txid) throw Error('Check existing payment.')
        return {txid:row.txid}
      }
      const txid = source()
      let ready = false
      try {
        ready = txid && await validate(p.address) && (await available(txid)) >= p.amount + overhead
      } catch {}
      if (find(p.id)) throw Error('Check existing payment.')
      if (!ready || source() !== txid) retry()
      // A unique source reserves the single note across concurrent approvals.
      // From this commit onward even a timeout may have delivered the payment.
      db.prepare('INSERT INTO spends (id,stamp,source) VALUES (?,?,?)').run(p.id,fingerprint,txid)
      // A crash between the reservation and the marker change stays in review.
      // Both durable writes must finish before handing off to the signer.
      try {
        beforeBroadcast?.()
      } catch {
        // The signer was never invoked, so this exact reservation can be released.
        db.prepare('DELETE FROM spends WHERE id=? AND stamp=? AND source=? AND txid IS NULL')
          .run(p.id,fingerprint,txid)
        retry()
      }
      const result = spend.parse(await cli(dir,'send',{txid,address:p.address,zats:p.amount,memo:p.memo}))
      if (result.status !== 'submitted') throw Error('Check broadcast status.')
      remember(p.id,result.txid)
      return {txid:result.txid}
    },
    async lookup(input) {
      // Malformed details cannot prove anything about the chain, so they stay in review.
      const parsed = request.safeParse(input)
      if (!parsed.success) return review()
      const p = parsed.data
      const row = find(p.id)
      if (!row || row.stamp !== stamp(p) || (input.txid != null && input.txid !== row.txid)) return review()
      if (row.height) return {state:'confirmed',txid:row.txid,height:row.height}
      // A stored txid exists only after the service acknowledged the broadcast.
      let txid = row.txid
      let acknowledged = txid !== null
      let result
      try {
        if (!txid) {
          const saved = await cli(dir,'reconcile',{txid:row.source,address:p.address,zats:p.amount,memo:p.memo})
          txid = spend.parse(saved).txid
          if (saved.status === 'submitted') {
            remember(p.id,txid)
            acknowledged = true
          }
        }
      } catch {
        return review()
      }
      try {
        result = mined.safeParse(await cli(dir,'lookup',{txid}))
      } catch {
        // The CLI cannot report a pending transaction separately from an unreachable service.
        // Either way an acknowledged broadcast remains submitted; anything else needs review.
        return acknowledged ? {state:'submitted',txid} : review()
      }
      // A reply that parses but disagrees is an anomaly, never progress.
      if (!result.success || result.data.txid !== txid) return review()
      result = result.data
      try {
        remember(p.id,txid)
        db.prepare('UPDATE spends SET height=? WHERE id=?').run(result.height,p.id)
        return {state:'confirmed',txid,height:result.height}
      } catch {
        return review()
      }
    }
  }
}
