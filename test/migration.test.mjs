// Stores written by older releases keep their data and keep working with the current server.
// Each fixture is a synthetic sandbox store produced by test/fixtures/migration-generate.mjs
// from the server code of an older commit. Nothing here reads the operator's data directory.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { start } from '../server/app.mjs'
import { roundsTitle } from '../server/seed.mjs'
import { invitationHash } from '../shared/invitations.mjs'
import { blind, finish } from '../shared/tickets.mjs'

const secret = () => randomBytes(32).toString('base64url')
const fixture = commit => JSON.parse(readFileSync(new URL('./fixtures/migration-' + commit + '.json', import.meta.url), 'utf8'))

// Recreates each store with its original schema text and rows, in the original row order.
function restore(dir, stores) {
  for (const [name, {schema, tables}] of Object.entries(stores)) {
    const db = new DatabaseSync(join(dir, name + '.sqlite'))
    try {
      db.exec('BEGIN')
      for (const sql of schema) db.exec(sql)
      for (const [table, rows] of Object.entries(tables)) {
        for (const row of rows) {
          const keys = Object.keys(row)
          db.prepare('INSERT INTO "' + table + '"(' + keys.map(k => '"' + k + '"').join(',') + ') VALUES (' +
            keys.map(() => '?').join(',') + ')').run(...keys.map(k => row[k]?.blob ? Buffer.from(row[k].blob, 'hex') : row[k]))
        }
      }
      db.exec('COMMIT')
    } finally {
      db.close()
    }
  }
}

const client = origin => async (verb, body = {}, expected = 200) => {
  const response = await fetch(origin + '/api/' + verb, {
    method: 'POST', headers: {origin, connection: 'close', 'Content-Type': 'application/json'}, body: JSON.stringify(body),
  })
  const data = await response.json()
  assert.equal(response.status, expected, verb + ' returned ' + (data.code ?? response.status))
  return data
}

// Example studies close 30 days after the fixture was written, so only their status may differ.
const view = s => ({id: s.id, title: s.title, example: s.example, invited: s.invited, responses: s.responses,
  status: s.example ? 'any' : s.status, stats: s.stats, questions: s.questions, reward: s.reward, capacity: s.capacity})
const sortThreads = threads => threads.map(t => ({id: t.id, answers: t.answers, messages: t.messages}))
  .sort((a, b) => a.id < b.id ? -1 : 1)

