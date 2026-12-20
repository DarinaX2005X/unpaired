import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from '../server/http.mjs'

const researchUrl = 'http://127.0.0.1:4321'
const treasuryUrl = 'http://127.0.0.1:4322'
const authorization = 'Bearer research-secret'
const echo = (...args) => args

async function start(t, role, handlers, options = {}) {
  const origin = role === 'research' ? researchUrl : treasuryUrl
  const server = createServer({
    role, researchUrl, treasuryUrl, handlers, mode: 'testnet', adminToken: role + '-secret', ...options,
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  return (verb, body = {}, headers = {}, method = 'POST') => new Promise((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port: server.address().port, method,
      path: verb.startsWith('/') ? verb : '/api/' + verb,
      headers: { host: new URL(origin).host, origin, 'content-type': 'application/json', ...headers },
    }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { text += chunk })
      res.on('end', () => resolve({
        status: res.statusCode, headers: res.headers, text,
        data: text && res.headers['content-type']?.startsWith('application/json') ? JSON.parse(text) : null,
      }))
      res.on('error', reject)
    })
    req.on('error', reject)
    if (Array.isArray(body)) {
      for (const chunk of body) req.write(chunk)
      req.end()
    } else req.end(method === 'POST' ? typeof body === 'string' ? body : JSON.stringify(body) : undefined)
  })
}

test('testnet operators need their own bearer credential on every call', async t => {
  const handlers = { studies: echo, treasury: echo, enter: echo, evidence: echo }
  const r = await start(t, 'research', handlers)
  const pay = await start(t, 'treasury', handlers)
  assert.deepEqual((await r('env')).data, { role: 'research', mode: 'testnet', researchUrl, treasuryUrl, admin: false })
  assert.equal((await r('env', {}, { authorization })).data.admin, true)
  assert.equal((await r('studies')).status, 403)
  assert.deepEqual((await r('studies', {}, { authorization })).data, [{}])
  assert.equal((await pay('treasury', {}, { authorization })).status, 403)
  assert.equal((await pay('treasury', {}, { authorization: 'Bearer treasury-secret' })).status, 200)
  assert.equal((await pay('enter', { token: 'abc' })).status, 404)
  assert.equal((await r('treasury', {}, { authorization })).status, 404)
  assert.deepEqual((await r('enter', { token: 'abc' })).data, [{ token: 'abc' }])
  assert.equal((await pay('evidence')).status, 200)
  const locked = await start(t, 'research', handlers, { adminToken: undefined })
  assert.equal((await locked('studies', {}, { authorization: 'Bearer undefined' })).status, 403)
})

test('sandbox enables operator access explicitly and only its own examples', async t => {
  const handlers = { sampleInvite: echo, demoWallet: echo, _publish: echo, _close: echo, _stats: echo, publish: echo }
  const r = await start(t, 'research', handlers, { mode: 'sandbox' })
  const pay = await start(t, 'treasury', handlers, { mode: 'sandbox' })
  assert.equal((await r('env')).data.admin, true)
  assert.equal((await r('sampleInvite')).status, 200)
  assert.equal((await pay('demoWallet')).status, 200)
  assert.deepEqual((await pay('demoWallet', { receiptKey: 'k' })).data, [{ receiptKey: 'k' }])
  assert.deepEqual((await r('publish', { setup: {} })).data, [{ setup: {} }])
  for (const verb of ['_publish', '_close', '_stats', 'constructor', '__proto__', 'demoWallet', 'env?key=123', 'evidence']) {
    assert.equal((await r(verb)).status, 404)
  }
  const liveR = await start(t, 'research', handlers)
  const liveT = await start(t, 'treasury', handlers)
  assert.equal((await liveR('sampleInvite', {}, { authorization })).status, 404)
  assert.equal((await liveT('demoWallet')).status, 404)
})

test('API rejects wrong origins, unsafe shapes and oversized bodies including chunked input', async t => {
  let calls = 0
  const r = await start(t, 'research', { enter: () => ++calls })
  for (const headers of [{ host: 'wrong.test' }, { origin: '' }, { origin: treasuryUrl }, { 'sec-fetch-site': 'same-site' }]) {
    assert.equal((await r('enter', { token: 'abc' }, headers)).status, 403)
  }
  assert.equal((await r('enter', {}, {}, 'OPTIONS')).status, 405)
  assert.equal((await r('enter', {}, { 'content-type': 'text/plain' })).status, 415)
  for (const input of ['null', '[]', 'invalid', '{}', '{"token":"a","__proto__":0}', [Buffer.from([255])]]) {
    assert.equal((await r('enter', input)).status, 400)
  }
  const big = 'x'.repeat(165000)
  assert.equal((await r('enter', big)).status, 413)
  assert.equal((await r('enter', ['{"token":"', big, '"}'])).status, 413)
  assert.equal(calls, 0)
})

