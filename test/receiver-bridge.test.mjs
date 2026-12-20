import {test} from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {request} from 'node:http'
import {connect} from '../tools/taz/connect.mjs'

const treasury = 'http://127.0.0.1:4332'
const sandbox = 'http://127.0.0.1:4322'
const address = 'utest1' + 'q'.repeat(104)

async function fixture(t, args = [], ttl) {
  const lines = [], calls = []
  const {server, stop} = await connect(args, {
    exec(file, argv, opts) {
      calls.push([file, ...argv])
      assert.equal(opts.stdio[0], 'ignore')
      assert.ok(!opts.shell)
      return JSON.stringify({address})
    },
    port: 0, ttl, display: line => lines.push(line),
  })
  const closed = once(server, 'close')
  t.after(stop)
  const {address: host, port} = server.address()
  assert.equal(host, '127.0.0.1')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].slice(-3), ['./taz', 'receiver', 'address'])
  if (args.includes('--wsl-dir')) {
    assert.deepEqual(calls[0].slice(1, 6), ['-d', 'Ubuntu', '--cd', '/home/test/receiver wallet', '--exec'])
  }
  const codes = lines.filter(line => /^Pairing code: \d{8}$/.test(line))
  assert.equal(codes.length, 1)
  assert.equal(lines.filter(line => line.includes(address)).length, 1)
  const code = codes[0].slice(-8)
  const send = ({method = 'POST', path = '/receive', body = JSON.stringify({code}), headers = {}} = {}) =>
    new Promise((resolve, reject) => {
      const req = request({host, port, method, path, agent: false, headers: {
        origin: treasury, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...headers,
      }}, res => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { data += chunk })
        res.on('end', () => resolve({status: res.statusCode, headers: res.headers, data}))
      })
      req.on('error', reject)
      req.end(body)
    })
  return {send, closed, calls, server, code}
}

test('receiver exposes one address to the exact Treasury origin after a valid preflight and code', async t => {
  const {send, closed, calls, server} = await fixture(t)
  const options = {method: 'OPTIONS', body: '', headers: {
    'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type',
  }}
  for (const headers of [{origin: sandbox}, {origin: 'http://127.0.0.1:4331'}, {origin: 'null'},
      {origin: 'https://example.org'}, {host: 'example.org:4387'}, {cookie: 'id=a'}, {authorization: 'Bearer x'}]) {
    const denied = await send({headers})
    assert.equal(denied.status, 403)
    assert.equal(denied.headers['access-control-allow-origin'], undefined)
    assert.equal(denied.data, '')
  }
  for (const request of [{method: 'GET'}, {path: '/receive?x=1'}, {headers: {'content-type': 'text/plain'}},
      {...options, headers: {...options.headers, 'access-control-request-method': 'GET'}},
      {...options, headers: {...options.headers, 'access-control-request-headers': 'content-type, authorization'}},
      {body: ' '.repeat(129)}]) {
    assert.equal((await send(request)).status, 403)
  }
  const preflight = await send(options)
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers['access-control-allow-methods'], 'POST')
  assert.equal(preflight.headers['access-control-allow-headers'], 'Content-Type')
  const reply = await send()
  assert.equal(reply.status, 200)
  assert.deepEqual(JSON.parse(reply.data), {address})
  for (const result of [reply, preflight]) {
    assert.equal(result.headers['access-control-allow-origin'], treasury)
    assert.equal(result.headers['access-control-allow-credentials'], undefined)
    assert.equal(result.headers['cache-control'], 'no-store')
  }
  await closed
  assert.equal(server.listening, false)
  assert.equal(calls.length, 1)
})

test('receiver closes after five malformed or incorrect codes, including duplicate fields', async t => {
  const {send, code, closed, calls} = await fixture(t)
  const wrong = code === '00000000' ? '00000001' : '00000000'
  for (const body of [JSON.stringify({code, extra: true}), JSON.stringify({code: Number(code)}),
    '{"code":"' + wrong + '","code":"' + code + '"}', '{}', JSON.stringify({code: wrong})]) {
    const response = await send({body})
    assert.equal(response.status, 403)
    assert.equal(response.data, '')
  }
  await closed
  assert.equal(calls.length, 1)
})

test('explicit local check rejects the other origin and at most one competing request succeeds', async t => {
  const args = ['--origin', sandbox]
  if (process.platform === 'win32') args.push('--wsl-dir', '/home/test/receiver wallet')
  const {send, closed} = await fixture(t, args)
  assert.equal((await send()).status, 403)
  const results = await Promise.allSettled(Array.from({length: 4}, () => send({headers: {origin: sandbox}})))
  assert.equal(results.filter(r => r.value?.status === 200).length, 1)
  await closed
})

test('unused receiver expires without a request', async t => {
  const {closed, server} = await fixture(t, [], 50)
  await closed
  assert.equal(server.listening, false)
})

test('receiver fails closed on unknown options or untrusted output', async () => {
  let calls = 0
  const opts = {port: 0, exec() { calls++ }, display() { throw Error('Unexpected output') }}
  for (const args of [['--origin', 'https://example.org'], ['--origin', treasury + '/'],
    ['--origin', 'http://localhost:4331'], ['--wsl-dir', 'relative'], ['--port', '80'], ['sender']]) {
    await assert.rejects(connect(args, opts))
  }
  assert.equal(calls, 0)
  for (const output of ['broken', '{}', '{"address":"u1invalid"}', JSON.stringify({address, other: true})]) {
    await assert.rejects(connect([], {...opts, exec: () => output}))
  }
})

test('the extension-enabled Treasury can use a local receiver only when explicitly selected', async t => {
  const origin = 'http://localhost:4332'
  const {send,closed} = await fixture(t,['--origin',origin])
  assert.equal((await send()).status,403)
  assert.equal((await send({headers:{origin:sandbox}})).status,403)
  const result=await send({headers:{origin}})
  assert.equal(result.status,200)
  assert.equal(result.headers['access-control-allow-origin'],origin)
  await closed
})
