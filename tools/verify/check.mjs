#!/usr/bin/env node
// One local entry point for the project's existing checks. It needs no wallet,
// credentials, external service or real funds once dependencies are installed.
//
// Each selected suite ends as PASS, FAIL or UNAVAILABLE with a one-line reason;
// suites that were not selected are listed as SKIPPED. Nothing is reported green
// without a child process that exited cleanly and printed the summary it should.
// The live chain check is deliberately not part of this command.
//
// Children run with their own temporary folder. This script never writes to
// data/, dist/ or node_modules/, and it stops its children on Ctrl+C.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { arch, availableParallelism, cpus, release, tmpdir, totalmem, type } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { redactPatterns, removeDir } from './lib.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))

export const SUITES = Object.freeze(['unit', 'experiment', 'chain-offline', 'reliability', 'rust'])
export const DEFAULT_SUITES = Object.freeze(['unit', 'experiment', 'chain-offline'])
export const STATUS = Object.freeze({ pass: 'PASS', fail: 'FAIL', unavailable: 'UNAVAILABLE', skipped: 'SKIPPED' })
export const EXIT = Object.freeze({ passed: 0, failed: 1, unavailable: 2, usage: 3, interrupted: 130 })
export const COHORT = Object.freeze({ min: 6, max: 100 })
const MIN_NODE = [22, 15]
const LIVE_COMMAND = 'node tools/verify/chain.mjs --online'
const CARGO_ARGS = 'cargo test --release --offline --locked'
const TIMEOUTS = { unit: 10 * 60e3, experiment: 5 * 60e3, 'chain-offline': 60e3, reliability: 15 * 60e3, rust: 45 * 60e3 }
const MAX_CAPTURE = 4 << 20
const GRACE_MS = 15_000

const usage = `Usage: node tools/verify/check.mjs [options]

Runs the local checks and prints what they establish. Default suites:
unit, experiment and chain-offline (about a minute on a laptop).

  --reliability        also run the load and restart run (one to two minutes)
  --cohort N           same, with a cohort of N participants (${COHORT.min} to ${COHORT.max})
  --rust               also run the Rust tests of tools/taz (Linux or WSL with cargo)
  --all                every suite above
  --only a,b           run only the named suites: ${SUITES.join(', ')}
  --wsl-distro NAME    WSL distribution for --rust on Windows (default: WSL's default)
  --rust-env FILE      POSIX shell file sourced before cargo, e.g. to set PATH,
                       CARGO_HOME, RUSTUP_HOME, CARGO_TARGET_DIR or CC
  --help               this text

Exit code: 0 every selected suite passed, 1 at least one failed, 2 none failed
but at least one could not run here (UNAVAILABLE), 3 usage error, 130 interrupted.
The live chain check is separate: ${LIVE_COMMAND}`

// ---------- pure parts (covered by test/check.test.mjs) ----------

export function parseArgs(argv) {
  const opts = { suites: new Set(DEFAULT_SUITES), only: null, cohort: null, wslDistro: null, rustEnv: null, help: false }
  const extra = new Set()
  const value = (i, flag) => {
    const v = argv[i + 1]
    if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`)
    return v
  }
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].split(/=(.*)/s)
    const take = () => inline ?? value(i++, flag)
    if (flag === '--help' || flag === '-h') opts.help = true
    else if (flag === '--reliability') extra.add('reliability')
    else if (flag === '--rust') extra.add('rust')
    else if (flag === '--all') SUITES.forEach(s => extra.add(s))
    else if (flag === '--cohort') {
      const raw = take()
      const n = Number(raw)
      if (!/^\d+$/.test(raw) || n < COHORT.min || n > COHORT.max) throw new Error(`--cohort must be a whole number from ${COHORT.min} to ${COHORT.max}`)
      opts.cohort = n
      extra.add('reliability')
    } else if (flag === '--only') {
      const names = take().split(',').map(s => s.trim()).filter(Boolean)
      const unknown = names.filter(n => !SUITES.includes(n))
      if (!names.length || unknown.length) throw new Error(`--only takes suite names from: ${SUITES.join(', ')}` + (unknown.length ? ` (unknown: ${unknown.join(', ')})` : ''))
      opts.only = new Set(names)
    } else if (flag === '--wsl-distro') opts.wslDistro = take()
    else if (flag === '--rust-env') opts.rustEnv = take()
    else throw new Error(`unknown option ${argv[i]}`)
  }
  if (opts.only) {
    opts.suites = new Set(opts.only)
    // A cohort only makes sense for the reliability run.
    if (opts.cohort !== null) opts.suites.add('reliability')
  } else extra.forEach(s => opts.suites.add(s))
  if (opts.wslDistro !== null && !/^[A-Za-z0-9._-]{1,64}$/.test(opts.wslDistro)) throw new Error('--wsl-distro takes a distribution name such as Ubuntu')
  opts.suites = SUITES.filter(s => opts.suites.has(s))
  return opts
}

/** Reads the closing counters of a TAP stream from `node --test --test-reporter=tap`. */
export function parseTap(text) {
  const counts = {}
  for (const name of ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) {
    const all = [...String(text).matchAll(new RegExp(`^# ${name} (\\d+)\\s*$`, 'gm'))]
    if (!all.length) return null
    counts[name] = Number(all.at(-1)[1])
  }
  counts.failures = [...String(text).matchAll(/^not ok \d+ - (.*)$/gm)].map(m => m[1].trim())
  return counts
}

