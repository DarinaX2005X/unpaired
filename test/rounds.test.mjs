// Findings and rounds: a researcher records what the answers show, ships a change and runs the study again.
// Findings live in Research only. Rounds are linked inside the hashed publish setup.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { request } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { createResearch, findingLimit, quoteLimit } from '../server/research.mjs'
import { createTreasury } from '../server/treasury.mjs'
import { createServer } from '../server/http.mjs'
import { invitationHash } from '../shared/invitations.mjs'
import { blind, finish } from '../shared/tickets.mjs'

const secret = () => randomBytes(32).toString('base64url')
const closes = Date.now() + 3600000
const options = ['Moves funds', 'Hides balance', 'Blocks strangers']
const setup = {
  title: 'Synthetic setting', intro: 'Synthetic intro.', task: 'Read the setting.', capacity: 12, reward: 10000,
  closes, claimOpens: 0, claimExpires: closes + 3600000, memoTest: false,
  questions: [
    {id: 'meaning', type: 'choice', prompt: 'What does it do?', options, required: true},
    {id: 'sure', type: 'rating', prompt: 'How sure?', required: true},
    {id: 'why', type: 'text', prompt: 'Why?', required: false},
  ],
}

function fixture(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const policies = new Map()
  const bridge = {publish: p => policies.set(p.id, p), close() {}, stats: () => ({claimed: 0, submitted: 0, confirmed: 0, acknowledged: 0})}
  return {db, policies, bridge, r: createResearch(db, bridge)}
}

// Synthetic answers without blind signatures: [choice index, rating, text].
async function answer(r, id, rows) {
  const keys = rows.map(() => secret())
  const threads = await r._exampleResponses(id, rows.map(([meaning, sure, why], i) => ({
    returnKey: keys[i], answers: {meaning: options[meaning], sure, ...(why ? {why} : {})},
  })))
  return {threads, keys}
}
const misread = {questionId: 'meaning', values: options.slice(1)}

