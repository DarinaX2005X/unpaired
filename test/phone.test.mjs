import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomInt } from 'node:crypto'
import { request } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { start, configuration } from '../server/app.mjs'

const r = 'https://research.example.test'
const p = 'https://pay.example.test:8443'
const settings = {
  UNPAIRED_MODE: 'testnet',
  UNPAIRED_RESEARCH_TOKEN: randomBytes(32).toString('base64url'),
  UNPAIRED_TREASURY_TOKEN: randomBytes(32).toString('base64url'),
  UNPAIRED_RESEARCH_ORIGIN: r,
  UNPAIRED_TREASURY_ORIGIN: p,
}

test('explicit proxied origins require two distinct canonical HTTPS DNS origins in testnet', () => {
  assert.equal(configuration({}).researchUrl, 'http://127.0.0.1:4321')
  assert.throws(() => configuration({...settings, UNPAIRED_MODE: 'sandbox'}))
  assert.throws(() => configuration({...settings, UNPAIRED_TREASURY_ORIGIN: undefined}))
  for (const bad of [undefined, '', p, 'https://*.example.test', 'http://research.example.test',
    r + '/', r + '?foo', r + '#secret', r + '/api', 'https://user:pass@research.example.test',
    'https://.test', 'https://invalid_.test', 'https://127.0.0.1', 'https://research.localhost',
    'https://research.example.test:0', 'https://research.example.test:443']) {
    assert.throws(() => configuration({...settings, UNPAIRED_RESEARCH_ORIGIN: bad}))
  }
})

function post(port, origin, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port, method: 'POST', path: '/api/env',
      headers: {host: new URL(origin).host, origin, 'content-type': 'application/json', ...headers},
    }, async res => {
      let data = ''
      for await (const chunk of res) data += chunk
      resolve({status: res.statusCode, data: JSON.parse(data)})
    })
    req.on('error', reject)
    req.end('{}')
  })
}

test('both listeners accept original Host and Origin on loopback without trusting forwarding headers', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'unpaired-phone-'))
  let app
  t.after(async () => {
    await app?.close()
    rmSync(dir, {recursive: true, force: true})
  })
  const research = randomInt(35000, 40000)
  const treasury = randomInt(40000, 45000)
  // Only /api/env is called. No wallet process, DNS lookup, proxy or TLS endpoint is used.
  app = await start({...settings, UNPAIRED_DATA_DIR: dir, UNPAIRED_TAZ_DIR: dir,
    UNPAIRED_TAZ_FUNDING: randomBytes(32).toString('hex'),
    UNPAIRED_RESEARCH_PORT: research, UNPAIRED_TREASURY_PORT: treasury})
  for (const [role, port, origin, other] of [['research', research, r, p], ['treasury', treasury, p, r]]) {
    const host = new URL(origin).host
    const spoof = {'x-forwarded-host': host, 'x-forwarded-proto': 'https', forwarded: 'proto=https;host=' + host}
    const body = {role, mode: 'testnet', researchUrl: r, treasuryUrl: p, admin: false}
    assert.deepEqual(await post(port, origin), {status: 200, data: body})
    assert.deepEqual(await post(port, origin, {'x-forwarded-host': 'wrong.test'}), {status: 200, data: body})
    assert.equal((await post(port, other, spoof)).data.code, 'BAD_HOST')
    assert.equal((await post(port, origin, {...spoof, host: '127.0.0.1:' + port})).data.code, 'BAD_HOST')
    assert.equal((await post(port, origin, {...spoof, origin: other})).data.code, 'BAD_ORIGIN')
    assert.equal((await post(port, origin, {...spoof, origin: 'http://' + host})).data.code, 'BAD_ORIGIN')
  }
})
