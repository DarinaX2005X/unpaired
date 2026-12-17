#!/usr/bin/env node
// Read-only check of the two public testnet records in docs/testnet-evidence.json
// and docs/application-evidence.json.
//
// Without flags it only validates the evidence files offline. --raw FILE decodes
// supplied transaction bytes offline with `taz verify-public --offline`. --online
// asks the public lightwalletd service through `taz verify-public --online`.
// Nothing here opens a wallet or profile, holds a key, signs or broadcasts, and
// the evidence files are only read.
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
export const NETWORK = 'Zcash public testnet'
export const BRANCH = '42e13092'
export const ENDPOINT = 'testnet.fastz.cash:443'
export const EXIT = Object.freeze({ verified: 0, decoded: 0, offline: 0, mismatch: 1, unavailable: 2, invalid: 3 })
const TIMEOUT_MS = 150_000
const MAX_OUTPUT = 4 << 20
const NOT_PUBLIC = 'Not checked because it is not public: shielded amounts, recipients, memo contents, who took part, and which application built a transaction.'

const isTxid = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const isHeight = value => Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * Offline consistency of the two evidence files. Reads only the public network,
 * branch, endpoint, labels, transaction IDs and heights.
 */
export function checkEvidence(standalone, application) {
  const checks = []
  const add = (ok, detail) => checks.push({ status: ok ? 'pass' : 'fail', detail })
  add(object(standalone) && object(application), 'Both evidence files hold a JSON object.')
  if (!object(standalone) || !object(application)) return { ok: false, checks, records: [] }
  add(standalone.network === NETWORK && application.network === NETWORK, `Both files name the network "${NETWORK}".`)
  add(standalone.consensusBranchId === BRANCH, `The standalone record names consensus branch ${BRANCH} (NU8).`)
  add(standalone.lightwalletd === ENDPOINT, `The standalone record names ${ENDPOINT}, the service this verifier queries.`)
  const label = scope => typeof scope === 'string' ? scope.split(',')[0].trim().slice(0, 80) : ''
  const records = [
    { label: label(standalone.scope), txid: standalone.payment?.txid, height: standalone.payment?.height },
    { label: label(application.scope), txid: application.txid, height: application.height },
  ]
  add(records.every(r => r.label), 'Both records carry a scope label.')
  add(records.every(r => isTxid(r.txid)), 'Both transaction IDs are 64 lowercase hex characters.')
  add(records.every(r => isHeight(r.height)), 'Both records name a positive block height.')
  add(records[0].txid !== records[1].txid, 'The two transaction IDs differ.')
  return { ok: checks.every(c => c.status === 'pass'), checks, records }
}

export function buildRequest(records, { fetchRaw = true, includeRaw = false, raw } = {}) {
  return {
    network: 'test',
    consensusBranchId: BRANCH,
    records: records.map(r => ({ label: r.label, txid: r.txid, height: r.height, ...(raw ? { rawHex: raw.get(r.txid) } : {}) })),
    ...(raw ? {} : { fetchRaw, includeRaw }),
  }
}

/** Reads a saved byte fixture and returns txid -> hex for the given records. */
export function rawFromFixture(fixture, records) {
  const map = new Map()
  for (const r of Array.isArray(fixture?.records) ? fixture.records : []) {
    if (isTxid(r?.txid) && typeof r.rawHex === 'string' && /^[0-9a-f]+$/.test(r.rawHex)) map.set(r.txid, r.rawHex)
  }
  const missing = records.filter(r => !map.has(r.txid))
  if (missing.length) throw new Error(`the byte file has no transaction for ${missing.map(r => r.txid).join(', ')}`)
  return map
}

/** The command that runs the Linux taz binary: directly, through Node for a .mjs stand-in, or through WSL on Windows. */
export function tazCommand(binary, { platform = process.platform, distro } = {}) {
  if (/\.m?js$/.test(binary)) return { command: process.execPath, args: [binary] }
  if (platform !== 'win32') return { command: binary, args: [] }
  const linux = binary.replace(/^([A-Za-z]):[\\/]/, (_, d) => `/mnt/${d.toLowerCase()}/`).replaceAll('\\', '/')
  return { command: 'wsl.exe', args: [...(distro ? ['-d', distro] : []), '--exec', linux] }
}