test('a finding is created once, edited at its revision and kept within its bounds', async t => {
  const {r} = fixture(t)
  const {id} = await r.publish({setup}, true)
  const other = await r.publish({setup}, true)
  const {threads, keys} = await answer(r, id, [[1, '2', 'Shield sounds like a screen protector.'], [0, '4'], [2, '1', 'A firewall.']])
  const [foreign] = (await answer(r, other.id, [[1, '3', 'Shield sounds like a screen protector.']])).threads
  await r.followup({id, threadId: threads[1], text: 'What did you expect?'})
  await r.respond({returnKey: keys[1], text: 'I expected it to say where the money goes.'})

  const finding = {id: 'f1', statement: 'Two of three misread the switch.', metric: misread,
    quotes: [{threadId: threads[0], text: 'screen protector'}, {threadId: threads[1], text: 'say where the money goes'}]}
  const saved = await r.saveFinding({id, finding})
  assert.deepEqual([saved.status, saved.revision, saved.measure], ['open', 1, {count: 2, total: 3}])
  // A lost reply is replayed with the same content and changes nothing.
  assert.deepEqual(await r.saveFinding({id, finding}), saved)
  await assert.rejects(r.saveFinding({id, finding: {...finding, statement: 'Different'}}), {code: 'CONFLICT'})
  const edited = await r.saveFinding({id, finding: {...finding, statement: 'Most misread the switch.'}, revision: 1})
  assert.equal(edited.revision, 2)
  // A tab that read revision 1 cannot overwrite revision 2, but can replay the save it already made.
  await assert.rejects(r.saveFinding({id, finding: {...finding, statement: 'Stale'}, revision: 1}), {code: 'CONFLICT'})
  assert.equal((await r.saveFinding({id, finding: {...finding, statement: 'Most misread the switch.'}, revision: 1})).revision, 2)
  assert.deepEqual((await r.results({id})).findings.map(f => f.statement), ['Most misread the switch.'])

  // Shape and bounds.
  const reject = (patch, code) => assert.rejects(r.saveFinding({id, finding: {...finding, id: 'x', ...patch}}), {code})
  await reject({statement: 'x'.repeat(281)}, 'BAD_INPUT')
  await reject({statement: '  '}, 'BAD_INPUT')
  await reject({quotes: Array.from({length: quoteLimit + 1}, (_, i) => ({threadId: threads[0], text: 'Shield'.slice(0, i + 1)}))}, 'BAD_INPUT')
  await reject({quotes: [{threadId: threads[0], text: 'x'.repeat(301)}]}, 'BAD_INPUT')
  await reject({quotes: [finding.quotes[0], finding.quotes[0]]}, 'BAD_INPUT')
  await reject({address: 'never'}, 'BAD_INPUT')
  await reject({id: '__proto__'}, 'BAD_INPUT')
  // Quotes must be a participant's own words in this study, never the researcher's message or another study.
  await reject({quotes: [{threadId: threads[1], text: 'What did you expect?'}]}, 'QUOTE')
  await reject({quotes: [{threadId: foreign, text: 'screen protector'}]}, 'QUOTE')
  await reject({quotes: [{threadId: threads[0], text: 'invented words'}]}, 'QUOTE')
  // Counts come from real answer values of a rating or choice question.
  await reject({metric: {questionId: 'why', values: ['A firewall.']}}, 'FINDING')
  await reject({metric: {questionId: 'meaning', values: ['Not an option']}}, 'FINDING')
  await reject({metric: {questionId: 'sure', values: ['6']}}, 'FINDING')
  await reject({metric: {questionId: 'missing', values: ['1']}}, 'FINDING')
  await reject({metric: {questionId: 'meaning', values: [options[1], options[1]]}}, 'FINDING')
  await reject({metric: {count: 4, total: 3}}, 'FINDING')
  await reject({metric: {count: 2, total: 4}}, 'FINDING')
  await reject({metric: {count: 1.5, total: 3}}, 'BAD_INPUT')
  assert.equal((await r.saveFinding({id, finding: {...finding, id: 'manual', metric: {count: 2, total: 3}}})).measure.count, 2)
  assert.equal((await r.saveFinding({id, finding: {...finding, id: 'plain', metric: null, quotes: []}})).measure, null)
  await assert.rejects(r.saveFinding({id: 'missing', finding}), {code: 'NOT_FOUND'})

  // At most findingLimit per study.
  for (let i = 3; i < findingLimit; i++) await r.saveFinding({id, finding: {...finding, id: 'n' + i}})
  await assert.rejects(r.saveFinding({id, finding: {...finding, id: 'over'}}), {code: 'FINDING_LIMIT'})
  assert.equal((await r.results({id})).findings.length, findingLimit)
  assert.deepEqual(await r.removeFinding({id, findingId: 'n3'}), {removed: true})
  assert.deepEqual(await r.removeFinding({id, findingId: 'n3'}), {removed: false})
  await assert.rejects(r.saveFinding({id, finding: {...finding, id: 'n3'}, revision: 1}), {code: 'CONFLICT'})
  assert.equal((await r.saveFinding({id, finding: {...finding, id: 'over'}})).revision, 1)
})

