// Role isolation between Research and Treasury: verbs, methods, origins and credentials,
// error text, logs of a real server run, stored files, exports and the network mode of stores.
// Every leak check is paired with a negative control that plants a synthetic marker and must fail.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { once } from 'node:events'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { createServer } from '../server/http.mjs'
import { createResearch } from '../server/research.mjs'
import { createTreasury } from '../server/treasury.mjs'
import { createWallet } from '../server/wallet.mjs'
import { invitationHash } from '../shared/invitations.mjs'
import { blind, finish } from '../shared/tickets.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const secret = () => randomBytes(32).toString('base64url')
const researchUrl = 'http://127.0.0.1:4321'
const treasuryUrl = 'http://127.0.0.1:4322'
const tokens = {research: secret(), treasury: secret()}
const verbs = {
  research: {public: ['enter', 'submit', 'conversation', 'respond'],
    admin: ['studies', 'publish', 'close', 'invite', 'results', 'followup', 'report',
      'saveFinding', 'addressFinding', 'checkFinding', 'removeFinding', 'compareRounds']},
  treasury: {public: ['inspect', 'redeem', 'receipt', 'acknowledge'],
    admin: ['treasury', 'approve', 'reconcile', 'finance']},
}
const closes = Date.now() + 3600000
const setup = {
  title: 'Synthetic roles study', intro: 'Synthetic.', task: 'Synthetic task.', capacity: 3, reward: 10000,
  closes, claimOpens: 0, claimExpires: closes + 3600000, memoTest: false,
  questions: [{id: 'note', type: 'text', prompt: 'Anything else?', required: false}],
}

// Names, never values, of every registered secret that appears in the text.
function leaks(text, values) {
  return Object.entries(values).filter(([, value]) => typeof value === 'string' && value && text.includes(value))
    .map(([name]) => name)
}

function services(t, mode = 'testnet') {
  const dbs = [new DatabaseSync(':memory:'), new DatabaseSync(':memory:')]
  t.after(() => dbs.forEach(db => db.close()))
  const wallet = {
    mode, validate: async a => a.startsWith('shielded-'), balance: async () => 1000000,
    send: async () => ({txid: 'a'.repeat(64)}), lookup: async () => ({state: 'confirmed', txid: 'a'.repeat(64), height: 7}),
  }
  const treasury = createTreasury(dbs[1], wallet)
  const research = createResearch(dbs[0], {publish: treasury._publish, close: treasury._close, stats: treasury._stats})
  return {research, treasury, dbs}
}

async function listen(t, role, handlers, options = {}) {
  const server = createServer({role, mode: 'testnet', researchUrl, treasuryUrl, handlers, adminToken: tokens[role], ...options})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const origin = role === 'research' ? researchUrl : treasuryUrl
  return (verb, {body = {}, headers = {}, method = 'POST'} = {}) => new Promise((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port: server.address().port, method, path: '/api/' + verb,
      headers: {host: new URL(origin).host, origin, 'content-type': 'application/json', ...headers},
    }, res => {
      let text = ''
      res.setEncoding('utf8').on('data', chunk => { text += chunk })
      res.on('end', () => resolve({status: res.statusCode, text}))
    })
    req.on('error', reject)
    req.end(method === 'POST' || method === 'PUT' ? JSON.stringify(body) : undefined)
  })
}