/** Status of the unit suite from its exit code and TAP counters. */
export function unitStatus(code, tap) {
  if (!tap) return { status: STATUS.fail, reason: `the test runner exited with code ${code} and printed no TAP summary` }
  const { tests, pass, fail, cancelled, skipped, todo, failures } = tap
  const extra = [skipped && `${skipped} skipped`, todo && `${todo} todo`].filter(Boolean).join(', ')
  if (fail || cancelled) {
    const names = failures.slice(0, 3).join('; ') + (failures.length > 3 ? `; and ${failures.length - 3} more` : '')
    return { status: STATUS.fail, reason: `${fail} failed and ${cancelled} cancelled of ${tests} tests` + (names ? `: ${names}` : '') }
  }
  if (tests === 0) return { status: STATUS.fail, reason: 'no tests ran' }
  if (code !== 0) return { status: STATUS.fail, reason: `the test runner exited with code ${code} although no test failed` }
  return { status: STATUS.pass, reason: `${pass} of ${tests} tests passed` + (extra ? ` (${extra})` : '') }
}

/** Reads the `PASSED  n passed, m failed in s s` line that experiment.mjs and reliability.mjs print. */
export function parseSteps(text) {
  const all = [...String(text).matchAll(/^(PASSED|FAILED)\s+(\d+) passed, (\d+) failed in ([\d.]+) s\s*$/gm)]
  if (!all.length) return null
  const [, verdict, passed, failed, seconds] = all.at(-1)
  const firstFail = String(text).match(/^(?:FAIL|REFUSED)\s+(.*)$/m)?.[1]?.trim()
  return { verdict, passed: Number(passed), failed: Number(failed), seconds: Number(seconds), firstFail }
}

export function stepStatus(code, steps) {
  if (!steps) return { status: STATUS.fail, reason: `exited with code ${code} and printed no summary line` }
  if (steps.verdict === 'PASSED' && steps.failed === 0 && steps.passed > 0 && code === 0) {
    return { status: STATUS.pass, reason: `${steps.passed} of ${steps.passed} steps passed` }
  }
  return { status: STATUS.fail, reason: `${steps.failed} of ${steps.passed + steps.failed} steps failed` + (steps.firstFail ? `, first: ${steps.firstFail}` : '') + (code ? ` (exit code ${code})` : '') }
}

/** Status of the offline record check from chain.mjs output and exit code. */
export function chainStatus(code, text) {
  const result = String(text).match(/^Result: ([A-Z]+)\./m)?.[1]
  const passes = (String(text).match(/^\s+PASS\s/gm) ?? []).length
  const fails = (String(text).match(/^\s+FAIL\s/gm) ?? []).length
  if (code === 0 && result === 'OFFLINE' && passes > 0 && fails === 0) {
    return { status: STATUS.pass, reason: `the two evidence files are consistent (${passes} of ${passes} checks); the chain was not queried` }
  }
  return { status: STATUS.fail, reason: `chain.mjs reported ${result ?? 'no result'} with exit code ${code} (${fails} failed checks)` }
}

