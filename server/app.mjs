import { DatabaseSync } from 'node:sqlite'
import { chmodSync, lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { createServer, validateOrigins } from './http.mjs'
import { createResearch } from './research.mjs'
import { createTreasury } from './treasury.mjs'
import { createWallet } from './wallet.mjs'
import { seedSandbox } from './seed.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

export function configuration(env = process.env) {
  const mode = env.UNPAIRED_MODE ?? 'sandbox'
  if (!['sandbox', 'testnet'].includes(mode)) throw Error('Expected sandbox or testnet.')
  const live = mode === 'testnet'
  const research = env.UNPAIRED_RESEARCH_TOKEN
  const treasury = env.UNPAIRED_TREASURY_TOKEN
  if (live && (research === treasury ||
    ![research, treasury].every(token => typeof token === 'string' && /^[A-Za-z0-9_-]{32,256}$/.test(token)))) {
    throw Error('Set distinct research and treasury operator tokens of 32 to 256 base64url characters.')
  }
  const researchPort = Number(env.UNPAIRED_RESEARCH_PORT ?? (live ? 4331 : 4321))
  const treasuryPort = Number(env.UNPAIRED_TREASURY_PORT ?? (live ? 4332 : 4322))
  if (researchPort === treasuryPort ||
    ![researchPort, treasuryPort].every(p => Number.isInteger(p) && p >= 1024 && p <= 65535)) {
    throw Error('Choose two distinct loopback ports between 1024 and 65535.')
  }
  const proxy = env.UNPAIRED_RESEARCH_ORIGIN !== undefined || env.UNPAIRED_TREASURY_ORIGIN !== undefined
  const researchUrl = proxy ? env.UNPAIRED_RESEARCH_ORIGIN : 'http://127.0.0.1:' + researchPort
  const extension = env.UNPAIRED_TREASURY_LOCALHOST === '1'
  if (extension && (!live || proxy)) throw Error('The localhost extension origin requires local testnet mode.')
  const treasuryUrl = proxy ? env.UNPAIRED_TREASURY_ORIGIN :
    (extension ? 'http://localhost:' : 'http://127.0.0.1:') + treasuryPort
  validateOrigins(mode, researchUrl, treasuryUrl, proxy)
  const dir = resolve(env.UNPAIRED_DATA_DIR || join(root, 'data'), mode)
  return {mode, dir, researchUrl, treasuryUrl, ports: {research: researchPort, treasury: treasuryPort}, tokens: {research, treasury}}
}

function secureDirectory(dir) {
  mkdirSync(dir, {recursive: true, mode: 0o700})
  if (!lstatSync(dir).isDirectory()) throw Error('Expected a local data directory.')
  if (process.platform !== 'win32') return chmodSync(dir, 0o700)
  const run = (bin, args) => execFileSync(join(process.env.SystemRoot, 'System32', bin), args,
    {windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8'})
  const sid = run('whoami.exe', ['/user', '/fo', 'csv', '/nh']).match(/S-1-\d+(?:-\d+)+/)?.[0]
  if (!sid) throw Error('Could not identify the operator.')
  run('icacls.exe', [dir, '/inheritance:r', '/grant:r', '*' + sid + ':(OI)(CI)F'])
}

// Fixed, published observations. Never query the operator's wallet or databases.
export function loadEvidence(dir) {
  const receipts = []
  const network = 'Zcash public testnet'
  for (const [scope, file, label] of [
    ['application', 'application-evidence.json', 'Application trial'],
    ['wallet', 'testnet-evidence.json', 'Standalone native wallet trial, independent of the study application'],
  ]) {
    try {
      const record = JSON.parse(readFileSync(join(dir, file), 'utf8'))
      if (record.network !== network || record.scope !== label) continue
      const {txid, height, receiverMemoMatched} = scope === 'wallet' ? record.payment : record
      const acknowledged = scope === 'wallet' ? null : record.acknowledged
      if (typeof txid !== 'string' || !/^[0-9a-f]{64}$/i.test(txid) ||
          !Number.isSafeInteger(height) || height <= 0 || typeof receiverMemoMatched !== 'boolean' ||
          (scope === 'application' && typeof acknowledged !== 'boolean')) continue
      const receipt = {scope, network, txid, height, receiverMemoMatched, acknowledged}
      if (scope === 'wallet' && typeof record.consensusBranchId === 'string' &&
          /^[0-9a-f]{8}$/i.test(record.consensusBranchId)) receipt.consensusBranchId = record.consensusBranchId
      receipts.push(receipt)
    } catch {
      // An absent or unreadable trial does not suppress a separate valid receipt.
    }
  }
  return {receipts}
}

export async function start(env = process.env) {
  const {mode, dir, ports, tokens, researchUrl, treasuryUrl} = configuration(env)
  const databases = []
  const servers = []
  function open(name) {
    const path = join(dir, name + '.sqlite')
    const db = new DatabaseSync(path)
    databases.push(db)
    if (process.platform !== 'win32') chmodSync(path, 0o600)
    return db
  }
  async function close() {
    await Promise.all(servers.splice(0).map(server => new Promise(done => server.close(done))))
    for (const db of databases.splice(0).reverse()) db.close()
  }

  try {
    secureDirectory(dir)
    // A separate SQLite lock survives for this process only. Take it before
    // startup recovery can classify an in-flight transfer as interrupted.
    open('instance').exec('BEGIN EXCLUSIVE')
    const finance = open('treasury')
    const wallet = createWallet(open('wallet'), mode, env)
    const treasury = createTreasury(finance, wallet)
    const research = createResearch(open('research'), {
      publish: treasury._publish, close: treasury._close, stats: treasury._stats,
    }, mode)
    if (mode === 'sandbox') {
      treasury.demoWallet = async body => Object.hasOwn(body, 'receiptKey')
        ? wallet.inbox(await treasury.receipt(body)) : wallet.demoWallet(body)
      research.sampleInvite = await seedSandbox(research, treasury)
    }
    const published = loadEvidence(join(root, 'docs'))
    for (const [role, handlers] of Object.entries({research, treasury})) {
      const server = createServer({
        mode, role, researchUrl, treasuryUrl, handlers: {...handlers, evidence: () => published},
        adminToken: tokens[role], staticDir: join(root, 'dist'),
      })
      servers.push(server)
      server.listen(ports[role], '127.0.0.1')
      await once(server, 'listening')
    }
    return {mode, researchUrl, treasuryUrl, close}
  } catch (error) {
    await close()
    throw error
  }
}
