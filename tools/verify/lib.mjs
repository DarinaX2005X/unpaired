// Shared helpers for the verification scripts in this folder.
// They start their own sandbox server on fresh loopback ports with a temporary
// data store and talk to it only over HTTP, the way the browser does.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../../', import.meta.url))
// The owner's running demo listens here. Never start on or talk to these ports.
export const reserved = new Set([4321, 4322])
export const secret = () => randomBytes(32).toString('base64url')
export const marker = () => 'zq' + randomBytes(9).toString('hex')
export const b64sha = s => createHash('sha256').update(s).digest('base64url')
export const hexsha = s => createHash('sha256').update(s).digest('hex')

// Every sensitive value is registered here so that no output line can echo it.
const sensitive = new Set()
export const keep = (...values) => { for (const v of values) if (typeof v === 'string' && v.length >= 8) sensitive.add(v); return values[0] }
export function redact(text) {
  let out = String(text)
  for (const value of sensitive) out = out.split(value).join('[redacted]')
  return out
}

// Pattern-based masking for text from another process, whose secret values this
// process never saw. It errs on the side of hiding: query and fragment values,
// bearer tokens, shielded addresses and any long token-like run that contains a
// digit (base64url secrets, hex digests, random temp folder names) are masked.
export function redactPatterns(text) {
  return redact(text)
    .replace(/([?#&][^\s=&#?]{1,40}=)[^\s&#]+/g, '$1[redacted]')
    .replace(/#[A-Za-z0-9_~.%-]{16,}/g, '#[redacted]')
    .replace(/\b(bearer\s+|(?:token|secret|key|pass(?:word)?)\s*[:=]\s*)['"]?[^\s'",;]{8,}/gi, '$1[redacted]')
    .replace(/\b(?:utest|uregtest|ztestsapling|zregtestsapling|zs|tm|u)1[0-9a-z]{20,}\b/g, '[redacted address]')
    .replace(/[A-Za-z0-9_-]{20,}/g, run => /\d/.test(run) || run.length >= 40 ? '[redacted]' : run)
}

export class Check extends Error {}
export function expect(condition, reason) {
  if (!condition) throw new Check(reason)
}

// A refusal stops the run before it can touch anything that is not its own.
export class Refusal extends Error {}
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]'])
export function localTarget(origin) {
  const url = URL.parse(origin)
  if (!url || url.protocol !== 'http:' || !loopback.has(url.hostname))
    throw new Refusal('Refusing ' + (url?.origin ?? 'an invalid address') + ': only plain HTTP to a loopback sandbox server started by this script may be used.')
  if (reserved.has(Number(url.port)))
    throw new Refusal('Refusing port ' + url.port + ': 4321 and 4322 belong to the running demo.')
  return url.origin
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

export async function portPair() {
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

// Pass ports to restart on the same addresses; otherwise two fresh ones are chosen.
export async function launch(dir, ports) {
  const [researchPort, treasuryPort] = ports ?? await portPair()
  if (reserved.has(researchPort) || reserved.has(treasuryPort)) throw new Refusal('Refusing to start on 4321 or 4322.')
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

export async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const exited = once(child, 'exit')
  child.kill()
  let timer
  const timeout = new Promise(resolve => { timer = setTimeout(resolve, 5000, 'timeout') })
  const outcome = await Promise.race([exited, timeout])
  clearTimeout(timer)
  if (outcome === 'timeout') { child.kill('SIGKILL'); await exited }
}

// Immediate termination: no shutdown handler runs and open requests are cut off.
export async function kill(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  const exited = once(child, 'exit')
  child.kill('SIGKILL')
  await exited
}

export async function removeDir(dir) {
  for (let attempt = 0; attempt < 20; attempt++) {
    try { rmSync(dir, {recursive: true, force: true}); return true } catch { await new Promise(r => setTimeout(r, 150)) }
  }
  return false
}

// ---------- browser-like HTTP client ----------

export function client(target) {
  const origin = localTarget(target)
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

export async function ok(call, verb, body) {
  const result = await call(verb, body)
  expect(result.status === 200, verb + ' returned ' + result.status + ' ' + (result.code ?? ''))
  return result.data
}

export async function rejected(call, verb, body, status, code) {
  const result = await call(verb, body)
  expect(result.status === status && result.code === code,
    verb + ' expected ' + status + ' ' + code + ', got ' + result.status + ' ' + (result.code ?? ''))
}

// ---------- step runner ----------

export function runner() {
  const results = []
  async function step(name, fn) {
    const started = performance.now()
    try {
      const note = await fn()
      const ms = Math.round(performance.now() - started)
      results.push(true)
      console.log('PASS  ' + name + (note ? '  (' + note + ')' : '') + '  ' + ms + ' ms')
      return ms
    } catch (error) {
      results.push(false)
      const reason = error instanceof Check || error instanceof Refusal ? error.message : 'unexpected error: ' + (error?.message ?? error)
      console.log('FAIL  ' + name + '  ' + redact(reason))
      throw Object.assign(new Error('stop'), {stop: true})
    }
  }
  return {results, step}
}