test('a round is linked inside the publish request, replays exactly once and hides its note from participants', async t => {
  const {r, db, policies} = fixture(t)
  const first = await r.publish({setup})
  assert.deepEqual(first.round, {projectId: first.id, ordinal: 1, previousId: null, changeNote: null, nextId: null})
  const changeNote = 'Renamed the switch.'
  const requestId = secret()
  const next = {...setup, round: {previousId: first.id, changeNote}}
  const second = await r.publish({setup: next, requestId})
  assert.deepEqual(second.round, {projectId: first.id, ordinal: 2, previousId: first.id, changeNote, nextId: null})
  assert.equal((await r.publish({setup: next, requestId})).id, second.id)
  await assert.rejects(r.publish({setup: {...next, round: {previousId: first.id, changeNote: 'Other'}}, requestId}), {code: 'REQUEST_REUSED'})
  assert.equal((await r.results({id: first.id})).study.round.nextId, second.id)

  // A missing predecessor is a definitive rejection that creates nothing.
  const count = () => db.prepare('SELECT count(*) AS n FROM studies').get().n
  const before = count()
  await assert.rejects(r.publish({setup: {...setup, round: {previousId: 'nothing', changeNote}}, requestId: secret()}), {code: 'BAD_INPUT'})
  for (const round of [{previousId: first.id}, {previousId: first.id, changeNote: ''}, {previousId: first.id, changeNote: 'x'.repeat(501)},
    {previousId: first.id, changeNote, projectId: first.id}]) {
    await assert.rejects(r.publish({setup: {...setup, round}}), {code: 'BAD_INPUT'})
  }
  assert.equal(count(), before)

  // Concurrent rounds of one project get distinct ordinals, also when both follow the same round.
  const [a, b] = await Promise.all([1, 2].map(n => r.publish({setup: {...setup, round: {previousId: second.id, changeNote: 'Change ' + n}}})))
  assert.deepEqual([a.round.ordinal, b.round.ordinal].sort(), [3, 4])
  const branch = await r.publish({setup: {...setup, round: {previousId: first.id, changeNote: 'Another idea'}}})
  assert.deepEqual([branch.round.ordinal, branch.round.previousId, branch.round.projectId], [5, first.id, first.id])

  // Participants, Treasury and the stored setup never carry round metadata.
  const token = secret()
  await r.invite({id: second.id, hashes: [await invitationHash(token)]})
  const session = await r.enter({token})
  assert.equal(session.round, undefined)
  assert.ok(!JSON.stringify(session).includes(changeNote))
  assert.ok(!JSON.stringify([...policies.values()]).includes(changeNote))
  assert.ok(!db.prepare('SELECT setup FROM studies WHERE id=?').get(second.id).setup.includes(changeNote))
  // Each round has its own key and its own Treasury policy.
  assert.notEqual(policies.get(second.id).publicKey.n, policies.get(first.id).publicKey.n)
  assert.equal(db.prepare('SELECT count(*) AS n FROM invitations WHERE study=?').get(first.id).n, 0)
})

test('compare reports each round’s counts, the change between them and every earlier finding before and after', async t => {
  const {r} = fixture(t)
  const first = await r.publish({setup}, true)
  await answer(r, first.id, [[1, '2'], [1, '3'], [2, '2'], [0, '4'], [1, '1', 'Shield means hide.'], [0, '5'], [2, '3'], [1, '2']])
  await r.saveFinding({id: first.id, finding: {id: 'misread', statement: 'Most misread it.', metric: misread, quotes: []}})
  await r.saveFinding({id: first.id, finding: {id: 'manual', statement: 'Two hesitated.', metric: {count: 2, total: 8}, quotes: []}})
  // The second round rewords one question, drops the text question and adds a new one.
  const questions = [{...setup.questions[0], prompt: 'What does the renamed switch do?'}, setup.questions[1],
    {id: 'more', type: 'text', prompt: 'Anything else?', required: false}]
  const changeNote = 'Renamed the switch.'
  const second = await r.publish({setup: {...setup, questions, round: {previousId: first.id, changeNote}}}, true)
  await assert.rejects(r.compareRounds({id: first.id}), {code: 'NOT_FOUND'})
  let view = await r.compareRounds({id: second.id})
  assert.equal(view.changeNote, changeNote)
  assert.deepEqual([view.previous.ordinal, view.current.ordinal, view.previous.responses, view.current.responses], [1, 2, 8, 0])
  // Before any answers, the later side is empty rather than zero percent of nothing.
  assert.deepEqual(view.findings.find(f => f.id === 'misread').after, {count: 0, total: 0})

  await answer(r, second.id, [[0, '4'], [0, '5'], [1, '3'], [0, '4'], [0, '4']])
  view = await r.compareRounds({id: second.id})
  const meaning = view.questions.find(q => q.id === 'meaning')
  assert.equal(meaning.previousPrompt, 'What does it do?')
  assert.deepEqual(meaning.before.counts.map(c => c.count), [2, 4, 2])
  assert.deepEqual(meaning.after.counts.map(c => c.count), [4, 1, 0])
  const sure = view.questions.find(q => q.id === 'sure')
  assert.deepEqual([sure.before.average, sure.after.average, sure.previousPrompt], [2.75, 4, null])
  assert.equal(sure.before.counts.reduce((n, c) => n + c.count, 0), 8)
  assert.deepEqual(view.questions.find(q => q.id === 'why').after, null)
  assert.deepEqual(view.questions.find(q => q.id === 'why').before, {answered: 1, skipped: 7})
  assert.deepEqual(view.questions.find(q => q.id === 'more').before, null)
  const misreadView = view.findings.find(f => f.id === 'misread')
  assert.deepEqual([misreadView.before, misreadView.after], [{count: 6, total: 8}, {count: 1, total: 5}])
  // A hand count has no later value until the researcher checks it in the later round.
  assert.equal(view.findings.find(f => f.id === 'manual').after, null)
})