/** Sums `test result:` lines from cargo test. */
export function parseCargo(text) {
  const all = [...String(text).matchAll(/^test result: (ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored/gm)]
  if (!all.length) return null
  return all.reduce((sum, m) => ({ ok: sum.ok && m[1] === 'ok', passed: sum.passed + Number(m[2]), failed: sum.failed + Number(m[3]), ignored: sum.ignored + Number(m[4]), binaries: sum.binaries + 1 }),
    { ok: true, passed: 0, failed: 0, ignored: 0, binaries: 0 })
}

// Missing tools, crates or a linker mean the Rust tests could not run here, which is not a test failure.
const CARGO_SETUP = [
  [/--offline|offline mode|failed to download|no matching package named|failed to get .* as a dependency|failed to load source for dependency/i, 'the locked crates are not in the local cargo cache; run `cargo fetch --locked` in tools/taz once with network access'],
  [/linker `?[^`\s]+`? not found|failed to find tool|error: could not compile .* due to .*linker|could not execute process `cc|is `cc` not installed/i, 'no working C compiler or linker for cargo; install one or point CC at it with --rust-env'],
  [/no override and no default toolchain|toolchain .* is not installed|rustup could not choose a version/i, 'no Rust toolchain is installed for cargo'],
]

export function rustStatus(code, text) {
  const result = parseCargo(text)
  if (result && result.ok && result.failed === 0 && code === 0 && result.passed > 0) {
    return { status: STATUS.pass, reason: `${result.passed} of ${result.passed} tests passed in ${result.binaries} test binar${result.binaries === 1 ? 'y' : 'ies'}` + (result.ignored ? `, ${result.ignored} ignored` : '') }
  }
  if (result && result.failed) return { status: STATUS.fail, reason: `${result.failed} of ${result.passed + result.failed} Rust tests failed` }
  if (!result) {
    for (const [pattern, reason] of CARGO_SETUP) if (pattern.test(text)) return { status: STATUS.unavailable, reason }
    return { status: STATUS.fail, reason: `cargo exited with code ${code} before any test result (build error)` }
  }
  return { status: STATUS.fail, reason: `cargo exited with code ${code}` }
}

/** Exit code for a finished run: only the suites that were selected count. */
export function aggregate(results, { interrupted = false } = {}) {
  const selected = results.filter(r => r.selected)
  const count = s => selected.filter(r => r.status === s).length
  const counts = { pass: count(STATUS.pass), fail: count(STATUS.fail), unavailable: count(STATUS.unavailable), skipped: count(STATUS.skipped) }
  let exitCode
  if (interrupted) exitCode = EXIT.interrupted
  else if (counts.fail) exitCode = EXIT.failed
  else if (counts.unavailable || counts.skipped || !selected.length) exitCode = EXIT.unavailable
  else exitCode = EXIT.passed
  return { exitCode, counts }
}

/** C:\path or C:/path to /mnt/c/path for WSL. */
export function wslPath(path) {
  return String(path).replace(/^([A-Za-z]):[\\/]/, (_, d) => `/mnt/${d.toLowerCase()}/`).replaceAll('\\', '/')
}

export function lastLines(text, n = 8) {
  return redactPatterns(String(text).replace(/\r/g, '').replace(/\u0000/g, '')).split('\n').map(l => l.trimEnd()).filter(Boolean).slice(-n)
}

/** For TAP, the first failing test's diagnostic block; otherwise the last lines. Always masked. */
export function failureExcerpt(text, n = 8) {
  const lines = String(text).replace(/\r/g, '').split('\n')
  const first = lines.findIndex(l => /^not ok \d+ - /.test(l))
  if (first === -1) return lastLines(text, n)
  const block = []
  for (const line of lines.slice(first, first + 40)) {
    if (block.length && /^\s+(stack:|\.\.\.$)|^(ok|not ok) \d+/.test(line)) break
    if (!/^\s+(---|duration_ms:|type:)/.test(line)) block.push(line)
  }
  return lastLines(block.join('\n'), block.length).slice(0, n)
}

// ---------- process handling ----------

const active = new Set()
let interrupted = false

