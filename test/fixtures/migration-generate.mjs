// Builds a synthetic local store with the server code of an older commit and saves it as JSON.
// Usage: node test/fixtures/migration-generate.mjs <commit>
// Writes test/fixtures/migration-<commit>.json. Needs git history and installed dependencies.
// Everything runs in a fresh temporary directory with sandbox mode and synthetic data only:
// the old code never sees the repository's data directory, a wallet or the network.
import { execFileSync } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const root = fileURLToPath(new URL('../../', import.meta.url))
const commit = process.argv[2]
if (!/^[0-9a-f]{7,40}$/.test(commit ?? '')) throw Error('Pass an abbreviated commit hash.')
const secret = () => randomBytes(32).toString('base64url')

// Reads every table of a store, including its original schema text, in insertion order.
export function dump(path) {
  const db = new DatabaseSync(path, {readOnly: true})
  try {
    const schema = db.prepare(`SELECT type,name,sql FROM sqlite_master
      WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type='index',rowid`).all()
    const tables = {}
    for (const {type, name} of schema) {
      if (type !== 'table') continue
      const rows = db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()
      tables[name] = rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) =>
        [key, value instanceof Uint8Array ? {blob: Buffer.from(value).toString('hex')} : value])))
    }
    return {schema: schema.map(row => row.sql), tables}
  } finally {
    db.close()
  }
}

async function main() {
  const work = mkdtempSync(join(tmpdir(), 'unpaired-migration-'))
  const code = join(work, 'code')
  const data = join(work, 'data')
  let app
  try {
    const files = execFileSync('git', ['ls-tree', '-r', '--name-only', commit, '--', 'server', 'shared'],
      {cwd: root, encoding: 'utf8'}).split('\n').filter(Boolean)
    for (const file of files) {
      mkdirSync(dirname(join(code, file)), {recursive: true})
      writeFileSync(join(code, file), execFileSync('git', ['show', commit + ':' + file], {cwd: root}))
    }
    // The old code resolves its own dependencies through a link to the installed ones.
    symlinkSync(join(root, 'node_modules'), join(code, 'node_modules'), 'junction')
    const {start} = await import(pathToFileURL(join(code, 'server', 'app.mjs')))
    const {blind, finish} = await import(pathToFileURL(join(code, 'shared', 'tickets.mjs')))
    const env = {
      UNPAIRED_MODE: 'sandbox', UNPAIRED_DATA_DIR: data,
      UNPAIRED_RESEARCH_PORT: randomInt(15000, 25000), UNPAIRED_TREASURY_PORT: randomInt(25000, 35000),
    }
    app = await start(env)
    const call = origin => async (verb, body = {}) => {
      const response = await fetch(origin + '/api/' + verb, {
        method: 'POST', headers: {origin, connection: 'close', 'Content-Type': 'application/json'},
        body: JSON.stringify(body),
      })
      const result = await response.json()
      if (response.status !== 200) throw Error(verb + ' returned ' + result.code)
      return result
    }
    const r = call(app.researchUrl)
    const p = call(app.treasuryUrl)
    const hash = async token => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString('base64url')
    async function invite(id, count) {
      const tokens = Array.from({length: count}, secret)
      try {
        await r('invite', {id, hashes: await Promise.all(tokens.map(hash))})
        return tokens
      } catch {
        // The oldest format generated the codes on the server.
        return (await r('invite', {id, count})).tokens
      }
    }
    async function respond(token, answers) {
      const session = await r('enter', {token})
      const key = await crypto.subtle.importKey('jwk', session.publicKey, {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
      const {request, state} = await blind(key, session.id)
      const returnKey = secret()
      const {reply} = await r('submit', {token, answers, request, returnKey})
      return {token, answers, request, returnKey, reply, pass: {policy: session.id, ticket: await finish(key, state, reply)}}
    }
    const far = Date.UTC(2099, 0, 1)
    const setup = title => ({
      title, intro: 'Synthetic migration study.', task: 'Read a synthetic screen.', capacity: 4, reward: 20000,
      memoTest: true, closes: far, claimOpens: 0, claimExpires: far + 86400000,
      questions: [
        {id: 'clear', type: 'rating', prompt: 'How clear was it?', required: true},
        {id: 'pick', type: 'choice', prompt: 'Which label?', required: true, options: ['Memo', 'Note', 'Neither']},
        {id: 'why', type: 'text', prompt: 'Why?', required: false},
      ],
    })
    const open = await r('publish', {setup: setup('Synthetic migration · open')})
    const closed = await r('publish', {setup: setup('Synthetic migration · closed')})
    const tokens = await invite(open.id, 3)
    const [other] = await invite(closed.id, 1)
    // Issued but never redeemed; the new code must still accept the ticket.
    const unredeemed = await respond(tokens[0], {clear: '4', pick: 'Memo', why: 'Synthetic reason A'})
    // Paid, acknowledged and part of a private conversation.
    const paid = await respond(tokens[1], {clear: '2', pick: 'Neither'})
    const {threads} = await r('results', {id: open.id})
    const threadId = threads.find(t => t.answers.clear === '2').id
    await r('followup', {id: open.id, threadId, text: 'Synthetic follow-up question'})
    await r('respond', {returnKey: paid.returnKey, text: 'Synthetic follow-up answer'})
    const {address} = await p('demoWallet')
    const receiptKey = secret()
    const payment = await p('redeem', {pass: paid.pass, address, receiptKey})
    await p('approve', {id: payment.id})
    await p('reconcile', {id: payment.id})
    const {memo} = await p('demoWallet', {receiptKey})
    await p('acknowledge', {receiptKey, phrase: memo.split('Optional phrase: ')[1]})
    const earlier = await respond(other, {clear: '5', pick: 'Note'})
    await r('close', {id: closed.id})
    const studies = await r('studies')
    const results = {open: await r('results', {id: open.id}), closed: await r('results', {id: closed.id})}
    const receipt = await p('receipt', {receiptKey})
    await app.close()
    app = null
    const stores = Object.fromEntries(['research', 'treasury', 'wallet'].map(name =>
      [name, dump(join(data, 'sandbox', name + '.sqlite'))]))
    const fixture = {
      commit, note: 'Synthetic sandbox store written by the server code of this commit. No real data.',
      stores,
      ids: {open: open.id, closed: closed.id, threadId, payment: payment.id},
      secrets: {unused: tokens[2], unredeemed, paid: {...paid, address, receiptKey}, earlier},
      before: {studies, results, receipt},
    }
    writeFileSync(join(root, 'test', 'fixtures', 'migration-' + commit + '.json'), JSON.stringify(fixture, null, 1) + '\n')
  } finally {
    await app?.close()
    // Remove the link itself first, so cleanup can never descend into the installed dependencies.
    const link = join(code, 'node_modules')
    try { unlinkSync(link) } catch { try { rmdirSync(link) } catch { /* No link was created. */ } }
    rmSync(work, {recursive: true, force: true})
  }
}

await main()