test('a finding moves from open to addressed to verified or persisting, only against a later round', async t => {
  const {r} = fixture(t)
  const first = await r.publish({setup}, true)
  await answer(r, first.id, [[1, '2'], [1, '3'], [0, '4']])
  const finding = {id: 'misread', statement: 'Most misread it.', metric: misread, quotes: []}
  await r.saveFinding({id: first.id, finding})
  await r.saveFinding({id: first.id, finding: {...finding, id: 'manual', metric: {count: 1, total: 3}}})
  const second = await r.publish({setup: {...setup, round: {previousId: first.id, changeNote: 'Renamed'}}}, true)
  const unrelated = await r.publish({setup}, true)
  const check = (patch = {}) => r.checkFinding({id: first.id, findingId: 'misread', roundId: second.id, outcome: 'verified', ...patch})

  await assert.rejects(check(), {code: 'FINDING_STATE'})
  const addressed = await r.addressFinding({id: first.id, findingId: 'misread', changeNote: 'Renamed the switch.'})
  assert.deepEqual([addressed.status, addressed.changeNote], ['addressed', 'Renamed the switch.'])
  assert.deepEqual(await r.addressFinding({id: first.id, findingId: 'misread', changeNote: 'Renamed the switch.'}), addressed)
  await assert.rejects(r.addressFinding({id: first.id, findingId: 'misread', changeNote: ''}), {code: 'BAD_INPUT'})
  await assert.rejects(r.addressFinding({id: first.id, findingId: 'nothing', changeNote: 'x'}), {code: 'NOT_FOUND'})
  // Only a later round of the same project can confirm a change, and it needs answers to count.
  await assert.rejects(check({roundId: first.id}), {code: 'ROUND'})
  await assert.rejects(check({roundId: unrelated.id}), {code: 'ROUND'})
  await assert.rejects(check({roundId: 'missing'}), {code: 'ROUND'})
  await assert.rejects(check(), {code: 'NO_ANSWERS'})
  await answer(r, second.id, [[0, '4'], [1, '4'], [0, '5'], [0, '5']])
  // A counted metric is measured, never typed in.
  await assert.rejects(check({count: 0, total: 4}), {code: 'BAD_INPUT'})
  await assert.rejects(check({outcome: 'fixed'}), {code: 'BAD_INPUT'})
  const verified = await check()
  assert.equal(verified.status, 'verified')
  assert.deepEqual([verified.check.roundId, verified.check.count, verified.check.total], [second.id, 1, 4])
  assert.equal((await check()).revision, verified.revision)
  const persists = await check({outcome: 'persists'})
  assert.equal(persists.status, 'persists')
  assert.equal((await r.addressFinding({id: first.id, findingId: 'misread', changeNote: 'Added a line.'})).check, null)
  await check()
  await assert.rejects(r.addressFinding({id: first.id, findingId: 'misread', changeNote: 'Again'}), {code: 'FINDING_STATE'})
  // Recounting a checked finding sends it back for a new check.
  const current = (await r.results({id: first.id})).findings.find(f => f.id === 'misread')
  const recount = await r.saveFinding({id: first.id, finding: {...finding, metric: {questionId: 'meaning', values: [options[1]]}}, revision: current.revision})
  assert.deepEqual([recount.status, recount.check], ['addressed', null])

  // A hand count is checked with a count from the later round, within its responses.
  await r.addressFinding({id: first.id, findingId: 'manual', changeNote: 'Renamed'})
  const manual = patch => r.checkFinding({id: first.id, findingId: 'manual', roundId: second.id, outcome: 'verified', ...patch})
  await assert.rejects(manual(), {code: 'BAD_INPUT'})
  await assert.rejects(manual({count: 1}), {code: 'BAD_INPUT'})
  await assert.rejects(manual({count: 3, total: 2}), {code: 'FINDING'})
  await assert.rejects(manual({count: 1, total: 5}), {code: 'FINDING'})
  assert.deepEqual((await manual({count: 0, total: 4})).check.count, 0)
  assert.deepEqual((await r.compareRounds({id: second.id})).findings.find(f => f.id === 'manual').after, {count: 0, total: 4})
})