function childEnv(tempDir) {
  const env = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('UNPAIRED_') || key === 'NODE_TEST_CONTEXT' || key === 'FORCE_COLOR') continue
    env[key] = value
  }
  return { ...env, TEMP: tempDir, TMP: tempDir, TMPDIR: tempDir, NO_COLOR: '1' }
}

function run(command, args, { cwd = root, env, timeoutMs }) {
  return new Promise(done => {
    let out = ''
    let timedOut = false
    let child
    try {
      child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      return done({ code: null, out, error })
    }
    active.add(child)
    const keep = chunk => { out += chunk; if (out.length > MAX_CAPTURE) out = out.slice(-MAX_CAPTURE) }
    child.stdout.setEncoding('utf8').on('data', keep)
    child.stderr.setEncoding('utf8').on('data', keep)
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, timeoutMs)
    child.once('error', error => { clearTimeout(timer); active.delete(child); done({ code: null, out, error }) })
    child.once('close', (code, signal) => { clearTimeout(timer); active.delete(child); done({ code, signal, out, timedOut }) })
  })
}

function onSignal(signal) {
  if (interrupted) { for (const c of active) c.kill('SIGKILL'); return }
  interrupted = true
  console.log(`\nInterrupted. Waiting up to ${GRACE_MS / 1000} s for the running suite to stop its own server and remove its temporary folder.`)
  // A terminal Ctrl+C already reaches the children; forward only signals sent to this process alone.
  if (signal !== 'SIGINT' && process.platform !== 'win32') for (const c of active) c.kill('SIGINT')
  setTimeout(() => { for (const c of active) c.kill('SIGKILL') }, GRACE_MS).unref()
}

// ---------- suites ----------

function nodeVersionOk() {
  const [major, minor] = process.versions.node.split('.').map(Number)
  return major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1])
}

function missingDependencies() {
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    return Object.keys(pkg.dependencies ?? {}).filter(name => !existsSync(join(root, 'node_modules', ...name.split('/'), 'package.json')))
  } catch { return ['(package.json unreadable)'] }
}

function prerequisites() {
  if (!nodeVersionOk()) return `Node ${MIN_NODE.join('.')} or newer is required (found ${process.versions.node})`
  const missing = missingDependencies()
  if (missing.length) return `dependencies are not installed (${missing.length} missing, e.g. ${missing[0]}); run \`npm ci\` first`
  return null
}

async function nodeSuite(name, args, context, judge) {
  const blocked = name === 'chain-offline' ? (nodeVersionOk() ? null : prerequisites()) : context.prereq
  if (blocked) return { status: STATUS.unavailable, reason: blocked }
  const result = await run(process.execPath, args, { env: context.env, timeoutMs: TIMEOUTS[name] })
  if (result.error) return { status: STATUS.unavailable, reason: `could not start node: ${result.error.code ?? result.error.message}` }
  if (result.timedOut) return { status: STATUS.fail, reason: `did not finish within ${TIMEOUTS[name] / 60e3} min and was stopped`, out: result.out }
  return { ...judge(result.code, result.out), out: result.out }
}

