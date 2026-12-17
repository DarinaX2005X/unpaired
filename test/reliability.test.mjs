// Fast checks of the pure invariant functions behind tools/verify/reliability.mjs.
// The reliability run itself starts a server and is not part of npm test.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claimInvariants, ledgerInvariants, parseOptions, storeInvariants } from '../tools/verify/reliability.mjs'
import { Refusal, localTarget } from '../tools/verify/lib.mjs'

const reward = 250000

test('claim invariants accept one claim per ticket and catch escaped duplicates', () => {
  const clean = [
    {ticket: 0, variant: 0, status: 200, paymentId: 'p0'},
    {ticket: 0, variant: 0, status: 200, paymentId: 'p0'},
    {ticket: 0, variant: 1, status: 409, code: 'USED'},
    {ticket: 1, variant: 0, status: 200, paymentId: 'p1'},
    {ticket: 2, variant: 0, status: 409, code: 'RECEIPT_USED'},
    {ticket: 3, variant: 0, status: null},
  ]
  assert.deepEqual(claimInvariants(clean), [])
  assert.match(claimInvariants([...clean, {ticket: 0, variant: 2, status: 200, paymentId: 'p9'}]).join(),
    /more than one payment.*more than one distinct claim/)
  assert.match(claimInvariants([...clean, {ticket: 1, variant: 1, status: 200, paymentId: 'p1'}]).join(), /more than one distinct claim/)
  assert.match(claimInvariants([...clean, {ticket: 4, variant: 0, status: 200, paymentId: 'p0'}]).join(), /shared between tickets/)
  assert.match(claimInvariants([...clean, {ticket: 5, variant: 0, status: 500, code: 'INTERNAL'}]).join(), /neither a payment/)
  assert.match(claimInvariants([{ticket: 0, variant: 0, status: 409, code: 'RECEIPT_USED'}], ['USED']).join(), /neither a payment/)
})

test('ledger invariants conserve budget and tie every payment to one accepted claim', () => {
  const payments = [
    {id: 'a', amount: reward, state: 'confirmed'},
    {id: 'b', amount: reward, state: 'submitted'},
    {id: 'c', amount: reward, state: 'queued'},
  ]
  const claimed = new Map([[0, 'a'], [1, 'b'], [2, 'c']])
  const fund = {reward, capacity: 4, claimed: 3, confirmed: 1}
  const clean = ledgerInvariants({payments, claimed, fund, reward, capacity: 4, balanceDrop: 2 * reward})
  assert.deepEqual(clean.reasons, [])
  assert.deepEqual(clean.budget, {committed: 4 * reward, paid: reward, reserved: 2 * reward, remaining: reward})

  const check = changes => ledgerInvariants({payments, claimed, fund, reward, capacity: 4, balanceDrop: 2 * reward, ...changes}).reasons.join()
  assert.match(check({payments: [...payments, {id: 'd', amount: reward, state: 'queued'}]}), /escaped duplicates/)
  assert.match(check({claimed: new Map([[0, 'a'], [1, 'b'], [2, 'c'], [3, 'e']])}), /no payment in the ledger/)
  assert.match(check({claimed: new Map([[0, 'a'], [1, 'a'], [2, 'c']])}), /same payment/)
  assert.match(check({balanceDrop: 3 * reward}), /sandbox balance moved/)
  assert.match(check({capacity: 2}), /more payments than the study capacity/)
  assert.match(check({payments: payments.map(p => ({...p, amount: reward + 1}))}), /fixed reward/)
  assert.match(check({payments: [{...payments[0], state: 'processing'}, ...payments.slice(1)]}), /stuck in processing/)
  assert.match(check({fund: {...fund, confirmed: 2}}), /fund counters/)
})

test('store invariants match serials, receipts and wallet transfers row for row', () => {
  const pay = (id, serial, receipt, state = 'confirmed') =>
    ({id, policy: 's', serial_hash: serial, receipt_hash: receipt, address: 'addr-' + id, state, txid: 'tx-' + id, height: 7})
  const payments = [pay('a', 's1', 'r1'), pay('b', 's2', 'r2'), {...pay('x', 'sx', 'rx'), policy: 'other'}]
  const sent = id => ({id, address: 'addr-' + id, amount: reward, txid: 'tx-' + id, height: 7})
  const simulated = [sent('a'), sent('b'), sent('x')]
  const base = {payments, simulated, policy: 's', serials: new Set(['s1', 's2']), receipts: new Set(['r1', 'r2']), reward}
  const clean = storeInvariants(base)
  assert.deepEqual(clean.reasons, [])
  assert.equal(clean.paid, 2 * reward)

  const check = changes => storeInvariants({...base, ...changes}).reasons.join()
  assert.match(check({payments: [...payments, pay('c', 's1', 'r3')]}), /serial is paid more than once/)
  assert.match(check({serials: new Set(['s1', 's2', 's3'])}), /serials differ/)
  assert.match(check({receipts: new Set(['r1'])}), /receipts differ/)
  assert.match(check({simulated: [...simulated, sent('ghost')]}), /no ledger payment/)
  assert.match(check({simulated: [sent('a')]}), /exactly one wallet transfer/)
  assert.match(check({simulated: [sent('a'), {...sent('b'), amount: 2 * reward}, sent('x')]}), /exactly one wallet transfer/)
  assert.match(check({payments: [pay('a', 's1', 'r1'), pay('b', 's2', 'r2', 'queued')]}), /unconfirmed payment already has/)
})

test('the run refuses remote hosts, the demo ports, other modes and oversized cohorts', () => {
  assert.deepEqual(parseOptions([], {}), {cohort: 24, burst: 20, help: false})
  assert.deepEqual(parseOptions(['--cohort', '30', '--burst=5'], {UNPAIRED_MODE: 'sandbox'}), {cohort: 30, burst: 5, help: false})
  assert.throws(() => parseOptions([], {UNPAIRED_MODE: 'testnet'}), Refusal)
  for (const flag of ['--host', '--url=http://example.com', '--treasury-url', '--port', '--mode', '--wallet'])
    assert.throws(() => parseOptions([flag, 'x'], {}), Refusal)
  for (const args of [['--cohort', '1000'], ['--cohort', '5'], ['--burst', '1'], ['--burst', 'x'], ['--cohort'], ['--other']])
    assert.throws(() => parseOptions(args, {}), error => !(error instanceof Refusal))
  assert.equal(localTarget('http://127.0.0.1:5000'), 'http://127.0.0.1:5000')
  for (const origin of ['http://127.0.0.1:4321', 'http://127.0.0.1:4322', 'http://10.0.0.2:5000',
    'https://127.0.0.1:5000', 'http://example.com', 'not a url'])
    assert.throws(() => localTarget(origin), Refusal)
})