for (const commit of ['1b315ba', 'f962cc2']) {
  test('a synthetic store written by ' + commit + ' loads, keeps its data and continues', async t => {
    const old = fixture(commit)
    assert.equal(old.commit, commit)
    const dir = mkdtempSync(join(tmpdir(), 'unpaired-migrate-'))
    mkdirSync(join(dir, 'sandbox'))
    restore(join(dir, 'sandbox'), old.stores)
    let app
    t.after(async () => {
      await app?.close()
      rmSync(dir, {recursive: true, force: true})
    })
    app = await start({
      UNPAIRED_DATA_DIR: dir,
      UNPAIRED_RESEARCH_PORT: randomInt(15000, 25000), UNPAIRED_TREASURY_PORT: randomInt(25000, 35000),
    })
    const r = client(app.researchUrl)
    const p = client(app.treasuryUrl)
    const {ids, secrets, before} = old

    // Every study, count and payment statistic is unchanged, and no example was re-created.
    // The upgrade adds the two-round example once, as the newest studies, and leaves older studies as first rounds.
    const all = await r('studies')
    const added = all.filter(s => s.example && s.title === roundsTitle)
    assert.deepEqual(added.map(s => s.round.ordinal).sort(), [1, 2])
    const studies = all.filter(s => !added.includes(s))
    assert.deepEqual(studies.map(view), before.studies.map(view))
    assert.ok(studies.every(s => s.round.ordinal === 1 && s.round.previousId === null && s.round.projectId === s.id))
    for (const key of ['open', 'closed']) {
      const now = await r('results', {id: ids[key]})
      assert.deepEqual(sortThreads(now.threads), sortThreads(before.results[key].threads))
    }
    assert.deepEqual(await p('receipt', {receiptKey: secrets.paid.receiptKey}), before.receipt)

    // Participants from the old release keep their conversation and their exact reply.
    const {paid, unredeemed, earlier} = secrets
    assert.equal((await r('conversation', {returnKey: paid.returnKey})).messages.length, 2)
    const answer = await r('respond', {returnKey: paid.returnKey, text: 'Synthetic answer after upgrade'})
    assert.equal(answer.messages.at(-1).text, 'Synthetic answer after upgrade')
    for (const prior of [unredeemed, earlier]) {
      const {token, answers, request, returnKey, reply} = prior
      assert.equal((await r('submit', {token, answers, request, returnKey})).reply, reply)
      assert.equal((await r('submit', {token, answers, request, returnKey: secret()}, 409)).code, 'USED')
    }

    // A ticket issued by the old release and never redeemed is paid exactly once.
    assert.equal((await p('inspect', {pass: unredeemed.pass})).reward, 20000)
    const {address} = await p('demoWallet')
    const claim = {pass: unredeemed.pass, address, receiptKey: secret()}
    const payment = await p('redeem', claim)
    assert.equal(payment.state, 'queued')
    assert.deepEqual(await p('redeem', claim), payment)
    assert.equal((await p('redeem', {...claim, receiptKey: secret()}, 409)).code, 'USED')
    assert.equal((await p('approve', {id: payment.id})).state, 'submitted')
    assert.equal((await p('reconcile', {id: payment.id})).state, 'confirmed')
    // The ticket that was already paid stays paid once.
    assert.equal((await p('redeem', {pass: paid.pass, address, receiptKey: secret()}, 409)).code, 'USED')
    assert.equal((await p('inspect', {pass: earlier.pass})).reward, 20000)

    // An invitation issued but unused by the old release still enrols one participant.
    const session = await r('enter', {token: secrets.unused})
    assert.equal(session.id, ids.open)
    const key = await crypto.subtle.importKey('jwk', session.publicKey, {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
    const {request, state} = await blind(key, session.id)
    const {reply} = await r('submit', {token: secrets.unused, request, returnKey: secret(), answers: {clear: '3', pick: 'Note'}})
    const pass = {policy: session.id, ticket: await finish(key, state, reply)}
    assert.equal((await p('redeem', {pass, address, receiptKey: secret()})).state, 'queued')

    // New invitations, idempotent publishing and examples work on the upgraded store.
    const extra = secret()
    assert.deepEqual(await r('invite', {id: ids.open, hashes: [await invitationHash(extra)]}), {invited: 4})
    await r('invite', {id: ids.open, hashes: [await invitationHash(secret())]}, 409)
    await r('invite', {id: ids.closed, hashes: [await invitationHash(secret())]}, 409)
    const setup = {...before.studies.find(s => s.id === ids.open)}
    const fresh = {title: 'Synthetic after upgrade', intro: setup.intro, task: setup.task, capacity: 2, reward: 20000,
      memoTest: false, closes: setup.closes, claimOpens: 0, claimExpires: setup.claimExpires, questions: setup.questions}
    const requestId = secret()
    const created = await r('publish', {setup: fresh, requestId})
    assert.equal((await r('publish', {setup: fresh, requestId})).id, created.id)
    const sample = await r('sampleInvite')
    assert.ok((await r('enter', sample)).example)

    const after = await r('studies')
    assert.equal(after.filter(s => s.title === roundsTitle).length, 2)
    const open = after.find(s => s.id === ids.open)
    assert.deepEqual([open.invited, open.responses, open.stats.claimed, open.stats.confirmed], [4, 3, 3, 2])
    const own = list => list.filter(s => !s.example).length
    assert.equal(own(after), own(before.studies) + 1)
  })
}

test('an older Research backup behind the Treasury ledger refuses to start instead of reopening used invitations', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'unpaired-restore-'))
  const env = {UNPAIRED_DATA_DIR: dir, UNPAIRED_RESEARCH_PORT: randomInt(15000, 25000),
    UNPAIRED_TREASURY_PORT: randomInt(25000, 35000)}
  let app
  t.after(async () => {
    await app?.close()
    rmSync(dir, {recursive: true, force: true})
  })
  const file = name => join(dir, 'sandbox', name)
  const save = name => copyFileSync(file('research.sqlite'), join(dir, name))
  const restore = name => copyFileSync(join(dir, name), file('research.sqlite'))
  async function run(steps) {
    app = await start(env)
    try {
      return await steps(client(app.researchUrl), client(app.treasuryUrl))
    } finally {
      await app.close()
      app = null
    }
  }
  // A service that starts anyway is closed at once, so a regression fails instead of hanging.
  async function refused() {
    const outcome = await start(env).then(service => service, error => error)
    if (!(outcome instanceof Error)) {
      await outcome.close()
      assert.fail('Research started with a database older than the Treasury ledger.')
    }
    assert.match(outcome.message, /The Research database is older than the Treasury ledger/)
  }
  async function ticket(r, id, token) {
    const session = await r('enter', {token})
    const key = await crypto.subtle.importKey('jwk', session.publicKey, {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
    const {request, state} = await blind(key, id)
    const {reply} = await r('submit', {token, request, returnKey: secret(), answers: {clear: '3', pick: 'Memo'}})
    return {policy: id, ticket: await finish(key, state, reply)}
  }
  const claim = async (p, pass) => {
    const {address} = await p('demoWallet')
    return p('redeem', {pass, address, receiptKey: secret()})
  }
  const far = Date.UTC(2099, 0, 1)
  const setup = {title: 'Synthetic restore study', intro: 'Synthetic.', task: 'Synthetic task.', capacity: 3,
    reward: 20000, memoTest: false, closes: far, claimOpens: 0, claimExpires: far + 86400000,
    questions: [{id: 'clear', type: 'rating', prompt: 'How clear?', required: true},
      {id: 'pick', type: 'choice', prompt: 'Which label?', required: true, options: ['Memo', 'Note']}]}
  const [a, b] = [secret(), secret()]
  const id = await run(async r => {
    const study = await r('publish', {setup, requestId: secret()})
    await r('invite', {id: study.id, hashes: await Promise.all([a, b].map(invitationHash))})
    return study.id
  })
  // A backup taken after enrollment, before anyone responded.
  save('enrolled.sqlite')
  await run(async (r, p) => {
    const {id: payment} = await claim(p, await ticket(r, id, a))
    await p('approve', {id: payment})
    assert.equal((await p('reconcile', {id: payment})).state, 'confirmed')
  })
  save('latest.sqlite')
  // Restoring it would let invitation A respond again and draw a second reward.
  restore('enrolled.sqlite')
  await refused()
  await refused()
  // The operator sees the reason when starting the service from the command line.
  const cli = spawnSync(process.execPath, [fileURLToPath(new URL('../server/start.mjs', import.meta.url))], {
    env: {...process.env, UNPAIRED_MODE: 'sandbox', ...env}, encoding: 'utf8', timeout: 60000, windowsHide: true})
  assert.equal(cli.status, 1)
  assert.match(cli.stderr, /The Research database is older than the Treasury ledger\. Restore the latest Research database before starting\./)
  // The latest Research database starts as before.
  restore('latest.sqlite')
  await run(async r => assert.equal((await r('results', {id})).threads.length, 1))

  // Known limit: a reward issued after the backup but not yet claimed leaves no trace in Treasury.
  save('before-b.sqlite')
  const first = await run(r => ticket(r, id, b))
  restore('before-b.sqlite')
  await run(async (r, p) => {
    const second = await ticket(r, id, b)
    assert.equal((await claim(p, first)).state, 'queued')
    assert.equal((await claim(p, second)).state, 'queued')
  })
  // The next start notices that Treasury now holds more rewards than Research has responses.
  await refused()
})