test('each verb answers only on its own origin, by POST, and admin verbs only to their own operator', async t => {
  const {research, treasury, dbs} = services(t)
  const call = {
    research: await listen(t, 'research', {...research, evidence: () => ({receipts: []})}),
    treasury: await listen(t, 'treasury', {...treasury, evidence: () => ({receipts: []})}),
  }
  const bearer = role => ({authorization: 'Bearer ' + tokens[role]})
  const failures = []
  const expect = (label, status, allowed) => { if (!allowed.includes(status)) failures.push(label + ' -> ' + status) }
  for (const [role, other] of [['research', 'treasury'], ['treasury', 'research']]) {
    const own = call[role]
    for (const verb of [...verbs[role].public, ...verbs[role].admin]) {
      const admin = verbs[role].admin.includes(verb)
      for (const method of ['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS', 'PATCH']) {
        expect(role + ' ' + method + ' ' + verb, (await own(verb, {method, headers: bearer(role)})).status, [405])
      }
      const foreignOrigins = [{origin: role === 'research' ? treasuryUrl : researchUrl}, {origin: 'null'},
        {origin: 'http://127.0.0.1:9'}, {origin: researchUrl + '/'}, {'sec-fetch-site': 'cross-site'}, {'sec-fetch-site': 'same-site'}]
      for (const headers of foreignOrigins) {
        expect(role + ' origin ' + JSON.stringify(headers) + ' ' + verb,
          (await own(verb, {headers: {...bearer(role), ...headers}})).status, [403])
      }
      expect(role + ' wrong host ' + verb, (await own(verb, {headers: {...bearer(role), host: '127.0.0.1:9'}})).status, [403])
      // The other service never serves this verb, with or without either credential.
      for (const headers of [{}, bearer(role), bearer(other)]) {
        expect(other + ' serving ' + verb, (await call[other](verb, {headers})).status, [404])
      }
      if (admin) {
        for (const headers of [{}, bearer(other), {authorization: 'Bearer ' + tokens[role] + 'x'},
          {authorization: tokens[role]}, {authorization: 'Basic ' + tokens[role]}]) {
          expect(role + ' ' + verb + ' credential ' + Object.keys(headers), (await own(verb, {headers})).status, [403])
        }
        expect(role + ' ' + verb + ' own operator', (await own(verb, {headers: bearer(role)})).status, [200, 400, 404, 422])
      } else {
        // A participant verb works without any operator credential.
        expect(role + ' ' + verb + ' participant', (await own(verb)).status, [400])
      }
    }
  }
  // Verbs without a service handler are not routed, even for their operator.
  for (const verb of ['balanceCheck', 'sampleInvite', 'demoWallet', '_publish', '_stats', '_exampleResponses']) {
    for (const role of ['research', 'treasury']) {
      expect(role + ' unrouted ' + verb, (await call[role](verb, {headers: bearer(role)})).status, [404])
    }
  }
  assert.deepEqual(failures, [])
  // Refused calls changed nothing in either store.
  assert.equal(dbs[0].prepare('SELECT count(*) AS n FROM studies').get().n, 0)
  assert.equal(dbs[1].prepare('SELECT count(*) AS n FROM funds').get().n, 0)
})

test('rotated operator credentials stop working at once, and each role keeps its own', async t => {
  const {research} = services(t)
  const before = await listen(t, 'research', research)
  const old = {authorization: 'Bearer ' + tokens.research}
  assert.equal((await before('studies', {headers: old})).status, 200)
  // A restart with a new credential is the rotation. Old tabs keep the old one in session storage.
  const rotated = await listen(t, 'research', research, {adminToken: secret()})
  assert.equal((await rotated('studies', {headers: old})).status, 403)
  assert.equal((await rotated('studies', {headers: {authorization: 'Bearer ' + tokens.treasury}})).status, 403)
})

test('error replies from the real services never repeat what the caller sent', async t => {
  const {research, treasury} = services(t)
  const r = await listen(t, 'research', research)
  const p = await listen(t, 'treasury', treasury)
  const admin = role => ({authorization: 'Bearer ' + tokens[role]})
  const {id} = await research.publish({setup})
  const token = secret()
  await research.invite({id, hashes: [await invitationHash(token)]})
  const marker = secret()
  const text = 'synthetic-marker-' + marker
  const replies = []
  const send = async (call, verb, body, headers = {}) => {
    const reply = await call(verb, {body, headers})
    assert.notEqual(reply.status, 200, verb + ' ' + JSON.stringify(Object.keys(body)))
    replies.push(reply.text)
  }
  const ticket = {message: marker, signature: 'A'.repeat(512)}
  for (const body of [{token: marker}, {token: text}]) await send(r, 'enter', body)
  await send(r, 'submit', {token, returnKey: marker, request: 'A'.repeat(512), answers: {note: text, [marker]: text}})
  await send(r, 'submit', {token: marker, returnKey: secret(), request: 'B'.repeat(512), answers: {note: text}})
  await send(r, 'submit', {token, returnKey: token, request: 'A'.repeat(512), answers: {note: text}})
  await send(r, 'conversation', {returnKey: marker})
  await send(r, 'respond', {returnKey: marker, text})
  await send(r, 'publish', {setup: {...setup, title: text, closes: 1}}, admin('research'))
  await send(r, 'publish', {setup: {...setup, [marker]: 1}}, admin('research'))
  await send(r, 'publish', {setup, requestId: marker + 'A'}, admin('research'))
  await send(r, 'invite', {id: marker, hashes: [marker]}, admin('research'))
  await send(r, 'invite', {id, hashes: [marker, marker]}, admin('research'))
  await send(r, 'followup', {id, threadId: marker, text}, admin('research'))
  await send(r, 'results', {id: marker}, admin('research'))
  await send(r, 'close', {id: marker}, admin('research'))
  await send(p, 'inspect', {pass: {policy: id, ticket}})
  await send(p, 'inspect', {pass: {policy: marker, ticket}})
  await send(p, 'redeem', {pass: {policy: id, ticket}, address: 'shielded-' + marker, receiptKey: secret()})
  await send(p, 'redeem', {pass: {policy: id, ticket}, address: marker, receiptKey: marker})
  await send(p, 'receipt', {receiptKey: marker})
  await send(p, 'acknowledge', {receiptKey: marker, phrase: text})
  await send(p, 'approve', {id: marker}, admin('treasury'))
  await send(p, 'finance', {id: marker}, admin('treasury'))
  const all = replies.join('\n')
  assert.deepEqual(leaks(all, {marker, token}), [])
  // Negative control: one echoing reply among them must be caught by the same check.
  assert.deepEqual(leaks(all + '\n{"error":"No study ' + marker + '"}', {marker, token}), ['marker'])
})