/** Runs taz verify-public with a bounded time and output size. Never rejects. */
export function runTaz({ command, args }, mode, request, timeoutMs = TIMEOUT_MS) {
  return new Promise(done => {
    let out = ''
    let settled = false
    const finish = result => { if (!settled) { settled = true; clearTimeout(timer); done(result) } }
    let child
    try {
      child = spawn(command, [...args, 'verify-public', mode], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    } catch (error) {
      return finish({ fault: `could not start the verifier: ${error.code ?? error.message}`, setup: true })
    }
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish({ fault: `the verifier gave no answer within ${Math.round(timeoutMs / 1000)} seconds` }) }, timeoutMs)
    child.on('error', error => finish({ fault: `could not start the verifier: ${error.code ?? error.message}`, setup: true }))
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      out += chunk
      if (out.length > MAX_OUTPUT) { child.kill('SIGKILL'); finish({ fault: 'the verifier printed too much output' }) }
    })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(request))
    child.on('close', code => {
      let report
      try { report = JSON.parse(out) } catch { return finish({ fault: `the verifier exited with code ${code} and no readable report`, setup: true }) }
      finish({ code, report })
    })
  })
}

const outcomeCodes = { verified: 0, decoded: 0, mismatch: 1, unavailable: 2, invalid: 3 }

/**
 * Checks that the verifier's report answers exactly the request and agrees with its
 * own exit code, then returns the outcome. A broken tool is never read as success.
 */
export function readReport(result, request, mode) {
  // A missing binary is a setup problem; a silent or stalled verifier online is an outage.
  if (result.fault) return { outcome: mode === '--online' && !result.setup ? 'unavailable' : 'invalid', reason: result.fault }
  const { code, report } = result
  if (!object(report) || !(report.outcome in outcomeCodes) || outcomeCodes[report.outcome] !== code) {
    return { outcome: 'invalid', reason: `the verifier's report and exit code ${code} disagree` }
  }
  if (report.outcome === 'invalid') return { outcome: 'invalid', reason: `the verifier refused the request: ${report.error}` }
  const expected = mode === '--online' ? ['verified', 'mismatch', 'unavailable'] : ['decoded', 'mismatch']
  const records = Array.isArray(report.records) ? report.records : []
  const echoed = records.length === request.records.length &&
    records.every((r, i) => r.txid === request.records[i].txid && r.height === request.records[i].height)
  if (!expected.includes(report.outcome) || !echoed) return { outcome: 'invalid', reason: 'the verifier answered a different request' }
  if (mode === '--online' && report.endpoint !== ENDPOINT) return { outcome: 'invalid', reason: `the verifier queried ${report.endpoint}, not ${ENDPOINT}` }
  return { outcome: report.outcome, report }
}

function parseArgs(argv) {
  const opts = { online: false, blocksOnly: false, json: false }
  const value = (i, flag) => { if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`${flag} needs a value`); return argv[i + 1] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--online') opts.online = true
    else if (a === '--blocks-only') opts.blocksOnly = true
    else if (a === '--json') opts.json = true
    else if (['--taz', '--distro', '--raw', '--save-raw', '--testnet-evidence', '--application-evidence', '--timeout-ms'].includes(a)) {
      opts[a.slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = value(i, a); i++
    } else throw new Error(`unknown option ${a}`)
  }
  if (opts.raw && opts.online) throw new Error('--raw decodes offline and cannot be combined with --online')
  if ((opts.blocksOnly || opts.saveRaw) && !opts.online) throw new Error('--blocks-only and --save-raw need --online')
  if (opts.blocksOnly && opts.saveRaw) throw new Error('--save-raw needs the raw transactions, so not --blocks-only')
  return opts
}

const mark = { pass: 'PASS ', fail: 'FAIL ', unavailable: 'N/A  ', info: 'INFO ' }
const fromRoot = p => isAbsolute(p) ? p : resolve(process.cwd(), p)

function describe(facts) {
  const parts = []
  if (facts.version) parts.push(`${facts.version} transaction`)
  if (facts.ironwoodActions !== undefined) parts.push(`${facts.ironwoodActions} Ironwood actions`)
  if (facts.orchardActions) parts.push(`${facts.orchardActions} Orchard actions`)
  if (facts.transparentOutputs !== undefined) parts.push(`${facts.transparentInputs} transparent inputs and ${facts.transparentOutputs} outputs`)
  if (facts.feeZats !== undefined && facts.feeZats !== null) parts.push(`public fee ${facts.feeZats} zats`)
  if (facts.expiryHeight !== undefined) parts.push(`expiry height ${facts.expiryHeight}`)
  if (facts.confirmations !== undefined) parts.push(`${facts.confirmations} confirmations`)
  if (facts.blockTime) parts.push(`block time ${new Date(facts.blockTime * 1000).toISOString()}`)
  return parts.join(', ')
}

