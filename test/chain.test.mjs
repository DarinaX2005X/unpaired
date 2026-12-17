// Offline tests for the read-only public record check (tools/verify/chain.mjs).
// A stand-in for `taz verify-public` answers instead of the network.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXIT, buildRequest, checkEvidence, main, rawFromFixture, tazCommand } from '../tools/verify/chain.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const fake = join(root, 'test/fixtures/chain-fake-taz.mjs')
const docs = { standalone: join(root, 'docs/testnet-evidence.json'), application: join(root, 'docs/application-evidence.json') }
const load = path => JSON.parse(readFileSync(path, 'utf8'))
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex')

function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'chain-'))
  const log = join(dir, 'calls.jsonl')
  const saved = { fake: process.env.CHAIN_FAKE, log: process.env.CHAIN_FAKE_LOG }
  process.env.CHAIN_FAKE_LOG = log
  t.after(() => {
    for (const [key, value] of [['CHAIN_FAKE', saved.fake], ['CHAIN_FAKE_LOG', saved.log]]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(dir, { recursive: true, force: true })
  })
  const evidence = (change = () => {}) => {
    const standalone = load(docs.standalone)
    const application = load(docs.application)
    change(standalone, application)
    const paths = [join(dir, 's.json'), join(dir, 'a.json')]
    writeFileSync(paths[0], JSON.stringify(standalone))
    writeFileSync(paths[1], JSON.stringify(application))
    return ['--testnet-evidence', paths[0], '--application-evidence', paths[1]]
  }
  const calls = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
  const run = async (argv, scenario = 'honest') => {
    process.env.CHAIN_FAKE = scenario
    const out = []
    const code = await main(argv, line => out.push(line))
    return { code, text: out.join('\n') }
  }
  return { dir, evidence, calls, run }
}

test('the real evidence files pass offline checks without touching the chain or changing the files', async t => {
  const { calls, run } = sandbox(t)
  const before = [digest(docs.standalone), digest(docs.application)]
  const { code, text } = await run(['--taz', fake])
  assert.equal(code, EXIT.offline)
  assert.match(text, /Result: OFFLINE\. .*not queried/)
  assert.match(text, /3f22cb0a391c7cb6680caf848655af0057eea746bda94e6e0b53f4e601781432 at height 4756491/)
  assert.match(text, /18989fc241381188932382611c0af8be49b38241a49553dfee2f10df671fc804 at height 4756520/)
  assert.doesNotMatch(text, /FAIL/)
  assert.deepEqual(calls(), [], 'no verifier process without --online or --raw')
  assert.deepEqual([digest(docs.standalone), digest(docs.application)], before)
})

test('synthetic success: the verifier receives only public identifiers and every outcome is verified', async t => {
  const { calls, run } = sandbox(t)
  const { code, text } = await run(['--online', '--taz', fake])
  assert.equal(code, EXIT.verified)
  assert.match(text, /Standalone native wallet trial: VERIFIED/)
  assert.match(text, /Application trial: VERIFIED/)
  assert.match(text, /Result: VERIFIED\. .*does not validate consensus or proof-of-work/)
  assert.match(text, /Not checked because it is not public: shielded amounts, recipients, memo contents/)
  const [call] = calls()
  assert.deepEqual(call.argv, ['verify-public', '--online'])
  const request = JSON.parse(call.input)
  assert.deepEqual(Object.keys(request).sort(), ['consensusBranchId', 'fetchRaw', 'includeRaw', 'network', 'records'])
  assert.deepEqual(request.records.map(r => Object.keys(r).sort()), [['height', 'label', 'txid'], ['height', 'label', 'txid']])
  assert.doesNotMatch(call.input, /zats|memo|address|amount/i)
  const blocks = await run(['--online', '--blocks-only', '--taz', fake])
  assert.equal(blocks.code, EXIT.verified)
  assert.equal(JSON.parse(calls()[1].input).fetchRaw, false)
})

test('a changed transaction ID or height is a mismatch', async t => {
  const { evidence, run } = sandbox(t)
  const txid = await run(['--online', '--taz', fake, ...evidence(s => { s.payment.txid = 'ab'.repeat(32) })])
  assert.equal(txid.code, EXIT.mismatch)
  assert.match(txid.text, /Standalone native wallet trial: MISMATCH/)
  assert.match(txid.text, /Application trial: VERIFIED/)
  assert.match(txid.text, /Result: MISMATCH/)
  const height = await run(['--online', '--taz', fake, ...evidence((_, a) => { a.height += 1 })])
  assert.equal(height.code, EXIT.mismatch)
  assert.match(height.text, /FAIL\s+Block 4756521 does not list this transaction ID/)
})

test('the wrong network fails safely offline and online', async t => {
  const { evidence, calls, run } = sandbox(t)
  for (const change of [
    (s) => { s.network = 'Zcash mainnet' },
    (_, a) => { a.network = 'Zcash mainnet' },
    (s) => { s.consensusBranchId = 'c8e71055' },
    (s) => { s.lightwalletd = 'mainnet.example:443' },
  ]) {
    const { code, text } = await run(['--online', '--taz', fake, ...evidence(change)])
    assert.equal(code, EXIT.invalid)
    assert.match(text, /Result: INVALID\. .*nothing was queried/)
  }
  assert.deepEqual(calls(), [])
  const server = await run(['--online', '--taz', fake], 'mainnet')
  assert.equal(server.code, EXIT.mismatch)
  assert.match(server.text, /FAIL\s+The server reports network "main"/)
})