// A real server process, driven over HTTP like the browser, with its output captured.
function launch(dir, extra = {}) {
  const env = {}
  for (const [key, value] of Object.entries(process.env)) if (!key.startsWith('UNPAIRED_')) env[key] = value
  const ports = {UNPAIRED_RESEARCH_PORT: String(randomInt(15000, 25000)), UNPAIRED_TREASURY_PORT: String(randomInt(25000, 35000))}
  const child = spawn(process.execPath, [join(root, 'server', 'start.mjs')], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {...env, UNPAIRED_MODE: 'sandbox', UNPAIRED_DATA_DIR: dir, ...ports, ...extra},
  })
  const output = {text: ''}
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', chunk => { output.text += chunk })
  const exited = once(child, 'exit')
  const ready = new Promise((resolve, reject) => {
    const poll = setInterval(() => {
      if (/Private Treasury\s+http/.test(output.text)) { clearInterval(poll); resolve() }
    }, 50)
    exited.then(() => { clearInterval(poll); reject(Error('Server exited: ' + output.text)) })
  })
  ready.catch(() => {})
  const port = extra.UNPAIRED_RESEARCH_PORT ?? ports.UNPAIRED_RESEARCH_PORT
  const tport = extra.UNPAIRED_TREASURY_PORT ?? ports.UNPAIRED_TREASURY_PORT
  return {child, output, exited, ready, ports,
    researchUrl: 'http://127.0.0.1:' + port, treasuryUrl: 'http://127.0.0.1:' + tport}
}

const client = origin => async (verb, body = {}, expected = 200) => {
  const raw = typeof body === 'string'
  const response = await fetch(origin + '/api/' + verb, {
    method: 'POST', headers: {origin, connection: 'close', 'Content-Type': 'application/json'},
    body: raw ? body : JSON.stringify(body),
  })
  const data = await response.json()
  assert.equal(response.status, expected, verb + ' returned ' + (data.code ?? response.status))
  return data
}

