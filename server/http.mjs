import { createServer as httpServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

const maxBytes = 160 * 1024
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy': [
    "default-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
    "script-src 'self'", "style-src 'self' 'unsafe-inline'", "font-src 'self'",
    "img-src 'self' data:", "connect-src 'self'", "worker-src 'none'",
  ].join('; '),
}

const routes = {
  research: {
    public: {
      enter: ['token'], submit: ['token', 'answers', 'request', 'returnKey'],
      conversation: ['returnKey'], respond: ['returnKey', 'text?', 'declined?', 'after?'],
    },
    admin: {
      studies: [], publish: ['setup', 'requestId?'], close: ['id'], invite: ['id', 'hashes'],
      results: ['id'], followup: ['id', 'threadId', 'text', 'decision?', 'question?'], report: ['id'],
      saveFinding: ['id', 'finding', 'revision?'], addressFinding: ['id', 'findingId', 'changeNote'],
      checkFinding: ['id', 'findingId', 'roundId', 'outcome', 'count?', 'total?', 'review?'],
      removeFinding: ['id', 'findingId'], compareRounds: ['id'],
    },
  },
  treasury: {
    public: {
      inspect: ['pass'], redeem: ['pass', 'address', 'receiptKey'],
      receipt: ['receiptKey'], acknowledge: ['receiptKey', 'phrase'],
    },
    admin: { treasury: [], approve: ['id'], reconcile: ['id'], finance: ['id'] },
  },
}

function matchesSecret(req, secret) {
  if (typeof secret !== 'string' || !secret.trim() || req.headersDistinct.authorization?.length !== 1) return false
  const expected = Buffer.from('Bearer ' + secret)
  const supplied = Buffer.from(req.headers.authorization)
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

function json(res, status, data) {
  const encoded = JSON.stringify(data)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(encoded)
}

function fail(res, status, code, error) {
  json(res, status, { code, error })
}

function notFound(res) {
  fail(res, 404, 'NOT_FOUND', 'This endpoint is unavailable.')
}

const mime = new Map(Object.entries({
  '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.avif': 'image/avif',
}))

async function serveStatic(res, dir, url) {
  if (!dir || !(url === '/' || url === '/favicon.svg' || /^\/assets\/[\w-]+[\w.-]*$/.test(url))) return notFound(res)
  const type = url === '/' ? 'text/html; charset=utf-8' : mime.get(extname(url))
  if (!type) return notFound(res)
  const path = join(dir, url === '/' ? 'index.html' : url.slice(1))
  const file = await readFile(path).catch(() => null)
  if (!file) return notFound(res)
  res.writeHead(200, { 'Content-Type': type })
  res.end(file)
}

function tooLarge(res) {
  res.setHeader('Connection', 'close')
  fail(res, 413, 'TOO_LARGE', 'The request exceeds 160 KiB.')
}

async function bodyOf(req, res, fields, optional) {
  if (req.headersDistinct['content-type']?.length !== 1 ||
      !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']) ||
      req.headers['content-encoding'] !== undefined) {
    return fail(res, 415, 'JSON_REQUIRED', 'Send uncompressed JSON with Content-Type application/json.')
  }
  if (Number(req.headers['content-length']) > maxBytes) return tooLarge(res)
  const chunks = []
  let bytes = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > maxBytes) return tooLarge(res)
    chunks.push(chunk)
  }
  let body
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    return fail(res, 400, 'BAD_INPUT', 'The request contains invalid JSON.')
  }
  // A trailing ? marks a field that older clients may omit.
  const names = fields.map(field => field.replace(/\?$/, ''))
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !names.includes(key))) {
    return fail(res, 400, 'BAD_INPUT', 'Send a JSON object with only the expected fields.')
  }
  const missing = fields.find(key => !key.endsWith('?') && !Object.hasOwn(body, key))
  if (!optional && missing) return fail(res, 400, 'BAD_INPUT', 'Missing required field ' + missing + '.')
  return body
}

// Request headers never select a role, a scheme or an advertised URL.
export function validateOrigins(mode, researchUrl, treasuryUrl, requireHttps = false) {
  const urls = [researchUrl, treasuryUrl].map(value => {
    const url = typeof value === 'string' && URL.parse(value)
    if (!url || url.origin !== value) return null
    if (!requireHttps && url.protocol === 'http:' && (url.hostname === '127.0.0.1' ||
        (mode === 'testnet' && value === treasuryUrl && url.hostname === 'localhost' && url.port))) return url
    const labels = url.hostname.split('.')
    const dns = url.hostname.length <= 253 && labels.length >= 2 &&
      labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) &&
      /[a-z]/.test(labels.at(-1)) && labels.at(-1) !== 'localhost'
    return mode === 'testnet' && url.protocol === 'https:' && url.port !== '0' && dns ? url : null
  })
  const [research, treasury] = urls
  if (!research || !treasury || research.protocol !== treasury.protocol || researchUrl === treasuryUrl)
    throw Error('Use two distinct canonical HTTPS origins with DNS names for proxied testnet.')
  return {research, treasury}
}