test('missing or inconsistent evidence is refused before any query', async t => {
  const { evidence, dir, calls, run } = sandbox(t)
  const cases = [
    (s) => { delete s.payment.height },
    (_, a) => { delete a.txid },
    (_, a) => { a.height = 0 },
    (_, a) => { a.height = '4756520' },
    (s) => { s.payment.txid = s.payment.txid.toUpperCase() },
    (s, a) => { a.txid = s.payment.txid },
    (_, a) => { a.scope = '' },
  ]
  for (const change of cases) {
    const { code } = await run(['--online', '--taz', fake, ...evidence(change)])
    assert.equal(code, EXIT.invalid)
  }
  const missing = await run(['--online', '--taz', fake, '--testnet-evidence', join(dir, 'absent.json')])
  assert.equal(missing.code, EXIT.invalid)
  assert.deepEqual(calls(), [])
  assert.equal(checkEvidence(null, {}).ok, false)
  assert.equal((await run(['--bogus'])).code, EXIT.invalid)
  assert.equal((await run(['--save-raw', join(dir, 'x.json')])).code, EXIT.invalid, '--save-raw needs --online')
})

test('an outage, a timeout or a stalled verifier is unavailable, never verified', async t => {
  const { run } = sandbox(t)
  const outage = await run(['--online', '--taz', fake], 'outage')
  assert.equal(outage.code, EXIT.unavailable)
  assert.match(outage.text, /N\/A\s+testnet\.fastz\.cash:443: no connection within 10 seconds/)
  assert.match(outage.text, /Result: UNAVAILABLE\. .*neither verified nor contradicted/)
  const started = Date.now()
  const hang = await run(['--online', '--taz', fake, '--timeout-ms', '400'], 'hang')
  assert.equal(hang.code, EXIT.unavailable)
  assert.match(hang.text, /no answer within/)
  assert.ok(Date.now() - started < 5000)
})

test('a broken or dishonest verifier report is never read as success', async t => {
  const { dir, run } = sandbox(t)
  for (const scenario of ['garbage', 'lying-exit', 'other-record', 'other-endpoint']) {
    const { code, text } = await run(['--online', '--taz', fake], scenario)
    assert.equal(code, EXIT.invalid, scenario)
    assert.match(text, /Result: INVALID/)
  }
  const absent = await run(['--online', '--taz', join(dir, 'no-such-taz')])
  assert.equal(absent.code, EXIT.invalid)
  // On Windows the path goes through wsl.exe, which starts but prints no report.
  assert.match(absent.text, /could not start the verifier|no readable report/)
})

test('saved public bytes match the evidence and decode offline through the verifier', async t => {
  const { calls, dir, run } = sandbox(t)
  const fixture = load(join(root, 'tools/taz/fixtures/public-transactions.json'))
  const { records } = checkEvidence(load(docs.standalone), load(docs.application))
  assert.deepEqual(fixture.records.map(r => [r.txid, r.height]), records.map(r => [r.txid, r.height]))
  assert.equal(fixture.endpoint, 'testnet.fastz.cash:443')
  const raw = rawFromFixture(fixture, records)
  const request = buildRequest(records, { raw })
  assert.deepEqual(Object.keys(request).sort(), ['consensusBranchId', 'network', 'records'])
  assert.ok(request.records.every(r => /^[0-9a-f]+$/.test(r.rawHex)))
  const { code, text } = await run(['--raw', 'tools/taz/fixtures/public-transactions.json', '--taz', fake])
  assert.equal(code, EXIT.decoded)
  assert.match(text, /Result: DECODED\. .*Inclusion in a block was not checked offline/)
  assert.deepEqual(calls()[0].argv, ['verify-public', '--offline'])
  writeFileSync(join(dir, 'partial.json'), JSON.stringify({ records: fixture.records.slice(0, 1) }))
  assert.equal((await run(['--raw', join(dir, 'partial.json'), '--taz', fake])).code, EXIT.invalid)
  assert.throws(() => rawFromFixture({}, records), /no transaction/)
})

test('the Linux binary runs directly, through WSL on Windows, or as a Node stand-in', () => {
  assert.deepEqual(tazCommand('/opt/taz', { platform: 'linux' }), { command: '/opt/taz', args: [] })
  assert.deepEqual(tazCommand('C:\\work\\taz\\target\\release\\taz', { platform: 'win32', distro: 'Ubuntu' }),
    { command: 'wsl.exe', args: ['-d', 'Ubuntu', '--exec', '/mnt/c/work/taz/target/release/taz'] })
  assert.deepEqual(tazCommand('/home/me/taz', { platform: 'win32' }), { command: 'wsl.exe', args: ['--exec', '/home/me/taz'] })
  assert.equal(tazCommand(fake).command, process.execPath)
})