test('only declared service errors are returned, without extra properties or traces', async t => {
  const r = await start(t, 'research', { enter({ token }) {
    if (token === 'broken') throw new Error('private details')
    throw Object.assign(new Error(token), { status: 409, code: 'USED', private: 'trace' })
  } })
  const failure = await r('enter', { token: 'Already used.' })
  assert.equal(failure.status, 409)
  assert.deepEqual(failure.data, { error: 'Already used.', code: 'USED' })
  for (const token of ['broken', 'research-secret']) {
    const result = await r('enter', { token })
    assert.equal(result.status, 500)
    assert.doesNotMatch(result.text, /private|secret|trace/)
  }
})

test('static content is restricted to the built app and carries privacy headers', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'unpaired-http-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'assets'))
  await writeFile(join(dir, 'index.html'), 'home')
  await writeFile(join(dir, 'assets', 'main.js'), 'main')
  await writeFile(join(dir, 'hidden.js'), 'private')
  const r = await start(t, 'research', {}, { staticDir: dir })
  const get = path => r(path, {}, {}, 'GET')
  assert.equal((await get('/assets/main.js')).text, 'main')
  const home = await get('/')
  assert.equal(home.text, 'home')
  for (const result of [home, await r('env')]) {
    assert.match(result.headers['content-security-policy'], /script-src 'self';/)
    assert.equal(result.headers['referrer-policy'], 'no-referrer')
    assert.equal(result.headers['access-control-allow-origin'], undefined)
    assert.equal(result.headers['set-cookie'], undefined)
    assert.equal(result.headers['cache-control'], 'no-store')
  }
  for (const path of ['/hidden.js', '/assets/../hidden.js', '/assets/%2e%2e%2fhidden.js', '/assets/..\\hidden.js', '/assets/main.js.map']) {
    assert.equal((await get(path)).status, 404)
  }
})

test('publish accepts an optional request ID and still requires the setup', async t => {
  const r = await start(t, 'research', { publish: echo, close: echo })
  const call = (verb, body) => r(verb, body, { authorization })
  assert.deepEqual((await call('publish', { setup: {} })).data, [{ setup: {} }])
  assert.deepEqual((await call('publish', { setup: {}, requestId: 'id' })).data, [{ setup: {}, requestId: 'id' }])
  for (const body of [{ requestId: 'id' }, { setup: {}, requestId: 'id', extra: 1 }, { setup: {}, 'requestId?': 'id' }]) {
    assert.equal((await call('publish', body)).status, 400)
  }
  // The optional marker belongs to publish only.
  assert.equal((await call('close', { id: 'x', requestId: 'id' })).status, 400)
  assert.equal((await call('close', {})).status, 400)
})

test('the separate Noir check page is static only, without sandbox authority', async t => {
  const dir=await mkdtemp(join(tmpdir(),'unpaired-check-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await writeFile(join(dir,'index.html'),'wallet check')
  const treasury=await start(t,'treasury',{treasury:echo},{mode:'sandbox',staticDir:dir})
  const research=await start(t,'research',{},{mode:'sandbox',staticDir:dir})
  const alias={host:'localhost:4322',origin:'http://localhost:4322'}
  const result=await treasury('/wallet',{},alias,'GET')
  assert.equal(result.text,'wallet check')
  assert.match(result.headers['content-security-policy'],/connect-src 'none'/)
  assert.equal((await treasury('env',{},alias)).status,403)
  assert.equal((await treasury('treasury',{},alias)).status,403)
  assert.equal((await treasury('treasury',{},{origin:alias.origin})).status,403)
  assert.equal((await research('/wallet',{},alias,'GET')).status,403)
  assert.equal((await treasury('/',{},alias,'GET')).status,403)
  assert.doesNotMatch((await research('env')).headers['content-security-policy'],/4387/)
  assert.match((await treasury('env')).headers['content-security-policy'],/4387\/receive/)
})

test('testnet extension access uses one exact Treasury origin and retains operator auth', async t => {
  const treasuryUrl='http://localhost:4332'
  const pay=await start(t,'treasury',{treasury:echo},{treasuryUrl})
  const here={host:'localhost:4332',origin:treasuryUrl}
  assert.equal((await pay('env',{},here)).data.admin,false)
  assert.equal((await pay('treasury',{},here)).status,403)
  assert.equal((await pay('treasury',{},{...here,authorization})).status,403)
  assert.equal((await pay('treasury',{},{...here,authorization:'Bearer treasury-secret'})).status,200)
  for(const headers of [{host:'127.0.0.1:4332'},{origin:'http://127.0.0.1:4332'},{origin:researchUrl}]){
    assert.equal((await pay('env',{},{...here,...headers})).status,403)
  }
})