test('a real server run keeps secrets out of its output, each store and each export', {timeout: 180000}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'unpaired-roles-'))
  const server = launch(dir)
  t.after(async () => {
    if (server.child.exitCode === null) { server.child.kill(); await server.exited }
    rmSync(dir, {recursive: true, force: true})
  })
  await server.ready
  const r = client(server.researchUrl)
  const p = client(server.treasuryUrl)

  // Success path: one participant from invitation to acknowledged payment.
  const {id} = await r('publish', {setup: {...setup, memoTest: true}, requestId: secret()})
  const token = secret()
  const unused = secret()
  await r('invite', {id, hashes: await Promise.all([token, unused].map(invitationHash))})
  const session = await r('enter', {token})
  const key = await crypto.subtle.importKey('jwk', session.publicKey, {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
  const {request: blinded, state} = await blind(key, id)
  const returnKey = secret()
  const answer = 'synthetic answer ' + secret()
  const {reply} = await r('submit', {token, returnKey, request: blinded, answers: {note: answer}})
  const {threads} = await r('results', {id})
  const threadId = threads[0].id
  const question = 'synthetic follow-up ' + secret()
  const response = 'synthetic response ' + secret()
  await r('followup', {id, threadId, text: question})
  await r('respond', {returnKey, text: response})
  const pass = {policy: id, ticket: await finish(key, state, reply)}
  const {address} = await p('demoWallet')
  const receiptKey = secret()
  const payment = await p('redeem', {pass, address, receiptKey})
  await p('approve', {id: payment.id})
  const confirmed = await p('reconcile', {id: payment.id})
  const {memo} = await p('demoWallet', {receiptKey})
  const phrase = memo.split('Optional phrase: ')[1]
  await p('acknowledge', {receiptKey, phrase})
  // A finding quoting the answer, and a second round that names the change. Both stay in Research.
  const finding = 'synthetic finding ' + secret()
  const changeNote = 'synthetic change ' + secret()
  await r('saveFinding', {id, finding: {id: 'f', statement: finding, metric: {count: 1, total: 1}, quotes: [{threadId, text: answer}]}})
  await r('addressFinding', {id, findingId: 'f', changeNote})
  const round = await r('publish', {setup: {...setup, round: {previousId: id, changeNote}}, requestId: secret()})

  // Failure paths that carry secrets: reuse, wrong keys, malformed and oversized bodies.
  await r('submit', {token, returnKey: secret(), request: blinded, answers: {note: answer}}, 409)
  await r('enter', {token: secret()}, 404)
  await r('conversation', {returnKey: secret()}, 404)
  await p('redeem', {pass, address, receiptKey: secret()}, 409)
  await p('acknowledge', {receiptKey: secret(), phrase}, 404)
  await p('receipt', {receiptKey: secret()}, 404)
  await r('submit', '{"token":"' + token + '","returnKey":"' + returnKey + '"', 400)
  // The server may close the connection before the client finishes sending.
  await r('respond', JSON.stringify({returnKey, text: answer.repeat(3000)}), 413)
    .catch(error => { if (error.code === 'ERR_ASSERTION') throw error })
  await p('inspect', {pass: {...pass, ticket: {...pass.ticket, signature: 'A'.repeat(512)}}}, 403)
  // A second instance on the same store must refuse to start and say only that.
  const second = launch(dir)
  await second.exited
  assert.match(second.output.text, /already running/)

  const exports = {
    studies: await r('studies'), report: await r('report', {id}), results: await r('results', {id}),
    finance: await p('finance', {id}), treasury: await p('treasury'), receipt: await p('receipt', {receiptKey}),
    roundFinance: await p('finance', {id: round.id}),
  }
  server.child.kill()
  await server.exited

  const researchOnly = {token, unused, returnKey, answer, threadId, question, response, blinded, reply, finding, changeNote}
  const treasuryOnly = {address, receiptKey, paymentId: payment.id, txid: confirmed.txid, phrase,
    ticketMessage: pass.ticket.message, ticketSignature: pass.ticket.signature}
  const everything = {...researchOnly, ...treasuryOnly}
  assert.equal(typeof confirmed.txid, 'string')

  // Logs of both runs, including the refused second start.
  const logs = server.output.text + second.output.text
  assert.deepEqual(leaks(logs, everything), [])
  assert.deepEqual(leaks(logs + 'request failed for ' + receiptKey, everything), ['receiptKey'])

  // Stored files. Research never holds payment data; Treasury and the wallet never hold feedback.
  const file = name => readFileSync(join(dir, 'sandbox', name + '.sqlite')).toString('latin1')
  assert.deepEqual(leaks(file('research'), treasuryOnly), [])
  for (const store of ['treasury', 'wallet']) assert.deepEqual(leaks(file(store), researchOnly), [], store)
  // Raw invitation codes and conversation keys are stored only as hashes, even on Research.
  assert.deepEqual(leaks(file('research'), {token, unused, returnKey}), [])
  // Negative control: a synthetic copy with one planted payment address must be caught.
  const copy = join(dir, 'tainted.sqlite')
  copyFileSync(join(dir, 'sandbox', 'research.sqlite'), copy)
  const tainted = new DatabaseSync(copy)
  tainted.prepare("INSERT INTO messages(thread,author,body) VALUES (?,'participant',?)").run(threadId, 'paid to ' + address)
  tainted.close()
  assert.deepEqual(leaks(readFileSync(copy).toString('latin1'), treasuryOnly), ['address'])

  // Exports. Research sees feedback and counts; Treasury sees payments and fixed terms.
  const researchExport = JSON.stringify([exports.studies, exports.report, exports.results])
  const treasuryExport = JSON.stringify([exports.finance, exports.treasury, exports.receipt, exports.roundFinance])
  assert.deepEqual(leaks(researchExport, treasuryOnly), [])
  assert.deepEqual(leaks(treasuryExport, researchOnly), [])
  // The printable report has answers but no conversation identifiers or messages.
  assert.deepEqual(leaks(JSON.stringify(exports.report), {threadId, question, response}), [])
  assert.deepEqual(leaks(JSON.stringify(exports.finance), {address}), [])
  assert.deepEqual(leaks(treasuryExport + JSON.stringify({note: answer}), researchOnly), ['answer'])
})

