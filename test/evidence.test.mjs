import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { request } from 'node:http'
import { loadEvidence } from '../server/app.mjs'
import { createServer } from '../server/http.mjs'

const network = 'Zcash public testnet'
const example = {
  network, scope: 'Application trial', txid: 'a'.repeat(64), height: 101,
  acknowledged: true, receiverMemoMatched: true,
}
const wallet = {
  network, scope: 'Standalone native wallet trial, independent of the study application',
  consensusBranchId: 'abcd1234',
  payment: {txid: 'b'.repeat(64), height: 102, receiverMemoMatched: false},
}

test('only explicit fields from correctly scoped testnet observations can be published', t => {
  const dir = mkdtempSync(join(tmpdir(), 'evidence-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const application = value => writeFileSync(join(dir, 'application-evidence.json'), JSON.stringify(value))
  const standalone = value => writeFileSync(join(dir, 'testnet-evidence.json'), JSON.stringify(value))
  assert.deepEqual(loadEvidence(dir), {receipts: []})
  application({...example, address: 'private', memo: 'private', consensusBranchId: '12345678'})
  standalone({...wallet, acknowledged: true, payment: {...wallet.payment, address: 'private'}})
  const expected = {scope: 'wallet', network, ...wallet.payment, acknowledged: null, consensusBranchId: 'abcd1234'}
  assert.deepEqual(loadEvidence(dir), {receipts: [{...example, scope: 'application'}, expected]})
  for (const malformed of [
    {txid: 'z'.repeat(64)}, {txid: [example.txid]}, {height: -1}, {height: 0.5}, {scope: wallet.scope},
    {network: 'mainnet'}, {acknowledged: 'yes'}, {receiverMemoMatched: null},
  ]) {
    application({...example, ...malformed})
    assert.deepEqual(loadEvidence(dir), {receipts: [expected]})
  }
  writeFileSync(join(dir, 'application-evidence.json'), '{invalid')
  standalone({...wallet, payment: null})
  assert.deepEqual(loadEvidence(dir), {receipts: []})
})

test('both roles in both modes serve the recorded native trial as a wallet observation', async t => {
  const published = loadEvidence(fileURLToPath(new URL('../docs/', import.meta.url)))
  const native = published.receipts.find(r => r.scope === 'wallet')
  assert.equal(native.height, 4756491)
  assert.equal(native.acknowledged, null)
  const researchUrl = 'http://127.0.0.1:4321'
  const treasuryUrl = 'http://127.0.0.1:4322'
  for (const mode of ['sandbox', 'testnet']) for (const role of ['research', 'treasury']) {
    const origin = role === 'research' ? researchUrl : treasuryUrl
    const server = createServer({role, mode, researchUrl, treasuryUrl, handlers: {evidence: () => published}})
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => new Promise(done => server.close(done)))
    const response = await new Promise((resolve, reject) => {
      const req = request({
        hostname: '127.0.0.1', port: server.address().port, path: '/api/evidence', method: 'POST',
        headers: {origin, host: new URL(origin).host, 'Content-Type': 'application/json'},
      }, resolve)
      req.on('error', reject)
      req.end('{}')
    })
    assert.equal(response.statusCode, 200)
    let body = ''
    for await (const chunk of response) body += chunk
    assert.deepEqual(JSON.parse(body), published)
  }
})