export async function main(argv = process.argv.slice(2), print = console.log) {
  let opts
  try { opts = parseArgs(argv) } catch (error) {
    print(`Usage error: ${error.message}. See tools/verify/chain.md.`)
    return EXIT.invalid
  }
  const files = {
    standalone: fromRoot(opts.testnetEvidence ?? resolve(root, 'docs/testnet-evidence.json')),
    application: fromRoot(opts.applicationEvidence ?? resolve(root, 'docs/application-evidence.json')),
  }
  const read = path => { try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return undefined } }
  const evidence = checkEvidence(read(files.standalone), read(files.application))
  const summary = { evidence, mode: opts.online ? 'online' : opts.raw ? 'offline-bytes' : 'offline' }
  const lines = ['Unpaired public testnet record check', '', 'Evidence files (offline, read only)']
  for (const c of evidence.checks) lines.push(`  ${mark[c.status]} ${c.detail}`)
  const finish = (outcome, message) => {
    summary.outcome = outcome
    lines.push('', `Result: ${outcome.toUpperCase()}. ${message}`, NOT_PUBLIC)
    print(opts.json ? JSON.stringify(summary, null, 2) : lines.join('\n'))
    return EXIT[outcome]
  }
  if (!evidence.ok) return finish('invalid', 'The evidence files are missing or inconsistent, so nothing was queried.')
  lines.push('', 'Records')
  for (const r of evidence.records) lines.push(`  ${r.label}: transaction ${r.txid} at height ${r.height}`)
  if (!opts.online && !opts.raw) {
    return finish('offline', 'The evidence files are consistent. The chain was not queried; add --online to check it.')
  }

  const mode = opts.online ? '--online' : '--offline'
  let request
  try {
    const raw = opts.raw ? rawFromFixture(read(fromRoot(opts.raw)), evidence.records) : undefined
    request = buildRequest(evidence.records, { fetchRaw: !opts.blocksOnly, includeRaw: Boolean(opts.saveRaw), raw })
  } catch (error) {
    return finish('invalid', `The byte file could not be used: ${error.message}.`)
  }
  const binary = opts.taz ?? process.env.TAZ_BIN ?? resolve(root, 'tools/taz/target/release/taz')
  const timeout = opts.timeoutMs ? Number(opts.timeoutMs) : TIMEOUT_MS
  const result = await runTaz(tazCommand(binary, { distro: opts.distro ?? process.env.TAZ_WSL_DISTRO }), mode, request, timeout)
  const read2 = readReport(result, request, mode)
  summary.report = read2.report
  if (!read2.report) {
    return finish(read2.outcome, read2.outcome === 'unavailable'
      ? `The live check could not finish: ${read2.reason}.`
      : `The verifier could not be used: ${read2.reason}. Build it as described in tools/verify/chain.md.`)
  }
  const report = read2.report
  if (opts.online) {
    const s = report.server
    lines.push('', `Live check against ${report.endpoint}` + (s ? ` (server ${s.vendor || 'lightwalletd'} ${s.version}, tip ${s.tip})` : ''))
  } else {
    lines.push('', `Offline decoding of the bytes in ${opts.raw}`)
  }
  for (const c of report.checks ?? []) lines.push(`  ${mark[c.status]} ${c.detail}`)
  for (const r of report.records) {
    lines.push('', `  ${r.label}: ${r.outcome.toUpperCase()}`)
    for (const c of r.checks) lines.push(`    ${mark[c.status]} ${c.detail}`)
    const facts = describe(r.facts ?? {})
    if (facts) lines.push(`    Public facts: ${facts}.`)
    if (r.facts?.blockHash) lines.push(`    Block hash as reported by the server: ${r.facts.blockHash}`)
  }
  if (opts.saveRaw && report.outcome === 'verified') {
    const fixture = {
      description: 'Public raw bytes of the two recorded Zcash testnet transactions, fetched read-only from the lightwalletd service named below.',
      endpoint: report.endpoint,
      fetchedAt: new Date().toISOString().slice(0, 10),
      records: report.records.map(r => ({ label: r.label, txid: r.txid, height: r.height, rawHex: r.rawHex })),
    }
    writeFileSync(fromRoot(opts.saveRaw), JSON.stringify(fixture, null, 2) + '\n')
    lines.push('', `Saved the public transaction bytes to ${opts.saveRaw}.`)
  }
  for (const r of report.records) delete r.rawHex
  const messages = {
    verified: 'The server is on the Zcash test network, each block at the recorded height lists the recorded transaction ID, and the checks above passed. This trusts that one server: it does not validate consensus or proof-of-work.',
    decoded: 'The supplied bytes decode and hash to the recorded transaction IDs. Inclusion in a block was not checked offline.',
    mismatch: 'At least one check disagrees with the evidence. See the FAIL lines above.',
    unavailable: 'The server did not provide everything needed, so the records are neither verified nor contradicted. Try again later.',
  }
  return finish(report.outcome, messages[report.outcome])
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main()
}