test('startup failures print a fixed message without the configured credentials', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'unpaired-roles-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const credential = secret()
  for (const extra of [
    {UNPAIRED_MODE: 'testnet', UNPAIRED_RESEARCH_TOKEN: credential, UNPAIRED_TREASURY_TOKEN: credential},
    {UNPAIRED_MODE: 'testnet', UNPAIRED_RESEARCH_TOKEN: credential, UNPAIRED_TREASURY_TOKEN: 'short'},
    {UNPAIRED_MODE: 'mainnet', UNPAIRED_RESEARCH_TOKEN: credential},
    {UNPAIRED_RESEARCH_ORIGIN: 'https://' + credential + '.invalid', UNPAIRED_TREASURY_ORIGIN: 'x'},
    {UNPAIRED_MODE: 'testnet', UNPAIRED_RESEARCH_TOKEN: credential, UNPAIRED_TREASURY_TOKEN: secret(),
      UNPAIRED_TAZ_DIR: join(dir, credential), UNPAIRED_TAZ_FUNDING: credential},
  ]) {
    const run = launch(dir, extra)
    const [code] = await run.exited
    assert.equal(code, 1)
    assert.deepEqual(leaks(run.output.text, {credential}), [], JSON.stringify(Object.keys(extra)))
    assert.match(run.output.text, /Set distinct|Expected sandbox|Use two distinct|Startup failed/)
  }
})

test('a store written in one network mode is refused in the other', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'unpaired-roles-'))
  const dbs = []
  t.after(() => {
    for (const db of dbs) db.close()
    rmSync(dir, {recursive: true, force: true})
  })
  const bridge = {publish() {}, close() {}, stats: () => ({claimed: 0, submitted: 0, confirmed: 0, acknowledged: 0})}
  const open = name => {
    const db = new DatabaseSync(join(dir, name))
    dbs.push(db)
    return db
  }
  // Research marks its store with the mode that first opened it.
  const sandbox = open('research-sandbox.sqlite')
  const examples = createResearch(sandbox, bridge, 'sandbox')
  await examples.publish({setup}, true)
  assert.throws(() => createResearch(sandbox, bridge, 'testnet'), /separate research database/)
  createResearch(sandbox, bridge, 'sandbox')
  const testnet = open('research-testnet.sqlite')
  createResearch(testnet, bridge, 'testnet')
  assert.throws(() => createResearch(testnet, bridge, 'sandbox'), /separate research database/)
  assert.throws(() => createResearch(open('research-other.sqlite'), bridge, 'mainnet'), /mode/)
  // A store from before the marker holds sandbox examples, so a testnet server refuses it.
  const legacy = open('research-legacy.sqlite')
  await createResearch(legacy, bridge).publish({setup}, true)
  assert.throws(() => createResearch(legacy, bridge, 'testnet'), /separate research database/)
  createResearch(legacy, bridge, 'sandbox')
  assert.throws(() => createResearch(legacy, bridge, 'testnet'), /separate research database/)
  // Treasury and wallet stores carry their own marker.
  const funds = open('treasury.sqlite')
  createTreasury(funds, {mode: 'sandbox'})
  assert.throws(() => createTreasury(funds, {mode: 'testnet'}), /separate treasury/)
  const wallet = open('wallet.sqlite')
  createWallet(wallet, 'sandbox')
  assert.throws(() => createWallet(wallet, 'testnet', {}), /separate wallet/)
})
