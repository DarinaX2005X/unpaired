// A participant starts this once, in their own trusted TAZ directory. No
// request invokes a process, chooses a profile or provides a wallet argument.
import {execFileSync} from 'node:child_process'
import {randomInt, timingSafeEqual} from 'node:crypto'
import {createServer} from 'node:http'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'

const local = '127.0.0.1'
const treasury = 'http://127.0.0.1:4332'
const check = 'http://127.0.0.1:4322'
const lifetime = 180_000

function readAddress(exec, directory) {
  const argv = ['./taz', 'receiver', 'address']
  if (process.platform === 'win32') {
    argv.unshift(join(process.env.SystemRoot, 'System32', 'wsl.exe'), '-d', 'Ubuntu', '--cd', directory ?? process.cwd(), '--exec')
  }
  const raw = exec(argv[0], argv.slice(1), {
    stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 15_000, maxBuffer: 4096, windowsHide: true,
  })
  const data = JSON.parse(raw)
  // TAZ checks the receiver against its key. Keep accidental diagnostics and
  // any unrelated JSON fields out of the terminal and the HTTP response.
  if (!data || Object.keys(data).length !== 1 || typeof data.address !== 'string' ||
      !/^utest1[02-9ac-hj-np-z]{20,2042}$/.test(data.address)) throw Error('Invalid receiver.')
  return data.address
}

// Tests supply a stand-in executable and ask the OS for an unused loopback port.
export async function connect(args, {exec = execFileSync, port = 4387, ttl = lifetime, display = console.log} = {}) {
  const {values} = parseArgs({args, options: {origin: {type: 'string'}, 'wsl-dir': {type: 'string'}}})
  const origin = values.origin ?? treasury
  if (![treasury, check, 'http://localhost:4332'].includes(origin)) throw Error('Unsupported origin.')
  const directory = values['wsl-dir']
  if (directory !== undefined && (process.platform !== 'win32' || !directory.startsWith('/'))) {
    throw Error('Expected an absolute WSL path on Windows.')
  }
  const address = readAddress(exec, directory)
  const code = randomInt(100_000_000).toString().padStart(8, '0')
  let timer, expires, host, finished = false, attempts = 0
  const stop = () => {
    if (finished) return
    finished = true
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
  }
  const server = createServer({maxHeaderSize: 8192}, (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Connection', 'close')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const deny = () => res.writeHead(403).end()
    const only = (name, value) => req.headersDistinct[name]?.length === 1 && req.headers[name] === value
    if (finished || req.url !== '/receive' || !only('host', host) || !only('origin', origin) ||
        req.headers.cookie !== undefined || req.headers.authorization !== undefined) return deny()
    res.setHeader('Access-Control-Allow-Origin', origin)
    if (req.method === 'OPTIONS') {
      if (!only('access-control-request-method', 'POST') ||
          !only('access-control-request-headers', 'content-type')) return deny()
      return res.writeHead(204, {
        'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type',
      }).end()
    }
    if (req.method !== 'POST' || !only('content-type', 'application/json') ||
        req.headers['content-encoding'] !== undefined || !(Number(req.headers['content-length']) <= 128)) return deny()
    let body = ''
    req.setEncoding('latin1')
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      if (finished || attempts >= 5 || Date.now() >= expires) return deny()
      attempts++
      // Only a single field, including on the wire. Reject duplicate keys.
      const match = /^[ \t\n\r]*\{[ \t\n\r]*"code"[ \t\n\r]*:[ \t\n\r]*"(\d{8})"[ \t\n\r]*\}[ \t\n\r]*$/.exec(body)
      const valid = match && timingSafeEqual(Buffer.from(match[1]), Buffer.from(code))
      if (valid || attempts === 5) {
        // Invalidate before replying, including for requests already in flight.
        attempts = 5
        res.once('close', stop)
      }
      if (!valid) return deny()
      res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify({address}))
    })
  })
  server.setTimeout(5000, socket => socket.destroy())
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, local, resolve)
  })
  host = local + ':' + server.address().port
  const delay = Math.min(ttl, lifetime)
  expires = Date.now() + delay
  timer = setTimeout(stop, delay)
  display('Use only in Treasury at ' + origin + ' within 3 minutes. Check the full address before claiming.')
  display('Compare this address: ' + address)
  display('Pairing code: ' + code)
  return {server, stop}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  connect(process.argv.slice(2)).catch(() => {
    console.error('Could not start pairing. Check the origin, local receiver profile and port 4387.')
    process.exitCode = 1
  })
}