test('stores from before rounds and findings gain both tables and keep their studies as first rounds', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`CREATE TABLE studies (
      id TEXT PRIMARY KEY, setup TEXT NOT NULL, created INTEGER NOT NULL,
      example INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0,
      publicJwk TEXT NOT NULL, privateJwk TEXT NOT NULL
    ) STRICT;`)
  db.prepare(`INSERT INTO studies(id,setup,created,example,publicJwk,privateJwk) VALUES('legacy',?,1,0,'{}','{}')`)
    .run(JSON.stringify(setup))
  const bridge = {publish() {}, close() {}, stats: () => ({claimed: 0, submitted: 0, confirmed: 0, acknowledged: 0})}
  const r = createResearch(db, bridge)
  // Opening twice is harmless.
  createResearch(db, bridge)
  const [legacy] = await r.studies({})
  assert.deepEqual(legacy.round, {projectId: 'legacy', ordinal: 1, previousId: null, changeNote: null, nextId: null})
  assert.deepEqual((await r.results({id: 'legacy'})).findings, [])
  const next = await r.publish({setup: {...setup, round: {previousId: 'legacy', changeNote: 'Changed'}}})
  assert.deepEqual([next.round.projectId, next.round.ordinal], ['legacy', 2])
  assert.deepEqual(db.prepare('SELECT study,ordinal FROM rounds ORDER BY ordinal').all().map(row => ({...row})),
    [{study: 'legacy', ordinal: 1}, {study: next.id, ordinal: 2}])
  await r.saveFinding({id: 'legacy', finding: {id: 'f', statement: 'Legacy finding.', metric: null, quotes: []}})
  assert.equal((await r.results({id: 'legacy'})).findings.length, 1)
})

