// Offline stand-in for `taz verify-public`. It never touches a network or a wallet.
// It answers like a lightwalletd-backed run over a tiny made-up chain that holds the
// two recorded transactions. CHAIN_FAKE selects a failure; CHAIN_FAKE_LOG records calls.
import { appendFileSync } from 'node:fs'

const chain = new Map([
  ['3f22cb0a391c7cb6680caf848655af0057eea746bda94e6e0b53f4e601781432', 4756491],
  ['18989fc241381188932382611c0af8be49b38241a49553dfee2f10df671fc804', 4756520],
])
const scenario = process.env.CHAIN_FAKE ?? 'honest'
const [, mode] = process.argv.slice(2)
let input = ''
process.stdin.setEncoding('utf8')
for await (const chunk of process.stdin) input += chunk
if (process.env.CHAIN_FAKE_LOG) appendFileSync(process.env.CHAIN_FAKE_LOG, JSON.stringify({ argv: process.argv.slice(2), input }) + '\n')
const request = JSON.parse(input)
const say = (report, code) => process.stdout.write(JSON.stringify(report), () => process.exit(code))

if (scenario === 'hang') setInterval(() => {}, 1000)
else if (scenario === 'garbage') process.stdout.write('not json', () => process.exit(0))
else if (scenario === 'outage') {
  say({ mode: 'online', outcome: 'unavailable', endpoint: 'testnet.fastz.cash:443', server: null,
    checks: [{ id: 'server', status: 'unavailable', detail: 'testnet.fastz.cash:443: no connection within 10 seconds.' }],
    records: request.records.map(r => ({ ...r, outcome: 'unavailable', checks: [], facts: {} })) }, 2)
} else {
  const mainnet = scenario === 'mainnet'
  const records = request.records.map(({ label, txid, height, rawHex }) => {
    const mined = chain.get(txid)
    const checks = []
    const add = (id, ok, detail) => checks.push({ id, status: ok ? 'pass' : 'fail', detail })
    if (mainnet) checks.push({ id: 'network', status: 'fail', detail: 'Not checked on the wrong network.' })
    else if (mode === '--offline') {
      add('decode', typeof rawHex === 'string' && rawHex.length > 0, 'bytes decode')
      add('txid', mined !== undefined, 'recomputed ID')
    } else {
      add('block', mined === height, `Block ${height} ${mined === height ? 'lists' : 'does not list'} this transaction ID.`)
      if (request.fetchRaw) add('height', mined === height, `mined at ${mined ?? 'unknown'}`)
    }
    const failed = checks.some(c => c.status === 'fail')
    const outcome = failed ? 'mismatch' : mode === '--offline' ? 'decoded' : 'verified'
    return { label, txid: scenario === 'other-record' ? '00'.repeat(32) : txid, height, outcome, checks,
      facts: { version: 'V6', ironwoodActions: 2, transparentInputs: 0, transparentOutputs: 0, feeZats: 2000 },
      ...(request.includeRaw ? { rawHex: '00' } : {}) }
  })
  const mismatch = mainnet || records.some(r => r.outcome === 'mismatch')
  const outcome = mismatch ? 'mismatch' : mode === '--offline' ? 'decoded' : 'verified'
  const report = mode === '--offline'
    ? { mode: 'offline', outcome, records }
    : { mode: 'online', outcome, endpoint: scenario === 'other-endpoint' ? 'evil.example:443' : 'testnet.fastz.cash:443',
        server: { chain: mainnet ? 'main' : 'test', consensusBranchId: '42e13092', tip: 4757000, version: '0.4.4', vendor: 'fake' },
        checks: [{ id: 'network', status: mainnet ? 'fail' : 'pass', detail: mainnet ? 'The server reports network "main".' : 'The server reports the Zcash test network.' }],
        records }
  // lying-exit reports success but exits as a mismatch.
  say(report, scenario === 'lying-exit' || mismatch ? 1 : 0)
}