async function rustSuite(opts, context) {
  const taz = join(root, 'tools', 'taz')
  if (!existsSync(join(taz, 'Cargo.toml'))) return { status: STATUS.unavailable, reason: 'tools/taz/Cargo.toml is missing from this checkout' }
  const envFile = opts.rustEnv ? (isAbsolute(opts.rustEnv) ? opts.rustEnv : resolve(process.cwd(), opts.rustEnv)) : ''
  if (envFile && !existsSync(envFile)) return { status: STATUS.unavailable, reason: `--rust-env file not found: ${opts.rustEnv}` }
  const windows = process.platform === 'win32'
  // $1 is the optional environment file; ~/.cargo/bin is where rustup installs by default.
  const prelude = 'if [ -n "$1" ]; then . "$1" || exit 97; fi; PATH="$PATH:$HOME/.cargo/bin"; export PATH; '
  const where = windows ? (opts.wslDistro ? `WSL distribution ${opts.wslDistro}` : 'the default WSL distribution') : 'this machine'
  const command = windows ? 'wsl.exe' : 'sh'
  const prefix = (cwd) => windows ? [...(opts.wslDistro ? ['-d', opts.wslDistro] : []), ...(cwd ? ['--cd', wslPath(cwd)] : []), '--exec', 'sh'] : []
  const fileArg = envFile ? (windows ? wslPath(envFile) : envFile) : ''

  const probe = await run(command, [...prefix(null), '-c', prelude + 'command -v cargo', 'sh', fileArg], { env: context.env, timeoutMs: 120e3, cwd: taz })
  if (probe.error) {
    return { status: STATUS.unavailable, reason: windows
      ? `wsl.exe could not be started (${probe.error.code ?? probe.error.message}); taz is a Linux program, so on Windows its tests run in WSL`
      : `sh could not be started (${probe.error.code ?? probe.error.message})` }
  }
  if (probe.code === 97) return { status: STATUS.unavailable, reason: `the --rust-env file failed when sourced in ${where}` }
  if (probe.code !== 0 || !/cargo/.test(probe.out)) {
    const hint = windows ? 'name a distribution with --wsl-distro (see `wsl.exe -l -v`) and, if cargo is not on its PATH, give --rust-env FILE' : 'install Rust (rustup) or give --rust-env FILE'
    return { status: STATUS.unavailable, reason: probe.timedOut ? `${where} did not answer within 2 min` : `cargo was not found in ${where}; ${hint}` }
  }
  const result = await run(command, [...prefix(taz), '-c', prelude + 'exec ' + CARGO_ARGS, 'sh', fileArg], { env: context.env, timeoutMs: TIMEOUTS.rust, cwd: taz })
  if (result.error) return { status: STATUS.unavailable, reason: `could not start cargo: ${result.error.code ?? result.error.message}` }
  if (result.timedOut) return { status: STATUS.fail, reason: `cargo did not finish within ${TIMEOUTS.rust / 60e3} min and was stopped`, out: result.out }
  return { ...rustStatus(result.code, result.out), out: result.out, where }
}

const descriptions = {
  unit: 'node --test test/*.test.mjs',
  experiment: 'node tools/verify/experiment.mjs',
  'chain-offline': 'node tools/verify/chain.mjs',
  reliability: 'node tools/verify/reliability.mjs',
  rust: `${CARGO_ARGS} (tools/taz)`,
}

const skippedReason = {
  unit: 'not selected', experiment: 'not selected', 'chain-offline': 'not selected',
  reliability: 'not selected; add --reliability or --cohort N',
  rust: 'not selected; add --rust',
}

// What a passed suite establishes. Only passed suites are listed under group 1.
const establishes = {
  unit: r => `The Node test suite (${r.files} files in test/) passed: ${r.reason}. It covers the server roles and HTTP boundary, blind tickets, publication and drafts, payments and the wallet adapter with stand-in signers, durability and migration, and the evidence-file checker with a stand-in verifier.`,
  experiment: r => `One complete sandbox study over HTTP (${r.reason}): Research and Treasury stay on separate origins, reused invitations and tickets are refused, exactly two rewards are paid, and neither export nor stored file holds the other side's values.`,
  'chain-offline': () => 'The two evidence files are consistent with each other and with the verifier (network, NU8 branch, endpoint, transaction ID format, heights). This reads files only; it says nothing about the chain.',
  reliability: r => `Concurrent claims, hard kills and restarts with a synthetic cohort${r.cohort ? ' of ' + r.cohort : ''} (${r.reason}): no ticket paid twice, the budget is conserved, and the stored ledger and sandbox wallet agree row for row.`,
  rust: r => `The Rust client's tests in ${r.where} (${r.reason}): wallet input checks, an offline Ironwood payment round trip, and verify-public on the real public transaction bytes and against a simulated honest or dishonest server.`,
}

// ---------- summary ----------

function readJson(rel) {
  try { return JSON.parse(readFileSync(join(root, rel), 'utf8')) } catch { return undefined }
}