test('findings and change notes stay in Research: Treasury never stores, serves or exports them', async t => {
  const dbs = [new DatabaseSync(':memory:'), new DatabaseSync(':memory:')]
  t.after(() => dbs.forEach(db => db.close()))
  const wallet = {mode: 'testnet', validate: async a => a.startsWith('shielded-'), balance: async () => 1000000,
    send: async () => ({txid: 'a'.repeat(64)}), lookup: async () => ({state: 'confirmed', txid: 'a'.repeat(64), height: 7})}
  const treasury = createTreasury(dbs[1], wallet)
  const r = createResearch(dbs[0], {publish: treasury._publish, close: treasury._close, stats: treasury._stats})
  const marker = 'synthetic-finding-' + secret()
  const note = 'synthetic-change-' + secret()
  const words = 'synthetic-answer-' + secret()
  const first = await r.publish({setup: {...setup, questions: [setup.questions[2]]}})
  const token = secret()
  await r.invite({id: first.id, hashes: [await invitationHash(token)]})
  const session = await r.enter({token})
  const key = await crypto.subtle.importKey('jwk', session.publicKey, {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
  const {request: blinded, state} = await blind(key, first.id)
  const {reply} = await r.submit({token, returnKey: secret(), request: blinded, answers: {why: words}})
  const [thread] = (await r.results({id: first.id})).threads
  await r.saveFinding({id: first.id, finding: {id: 'f', statement: marker, metric: {count: 1, total: 1}, quotes: [{threadId: thread.id, text: words}]}})
  await r.addressFinding({id: first.id, findingId: 'f', changeNote: note})
  const second = await r.publish({setup: {...setup, round: {previousId: first.id, changeNote: note}}})
  const pass = {policy: first.id, ticket: await finish(key, state, reply)}
  const payment = await treasury.redeem({pass, address: 'shielded-' + secret(), receiptKey: secret()})
  await treasury.approve({id: payment.id})
  await treasury.reconcile({id: payment.id})

  const treasuryText = JSON.stringify([await treasury.treasury({}), await treasury.finance({id: first.id}),
    await treasury.finance({id: second.id}), dbs[1].prepare('SELECT * FROM sqlite_master').all(),
    ...['funds', 'payments'].map(table => dbs[1].prepare('SELECT * FROM ' + table).all())])
  for (const value of [marker, note, words, thread.id]) assert.ok(!treasuryText.includes(value))
  // Negative control: the same check finds a planted value.
  assert.ok((treasuryText + marker).includes(marker))
  // Research exports keep the quoted words but not the thread they came from.
  const report = JSON.stringify(await r.report({id: first.id}))
  assert.ok(report.includes(marker) && report.includes(words))
  assert.ok(!report.includes(thread.id))

  // Treasury does not route the new verbs, and Research serves them only to its own operator.
  const tokens = {research: secret(), treasury: secret()}
  const urls = {research: 'http://127.0.0.1:4321', treasury: 'http://127.0.0.1:4322'}
  const call = async (role, handlers, verb, auth) => {
    const server = createServer({role, mode: 'testnet', researchUrl: urls.research, treasuryUrl: urls.treasury, handlers, adminToken: tokens[role]})
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      return await new Promise((resolve, reject) => {
        const req = request({hostname: '127.0.0.1', port: server.address().port, method: 'POST', path: '/api/' + verb,
          headers: {host: new URL(urls[role]).host, origin: urls[role], 'content-type': 'application/json',
            ...(auth ? {authorization: 'Bearer ' + tokens[auth]} : {})}},
        res => { res.resume(); res.on('end', () => resolve(res.statusCode)) })
        req.on('error', reject)
        req.end(JSON.stringify({id: first.id}))
      })
    } finally {
      await new Promise(done => server.close(done))
    }
  }
  for (const verb of ['saveFinding', 'addressFinding', 'checkFinding', 'removeFinding', 'compareRounds']) {
    for (const auth of [undefined, 'treasury']) assert.equal(await call('treasury', {...treasury, ...r}, verb, auth), 404, verb)
    for (const auth of [undefined, 'treasury']) assert.equal(await call('research', r, verb, auth), 403, verb)
  }
  assert.equal(await call('research', r, 'compareRounds', 'research'), 404)
  assert.equal(await call('research', r, '_exampleResponses', 'research'), 404)
})

test('synthetic example responses are written only to example studies and can never claim a reward', async t => {
  const {r} = fixture(t)
  const live = await r.publish({setup})
  await assert.rejects(answer(r, live.id, [[0, '3']]), /Only example studies/)
  const example = await r.publish({setup: {...setup, capacity: 2}}, true)
  await assert.rejects(answer(r, example.id, [[0, '3'], [0, '3'], [0, '3']]), /too few slots/)
  await assert.rejects(answer(r, example.id, [[0, '9']]), {code: 'BAD_INPUT'})
  assert.equal((await r.results({id: example.id})).threads.length, 0)
  const {keys} = await answer(r, example.id, [[0, '3', 'Fine.']])
  // The participant side still works through the conversation pass.
  assert.equal((await r.respond({returnKey: keys[0], text: 'Hello'})).messages.length, 1)
})

test('decisions bind to the reviewed response and memo totals, survive retries and stay private', async t => {
  const {r, bridge, policies} = fixture(t)
  const release = {...setup, memoTest:true}
  const first = await r.publish({setup:release}, true)
  const second = await r.publish({setup:{...release,round:{previousId:first.id,changeNote:'Reworded'}}}, true)
  const {keys} = await answer(r,first.id,[[1,'4'],[0,'5']])
  await answer(r,second.id,[[0,'3']])
  let returns = 0
  bridge.stats = () => ({claimed:1, submitted:1, confirmed:1, acknowledged:returns})
  const finding = {id:'signal',statement:'A label was unclear.',metric:misread,quotes:[]}
  await r.saveFinding({id:first.id,finding})
  const start = await r.addressFinding({id:first.id,findingId:finding.id,changeNote:'Reworded'})
  const memo = {confirmed:1,acknowledged:0}
  const review = {revision:start.revision,reason:'Private next step',previous:{responses:2,memo},current:{responses:1,memo}}
  const input = {id:first.id,findingId:finding.id,roundId:second.id,outcome:'persists',review}
  const check = override => r.checkFinding({...input,review:{...review,...override}})
  await assert.rejects(check({current:{responses:0,memo}}),{code:'REVIEW_CHANGED'})
  await assert.rejects(check({current:{responses:1,memo:{...memo,address:'misfiled'}}}),{code:'BAD_INPUT'})
  await assert.rejects(check({reason:'https://site.invalid/#pass/'+secret()}),{code:'PRIVATE_TEXT'})
  const saved = await check()
  assert.deepEqual(saved.check.review,{...review,baseline:{count:1,total:2}})
  assert.deepEqual([saved.check.count,saved.check.total],[0,1])
  assert.deepEqual(await check(),saved)
  await assert.rejects(check({reason:'Overwrite from stale tab'}),{code:'REVIEW_CHANGED'})
  await assert.rejects(r.checkFinding({...input,review:undefined}),{code:'REVIEW_CHANGED'})
  returns = 1
  await assert.rejects(check({revision:saved.revision}),{code:'REVIEW_CHANGED'})
  await answer(r,second.id,[[2,'2']])
  assert.deepEqual(await check(),saved)
  const compare = await r.compareRounds({id:second.id})
  assert.deepEqual(compare.findings[0].after,{count:1,total:2})
  assert.equal(compare.findings[0].check.total,1)
  assert.equal(compare.findings[0].check.review.current.memo.acknowledged,0)
  assert.equal((await r.report({id:first.id})).findings[0].check.review.reason,review.reason)
  assert.ok(!JSON.stringify(await r.conversation({returnKey:keys[0]})).includes(review.reason))
  assert.ok(!JSON.stringify([...policies.values()]).includes(review.reason))
  const now = {confirmed:1,acknowledged:1}
  const fresh = await check({revision:saved.revision,previous:{responses:2,memo:now},current:{responses:2,memo:now}})
  assert.equal(fresh.revision,saved.revision+1)
  assert.equal(fresh.check.total,2)
})