export function createServer({ role, mode, researchUrl, treasuryUrl, handlers, adminToken, staticDir }) {
  if (!Object.hasOwn(routes, role) || !['sandbox', 'testnet'].includes(mode) || researchUrl === treasuryUrl) {
    throw new Error('Invalid role, mode or origin separation.')
  }
  const current = validateOrigins(mode, researchUrl, treasuryUrl)[role]
  // The one-shot, receive-only connector runs on the participant's machine.
  // No remote client or Research page can initiate this browser request.
  const receiverOrigin = mode === 'testnet' ? 'http://127.0.0.1:4332' : 'http://127.0.0.1:4322'
  const nativeAccess = current.origin === receiverOrigin || (mode === 'testnet' && current.origin === 'http://localhost:4332')
  const policy = role === 'treasury' && nativeAccess
    ? {...headers, 'Content-Security-Policy': headers['Content-Security-Policy']
        .replace("connect-src 'self'", "connect-src 'self' http://127.0.0.1:4387/receive")}
    : headers
  const publicRoutes = { env: [], evidence: [], ...routes[role].public }
  const adminRoutes = { ...routes[role].admin }
  if (mode === 'sandbox') {
    if (role === 'research') adminRoutes.sampleInvite = []
    else publicRoutes.demoWallet = ['receiptKey']
  }

  return httpServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    try {
      for (const [key, value] of Object.entries(policy)) res.setHeader(key, value)
      // Noir injects into localhost, not a numeric IP. The sandbox alias can
      // only display a wallet check. It has no API, study data or operator role.
      if (mode === 'sandbox' && role === 'treasury' && current.origin === receiverOrigin &&
          researchUrl === 'http://127.0.0.1:4321' && req.socket.remoteAddress === '127.0.0.1' &&
          req.headersDistinct.host?.length === 1 && req.headers.host === 'localhost:4322' &&
          ['GET','HEAD'].includes(req.method) && (req.url === '/wallet' || req.url.startsWith('/assets/'))) {
        res.setHeader('Content-Security-Policy', headers['Content-Security-Policy'].replace("connect-src 'self'", "connect-src 'none'"))
        return await serveStatic(res, staticDir, req.url === '/wallet' ? '/' : req.url)
      }
      if (req.socket.remoteAddress !== '127.0.0.1' ||
          req.headersDistinct.host?.length !== 1 || req.headers.host !== current.host) {
        return fail(res, 403, 'BAD_HOST', 'Use the configured service address.')
      }
      if (!req.url.startsWith('/api/')) {
        if (!['GET', 'HEAD'].includes(req.method)) return notFound(res)
        return await serveStatic(res, staticDir, req.url)
      }
      if (req.method !== 'POST') return fail(res, 405, 'POST_REQUIRED', 'Use POST for this request.')
      if (req.headersDistinct.origin?.length !== 1 || req.headers.origin !== current.origin ||
          (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) {
        return fail(res, 403, 'BAD_ORIGIN', 'Make this request from the same origin.')
      }
      const verb = req.url.slice(5)
      const restricted = Object.hasOwn(adminRoutes, verb)
      if (!restricted && !Object.hasOwn(publicRoutes, verb)) return notFound(res)
      const admin = mode === 'sandbox' || matchesSecret(req, adminToken)
      if (restricted && !admin) return fail(res, 403, 'FORBIDDEN', 'Operator access is required.')
      if (verb !== 'env' && (!Object.hasOwn(handlers, verb) || typeof handlers[verb] !== 'function')) return notFound(res)
      const fields = (restricted ? adminRoutes : publicRoutes)[verb]
      const body = await bodyOf(req, res, fields, verb === 'demoWallet')
      if (!body) return
      if (verb === 'env') return json(res, 200, { role, mode, researchUrl, treasuryUrl, admin })
      let result
      try {
        result = await handlers[verb](body)
      } catch (error) {
        // Only domain errors explicitly marked by our services carry public text.
        if (error instanceof Error && [400, 403, 404, 409, 422].includes(error.status) &&
            typeof error.code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(error.code) &&
            !(adminToken && (error.message.includes(adminToken) || error.code.includes(adminToken)))) {
          return fail(res, error.status, error.code, error.message)
        }
        throw error
      }
      json(res, 200, result)
    } catch {
      if (!res.headersSent && !res.destroyed) fail(res, 500, 'INTERNAL', 'The service could not complete this request.')
    }
  })
}