function recordedLiveRun() {
  try {
    const text = readFileSync(join(root, 'tools/verify/chain.md'), 'utf8')
    const section = text.split(/^## Observed live run\s*$/m)[1]?.split(/^## /m)[0] ?? ''
    const when = section.match(/on (\d{4}-\d{2}-\d{2}) at ([\d:]+ UTC)/)
    const where = section.match(/against `([^`]+)`/)
    const result = section.match(/The result was `([A-Z]+)`, exit code (\d+)/)
    if (when && result) return `Last recorded live result in tools/verify/chain.md: ${result[1]} (exit code ${result[2]}) on ${when[1]} at ${when[2]}${where ? ' against ' + where[1] : ''}. That is a record of an earlier run; this command did not repeat it.`
  } catch {}
  return 'No recorded live result could be read from tools/verify/chain.md; see that file.'
}

const yesNo = v => v === true ? 'yes' : v === false ? 'no' : 'not recorded'
const zats = v => Number.isSafeInteger(v) ? `${v} zats` : 'not recorded'

function receiverObservations() {
  const lines = []
  const standalone = readJson('docs/testnet-evidence.json')
  const application = readJson('docs/application-evidence.json')
  if (standalone) {
    lines.push(`  ${standalone.scope ?? 'Standalone trial'} (docs/testnet-evidence.json):`)
    lines.push(`    recorded payment ${zats(standalone.payment?.zats)}, receiver memo matched: ${yesNo(standalone.payment?.receiverMemoMatched)}, memo digest recorded: ${standalone.payment?.memoSha256Utf8 ? 'yes' : 'no'}`)
  } else lines.push('  docs/testnet-evidence.json could not be read.')
  if (application) {
    lines.push(`  ${application.scope ?? 'Application trial'} (docs/application-evidence.json):`)
    lines.push(`    recorded payment ${zats(application.amountZats)}, receiver memo matched: ${yesNo(application.receiverMemoMatched)}, acknowledged in the app: ${yesNo(application.acknowledged)}`)
  } else lines.push('  docs/application-evidence.json could not be read.')
  return lines
}

function environment() {
  const cpu = cpus()[0]?.model?.trim()
  return `${type()} ${release()} ${arch()}, Node ${process.versions.node}, ${availableParallelism()} logical CPUs${cpu ? ' (' + cpu + ')' : ''}, ${Math.round(totalmem() / 2 ** 30)} GB memory`
}

const pad = (s, n) => String(s).padEnd(n)
const secs = ms => (ms / 1000).toFixed(1) + ' s'

function summary(results, outcome, totalMs) {
  const out = []
  out.push('', 'Result')
  for (const r of results) out.push(`  ${pad(r.status, 12)} ${pad(r.name, 14)} ${r.reason}${r.ms !== undefined ? '  ' + secs(r.ms) : ''}`)

  out.push('', '1. Checked here on this machine (local behaviour)')
  const passed = results.filter(r => r.status === STATUS.pass)
  if (passed.length) for (const r of passed) out.push(`  - ${establishes[r.name](r)}`)
  else out.push('  Nothing passed in this run.')
  const notPassed = results.filter(r => r.selected && r.status !== STATUS.pass)
  if (notPassed.length) out.push(`  Not established in this run: ${notPassed.map(r => `${r.name} (${r.status})`).join(', ')}.`)
  out.push(`  Machine-specific: ${environment()}. Durations: ${results.filter(r => r.ms !== undefined).map(r => `${r.name} ${secs(r.ms)}`).join(', ')}; total ${secs(totalMs)}. They vary between machines and runs and are never part of pass or fail.`)

  out.push('', '2. Checkable against a public node (opt-in, not run by this command)')
  out.push(`  Command: ${LIVE_COMMAND}   (on Windows add --distro NAME; it needs the taz binary, see tools/verify/chain.md)`)
  out.push('  It asks the public lightwalletd service testnet.fastz.cash:443 whether each recorded block lists the recorded transaction, at the recorded height,')
  out.push('  and recomputes both transaction IDs from the public bytes (NU8 branch, fully shielded shape, expiry, public fee). It trusts that one server.')
  out.push(`  ${recordedLiveRun()}`)

  out.push('', '3. Observed only by the controlled receiver (cannot be checked publicly)')
  out.push('  These are historical observations from two disposable testnet profiles owned by the trial operator, quoted from the evidence files.')
  out.push('  Shielded amounts, memo decryption and acknowledgement are not public, so neither this command nor the live check can confirm them.')
  out.push(...receiverObservations())

  out.push('', 'Not verified by any of the above')
  out.push('  - cryptographic unlinkability (it rests on the RFC 9474 blind signature scheme; the checks only show that known values do not cross sides)')
  out.push('  - correlation through metadata, timing or free text')
  out.push('  - a dishonest or compromised lightwalletd server')
  out.push('  - consensus rules, proof-of-work, zero-knowledge proofs and signatures')
  out.push('  - real wallet expiry and mempool behaviour beyond the two recorded payments')
  out.push('  - a study with real participants, and an independent security audit')

  const { exitCode, counts } = outcome
  const meaning = {
    0: 'every selected suite passed',
    1: 'at least one selected suite failed',
    2: 'no suite failed, but at least one could not run here',
    130: 'interrupted before the run finished',
  }[exitCode]
  out.push('', `Exit code ${exitCode}: ${meaning} (${counts.pass} passed, ${counts.fail} failed, ${counts.unavailable} unavailable, ${counts.skipped} not run).`)
  return out
}

// ---------- main ----------

export async function main(argv = process.argv.slice(2)) {
  let opts
  try { opts = parseArgs(argv) } catch (error) {
    console.log(`Usage error: ${error.message}.\n\n${usage}`)
    return EXIT.usage
  }
  if (opts.help) { console.log(usage); return EXIT.passed }

  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)
  if (process.platform === 'win32') process.on('SIGBREAK', onSignal)

  const tempDir = mkdtempSync(join(tmpdir(), 'unpaired-check-'))
  const context = { env: childEnv(tempDir), prereq: prerequisites() }
  const started = performance.now()
  console.log('Unpaired local verification (no wallet, credentials, external service or real funds)')
  console.log(`Suites: ${opts.suites.join(', ')}` + (opts.suites.length < SUITES.length ? `   (also available: ${SUITES.filter(s => !opts.suites.includes(s)).join(', ')}; see --help)` : ''))
  if (context.prereq) console.log(`Note: ${context.prereq}. Suites that need them are marked UNAVAILABLE.`)
  console.log('')

  const results = []
  for (const name of SUITES) {
    const selected = opts.suites.includes(name)
    if (!selected || interrupted) {
      results.push({ name, selected, status: STATUS.skipped, reason: selected ? 'not run: interrupted' : skippedReason[name] })
      continue
    }
    console.log(`${pad('RUN', 12)} ${pad(name, 14)} ${descriptions[name]}${name === 'reliability' && opts.cohort ? ' --cohort ' + opts.cohort : ''}`)
    const t0 = performance.now()
    let r
    if (name === 'unit') r = await nodeSuite(name, ['--test', '--test-reporter=tap', 'test/*.test.mjs'], context, (code, out) => unitStatus(code, parseTap(out)))
    else if (name === 'experiment') r = await nodeSuite(name, ['tools/verify/experiment.mjs'], context, (code, out) => stepStatus(code, parseSteps(out)))
    else if (name === 'chain-offline') r = await nodeSuite(name, ['tools/verify/chain.mjs'], context, chainStatus)
    else if (name === 'reliability') r = await nodeSuite(name, ['tools/verify/reliability.mjs', ...(opts.cohort ? ['--cohort', String(opts.cohort)] : [])], context, (code, out) => stepStatus(code, parseSteps(out)))
    else r = await rustSuite(opts, context)
    const ms = performance.now() - t0
    if (interrupted) r = { status: STATUS.skipped, reason: `not finished: interrupted after ${secs(ms)}` }
    const entry = { name, selected, ...r, reason: redactPatterns(r.reason), ms, cohort: opts.cohort }
    if (name === 'unit') entry.files = readdirSync(join(root, 'test')).filter(f => f.endsWith('.test.mjs')).length
    delete entry.out
    results.push(entry)
    console.log(`${pad(entry.status, 12)} ${pad(name, 14)} ${entry.reason}  ${secs(ms)}`)
    if (entry.status === STATUS.fail && r.out) {
      console.log('      excerpt of its output (masked):')
      for (const line of failureExcerpt(r.out)) console.log('      | ' + line)
    }
  }

  const removed = await removeDir(tempDir)
  const outcome = aggregate(results, { interrupted })
  for (const line of summary(results, outcome, performance.now() - started)) console.log(line)
  if (!removed) console.log(`Note: the temporary folder ${tempDir} could not be removed.`)
  return outcome.exitCode
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = await main()
}
