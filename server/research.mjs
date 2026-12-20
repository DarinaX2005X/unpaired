import {groupEvidence,sameGroup,matchingOptions} from '../shared/review.mjs'
import {privateDetail} from '../shared/private-text.mjs'
import { createHash, randomBytes } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { z } from 'zod'
import { generateKeys } from '../shared/tickets.mjs'

// One blind signature costs seconds of CPU in pure JavaScript. A worker thread computes it,
// so both services keep answering meanwhile. Signatures still run one at a time.
const signerSource = `
  const {parentPort, workerData} = require('node:worker_threads')
  import(workerData).then(({sign}) => parentPort.on('message', async ({job, jwk, request}) => {
    try {
      const key = await crypto.subtle.importKey('jwk', jwk, {name:'RSA-PSS', hash:'SHA-384'}, true, ['sign'])
      parentPort.postMessage({job, reply: await sign(key, request)})
    } catch {
      parentPort.postMessage({job, failed: true})
    }
  }))
`
let signer = null
function signOffThread(jwk, request) {
  if (!signer) {
    const worker = new Worker(signerSource, {eval: true, workerData: new URL('../shared/tickets.mjs', import.meta.url).href})
    const jobs = new Map()
    let next = 0
    // Rejects every waiting job and starts a fresh worker for the next one.
    const stop = () => {
      if (signer?.worker === worker) signer = null
      for (const {reject} of jobs.values()) reject(Error('Signing stopped.'))
      jobs.clear()
    }
    worker.on('message', ({job, reply, failed}) => {
      const waiting = jobs.get(job)
      jobs.delete(job)
      if (!jobs.size) worker.unref()
      if (failed) waiting?.reject(Error('Signing failed.'))
      else waiting?.resolve(reply)
    })
    worker.on('error', stop)
    worker.on('exit', stop)
    worker.unref()
    signer = {worker, jobs, job: () => next++}
  }
  const {worker, jobs, job} = signer
  return new Promise((resolve, reject) => {
    const id = job()
    jobs.set(id, {resolve, reject})
    // Keep the process alive only while a signature is pending.
    worker.ref()
    worker.postMessage({job: id, jwk, request})
  })
}

const random = (size = 16) => randomBytes(size).toString('base64url')
const digest = data => createHash('sha256').update(data).digest('base64url')
const fail = (status, code, message) => { throw Object.assign(new Error(message), {status, code}) }
const invalid = () => fail(400, 'BAD_INPUT', 'Check the request fields and try again.')
function protectResearch(...values) {
  if (values.some(v => v && privateDetail(v)))
    fail(422,'PRIVATE_TEXT','Remove wallet details or private links before sending.')
}
const used = () => fail(409, 'USED', 'This invitation has already been used.')
// Bounds on growth that a pass holder or an open sandbox can cause.
// Each side of a private thread may post this many messages.
export const messageLimit = 25
export const studyLimit = 500
const safe = z.string().regex(/^[A-Za-z0-9_-]{1,96}$/).refine(s => !(s in Object.prototype) && s !== 'prototype')
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
  .refine(s => Buffer.from(s,'base64url').toString('base64url') === s)
const text = limit => z.string().max(limit).trim().min(1).refine(s => !s.includes('\0') && s.isWellFormed())
const date = z.int().min(0).max(8640000000000000)
const question = z.strictObject({
  id:safe, type:z.enum(['rating','choice','text']), prompt:text(300), required:z.boolean(),
  options:z.array(text(150)).min(2).max(10).optional()
}).refine(q => q.type === 'choice'
  ? q.options && new Set(q.options).size === q.options.length : q.options === undefined)
// A study published as the next round of an earlier one names that round and what changed since.
// Both travel inside the setup, so the existing request ID and setup hash cover them.
const roundSchema = z.strictObject({previousId:safe, changeNote:text(500)})
const setupSchema = z.strictObject({
  title:text(90), intro:text(700), task:text(1000), capacity:z.int().min(1).max(200),
  reward:z.int().min(10000).max(100000000), memoTest:z.boolean(),
  closes:date, claimOpens:date, claimExpires:date, delayTotals:z.boolean().optional(),
  questions:z.array(question).min(1).max(15), round:roundSchema.optional()
}).refine(s => new Set(s.questions.map(q => q.id)).size === s.questions.length)
  .refine(s => !s.delayTotals || s.claimOpens >= s.closes)

// Findings are the researcher's own conclusions. They live in Research only and never reach Treasury.
export const findingLimit = 20
export const quoteLimit = 5
const groupSize = z.int().min(0).max(200)
const reviewedGroup = z.strictObject({
  responses:groupSize,
  memo:z.strictObject({confirmed:groupSize,acknowledged:groupSize}).nullable()
})
const reviewSchema = z.strictObject({
  revision:z.int().positive(),reason:text(500),previous:reviewedGroup,current:reviewedGroup
})
const findingSchema = z.strictObject({
  id:safe, statement:text(280),
  quotes:z.array(z.strictObject({threadId:safe, text:text(300)})).max(quoteLimit),
  // Either answers to one rating or choice question, counted from the data, or a count the researcher made.
  metric:z.union([
    z.strictObject({questionId:safe, values:z.array(text(150)).min(1).max(10)}),
    z.strictObject({count:z.int().min(0).max(200), total:z.int().min(1).max(200)})
  ]).nullable()
})

// Stable JSON with sorted object keys, so equal setups hash equally whatever their key order.
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
  }
  return JSON.stringify(value)
}

function parse(shape, body) {
  const result = z.strictObject(shape).safeParse(body)
  if (!result.success) invalid()
  return result.data
}

function checkWindow({closes,claimOpens,claimExpires}) {
  if (closes <= Date.now() || (claimOpens && claimOpens < closes) ||
      claimExpires <= Math.max(closes,claimOpens)) {
    fail(422, 'WINDOW', 'Choose a future enrollment deadline and a later claim deadline.')
  }
}

function validateAnswers(questions, answers) {
  const values = {}
  if (Object.keys(answers).some(key => !questions.some(q => q.id === key))) invalid()
  for (const q of questions) {
    const value = answers[q.id]
    if (value === undefined || value === '') {
      if (q.required) fail(422, 'REQUIRED', 'Complete all required questions.')
      if (value === '') values[q.id] = ''
      continue
    }
    if ((q.type === 'choice' && !q.options.includes(value)) ||
        (q.type === 'rating' && !/^[1-5]$/.test(value)) ||
        (q.type === 'text' && (!value.trim() || !value.isWellFormed() || value.includes('\0')))) invalid()
    values[q.id] = value
  }
  // Question order makes retries independent of JSON property order.
  return JSON.stringify(values)
}

// A store belongs to the network mode that first opened it, like the treasury and wallet stores.
// Stores from before this marker adopt the current mode, unless sandbox-only examples prove otherwise.
function claimMode(db, mode) {
  if (!['sandbox','testnet'].includes(mode)) throw Error('Unsupported research mode.')
  db.exec(`CREATE TABLE IF NOT EXISTS research_config (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), mode TEXT NOT NULL) STRICT`)
  const known = db.prepare('SELECT mode FROM research_config').get()?.mode ??
    (mode === 'testnet' && db.prepare('SELECT 1 FROM studies WHERE example=1 LIMIT 1').get() ? 'sandbox' : mode)
  if (known !== mode) throw Error('Use a separate research database for this mode.')
  db.prepare('INSERT OR IGNORE INTO research_config VALUES (1,?)').run(mode)
}

export function createResearch(db, bridge, mode) {
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS studies (
      id TEXT PRIMARY KEY, setup TEXT NOT NULL, created INTEGER NOT NULL,
      example INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0,
      publicJwk TEXT NOT NULL, privateJwk TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS invitations (
      tokenHash TEXT PRIMARY KEY, study TEXT NOT NULL REFERENCES studies(id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS byStudy ON invitations(study);
    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY, invitation TEXT UNIQUE NOT NULL REFERENCES invitations(tokenHash),
      returnHash TEXT UNIQUE NOT NULL, answers TEXT NOT NULL, fingerprint TEXT NOT NULL, reply TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS messages (
      seq INTEGER PRIMARY KEY, thread TEXT NOT NULL REFERENCES threads(id),
      author TEXT NOT NULL, body TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS byThread ON messages(thread,seq);
    CREATE TABLE IF NOT EXISTS message_context (
      seq INTEGER PRIMARY KEY REFERENCES messages(seq),
      kind TEXT NOT NULL CHECK(kind IN ('changed','kept','declined')),
      question TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS publications (
      requestHash TEXT PRIMARY KEY, study TEXT UNIQUE NOT NULL REFERENCES studies(id), setupHash TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS rounds (
      study TEXT PRIMARY KEY REFERENCES studies(id), project TEXT NOT NULL REFERENCES studies(id),
      ordinal INTEGER NOT NULL CHECK(ordinal >= 1), previous TEXT REFERENCES studies(id), change TEXT,
      UNIQUE(project, ordinal)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS findings (
      study TEXT NOT NULL REFERENCES studies(id), id TEXT NOT NULL, content TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('open','addressed','verified','persists')),
      change TEXT, checked TEXT, revision INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
      PRIMARY KEY(study, id)
    ) STRICT;
  `)
  if (mode !== undefined) claimMode(db, mode)
  // Treasury pays each ticket once, and each ticket comes from one recorded response. More claims
  // than responses for a study means this is an older copy whose used invitations look unused again.
  // Only per-study counts cross the boundary. A ticket issued after the copy but not yet claimed
  // leaves no trace in Treasury, so such a copy is only caught at a later start.
  const responded = db.prepare(`SELECT s.id,count(t.id) AS n FROM studies s
    LEFT JOIN invitations i ON i.study=s.id LEFT JOIN threads t ON t.invitation=i.tokenHash GROUP BY s.id`).all()
  if (responded.some(row => bridge.stats(row.id).claimed > row.n)) {
    throw Error('The Research database is older than the Treasury ledger. Restore the latest Research database before starting.')
  }

  // Callbacks must be synchronous. Never hold a write lock while signing.
  function write(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function study(id) {
    const row = db.prepare('SELECT setup,created,example,closed FROM studies WHERE id=?').get(id)
    if (!row) fail(404,'NOT_FOUND','Study not found.')
    const setup = JSON.parse(row.setup)
    const counts = db.prepare(`SELECT count(*) invited, count(t.id) responses
      FROM invitations i LEFT JOIN threads t ON t.invitation=i.tokenHash WHERE i.study=?`).get(id)
    const now = Date.now()
    // Gate the common projection, including study lists, comparisons and exports.
    // null means withheld. Zero would incorrectly imply no claims were made.
    const stats = setup.delayTotals && now < setup.claimExpires ? null : bridge.stats(id)
    return {...setup,id,created:row.created,example:Boolean(row.example),...counts,
      status:row.closed || setup.closes <= now ? 'closed' : 'open', stats, round:roundOf(id)}
  }

  // A study without a round row, including every study from before rounds existed, is the first round of its own project.
  function roundOf(id) {
    const row = db.prepare('SELECT project,ordinal,previous,change FROM rounds WHERE study=?').get(id)
    const next = db.prepare('SELECT study FROM rounds WHERE previous=? ORDER BY ordinal DESC LIMIT 1').get(id)
    return {projectId:row?.project ?? id, ordinal:row?.ordinal ?? 1, previousId:row?.previous ?? null,
      changeNote:row?.change ?? null, nextId:next?.study ?? null}
  }

  // Each response's answers, in thread order.
  const answersOf = id => threads(id).map(row => JSON.parse(row.answers))

  // Counts one finding's metric in one round's answers. Null when that round did not ask the question.
  function measure(id, metric) {
    if (!metric) return null
    if (!('questionId' in metric)) return {count:metric.count, total:metric.total}
    const {questions} = JSON.parse(db.prepare('SELECT setup FROM studies WHERE id=?').get(id).setup)
    const q = questions.find(q => q.id === metric.questionId)
    if (!q || q.type === 'text') return null
    const values = answersOf(id).map(a => a[q.id]).filter(v => typeof v === 'string' && v !== '')
    return {count:values.filter(v => metric.values.includes(v)).length, total:values.length}
  }

  function findingView(row) {
    const {statement,quotes,metric} = JSON.parse(row.content)
    return {id:row.id, statement, quotes, metric, status:row.status, changeNote:row.change,
      check:row.checked ? JSON.parse(row.checked) : null, revision:row.revision, created:row.created,
      updated:row.updated, measure:measure(row.study, metric)}
  }
  const findingRows = id => db.prepare('SELECT * FROM findings WHERE study=? ORDER BY created,rowid').all(id)
  const findingsOf = id => findingRows(id).map(findingView)
  function findingRow(id, findingId) {
    const row = db.prepare('SELECT * FROM findings WHERE study=? AND id=?').get(id, findingId)
    if (!row) fail(404,'NOT_FOUND','Finding not found.')
    return row
  }

  // A finding may count only real answer values, and may quote only what a participant actually wrote.
  function validateFinding(id, {quotes, metric}) {
    const {questions} = study(id)
    if (metric && 'questionId' in metric) {
      const q = questions.find(q => q.id === metric.questionId)
      const allowed = q?.type === 'choice' ? q.options : q?.type === 'rating' ? ['1','2','3','4','5'] : []
      if (new Set(metric.values).size !== metric.values.length || !metric.values.every(v => allowed.includes(v))) {
        fail(422,'FINDING','Count answers to a rating or choice question in this study.')
      }
    }
    if (metric && 'count' in metric && metric.count > metric.total) fail(422,'FINDING','The count cannot exceed the total.')
    if (new Set(quotes.map(q => q.threadId + '\0' + q.text)).size !== quotes.length) invalid()
    for (const quote of quotes) {
      const row = db.prepare(`SELECT t.id,t.answers FROM threads t JOIN invitations i ON i.tokenHash=t.invitation
        WHERE i.study=? AND t.id=?`).get(id, quote.threadId)
      const sources = row ? [...Object.values(JSON.parse(row.answers)),
        ...messages(row.id).filter(m => m.from === 'participant' && !m.declined).map(m => m.text)] : []
      if (!sources.some(source => source.includes(quote.text))) {
        fail(422,'QUOTE','Quote only words a participant wrote in this study.')
      }
    }
  }

  // The later round must belong to the same project and come after the finding's own round.
  function laterRound(id, roundId) {
    const own = roundOf(id)
    const later = db.prepare('SELECT 1 FROM studies WHERE id=?').get(roundId) && roundOf(roundId)
    if (!later || later.projectId !== own.projectId || later.ordinal <= own.ordinal) {
      fail(422,'ROUND','Choose a later round of this study.')
    }
  }

  function requireOpen(row) {
    if (row.closed || JSON.parse(row.setup).closes <= Date.now()) {
      fail(409,'CLOSED','Enrollment has ended. Existing rewards keep their original claim window.')
    }
  }

  function lookup(hash) {
    const row = db.prepare(`SELECT s.id,s.setup,s.publicJwk,s.example,s.closed,t.fingerprint,t.reply
      FROM invitations i JOIN studies s ON s.id=i.study
      LEFT JOIN threads t ON t.invitation=i.tokenHash WHERE i.tokenHash=?`).get(hash)
    if (!row) fail(404,'NOT_FOUND','Invitation not found.')
    return row
  }

  // Ordinary messages, including those from older stores, have no context row.
  const messages = id => db.prepare(`SELECT author AS "from",body AS text,kind,question
    FROM messages LEFT JOIN message_context USING(seq) WHERE thread=? ORDER BY seq`)
    .all(id).map(({from,text,kind,question}) => {
      if (kind === 'declined') return {from,text,declined:true}
      if (kind) return {from,text,decision:kind,...(question ? {question} : {})}
      return {from,text}
    })
  function post(thread, author, {text,decision,question,declined,after}) {
    protectResearch(text,question)
    write(() => {
      const history = messages(thread)
      const last = history.at(-1)
      if (declined) {
        // Bind a decline to the prompt the participant actually saw, including on retry.
        if (history[after]?.declined) return
        if (after !== history.length || last?.from !== 'researcher' || (last.decision && !last.question)) {
          fail(409,'THREAD_CHANGED','Refresh this conversation to see the latest question.')
        }
      } else if (last?.from === author && !last.declined && last.text === text &&
          last.decision === decision && last.question === question) return
      const sent = history.filter(m => m.from === author).length
      if (sent >= messageLimit) {
        fail(409,'THREAD_FULL','This conversation has reached its limit of ' + messageLimit + ' messages from each side.')
      }
      const {lastInsertRowid} = db.prepare('INSERT INTO messages(thread,author,body) VALUES (?,?,?)')
        .run(thread,author,declined ? 'I’ll pass on this question.' : text)
      if (decision || declined) {
        db.prepare('INSERT INTO message_context(seq,kind,question) VALUES (?,?,?)')
          .run(lastInsertRowid,declined ? 'declined' : decision,question ?? null)
      }
    })
  }
  function conversation(returnKey, body) {
    const row = db.prepare(`SELECT t.id,t.answers,s.setup FROM threads t JOIN invitations i ON i.tokenHash=t.invitation
      JOIN studies s ON s.id=i.study WHERE t.returnHash=?`).get(digest(returnKey))
    if (!row) fail(404,'NOT_FOUND','Conversation not found.')
    if (body) post(row.id,'participant',body)
    const {title,task,questions} = JSON.parse(row.setup)
    return {title,task,questions,answers:JSON.parse(row.answers),messages:messages(row.id)}
  }
  function roomForStudy() {
    if (db.prepare('SELECT count(*) AS n FROM studies').get().n >= studyLimit) {
      fail(409,'STUDY_LIMIT','This workspace has reached its limit of ' + studyLimit + ' studies.')
    }
  }
  // Runs work for one key after any earlier work for the same key has settled.
  const turns = new Map()
  function inTurn(key, work) {
    const run = (turns.get(key) ?? Promise.resolve()).then(work)
    const settled = run.then(() => {}, () => {})
    turns.set(key, settled)
    settled.then(() => { if (turns.get(key) === settled) turns.delete(key) })
    return run
  }
  const thread = row => ({id:row.id,answers:JSON.parse(row.answers),messages:messages(row.id)})
  const threads = id => db.prepare(`SELECT t.id,t.answers FROM threads t
    JOIN invitations i ON i.tokenHash=t.invitation WHERE i.study=? ORDER BY t.id`).all(id)

  return {
    async studies(body) {
      parse({},body)
      // Replies are a queue, not read receipts. Only expose this count on the operator list.
      const replies = db.prepare(`SELECT count(*) AS replies FROM invitations i
        JOIN threads t ON t.invitation=i.tokenHash
        JOIN messages m ON m.seq=(SELECT max(seq) FROM messages WHERE thread=t.id)
        LEFT JOIN message_context c ON c.seq=m.seq
        WHERE i.study=? AND m.author='participant' AND c.kind IS NULL`)
      return db.prepare('SELECT id FROM studies ORDER BY created DESC,rowid DESC').all()
        .map(r => ({...study(r.id),...replies.get(r.id)}))
    },
    async publish(body,example=false) {
      const {setup,requestId} = parse({setup:setupSchema,requestId:secret.optional()},body)
      // A retried publish whose reply was lost returns the study it already created.
      const requestHash = requestId && digest(requestId)
      const setupHash = digest(canonical([setup,Boolean(example)]))
      function published() {
        const row = requestHash && db.prepare('SELECT study,setupHash FROM publications WHERE requestHash=?').get(requestHash)
        if (row && row.setupHash !== setupHash) {
          fail(409,'REQUEST_REUSED','This request ID was already used for a different study.')
        }
        return row?.study
      }
      const prior = published()
      if (prior) return study(prior)
      protectResearch(setup.title)
      checkWindow(setup)
      roomForStudy()
      // Round metadata is stored apart from the setup, so participants never receive it.
      const {round, ...plain} = setup
      const previousExists = () => {
        if (round && !db.prepare('SELECT 1 FROM studies WHERE id=?').get(round.previousId)) {
          fail(400,'BAD_INPUT','The previous round was not found.')
        }
      }
      previousExists()
      const id = random()
      const keys = await generateKeys()
      const publicKey = await crypto.subtle.exportKey('jwk',keys.publicKey)
      const privateKey = await crypto.subtle.exportKey('jwk',keys.privateKey)
      const {title,reward,capacity,memoTest,claimOpens,claimExpires} = setup
      // A concurrent publish with the same request ID may have committed during key generation.
      const winner = write(() => {
        const raced = published()
        if (raced) return raced
        checkWindow(setup)
        roomForStudy()
        previousExists()
        db.prepare(`INSERT INTO studies(id,setup,created,example,publicJwk,privateJwk) VALUES(?,?,?,?,?,?)`)
          .run(id,JSON.stringify(plain),Date.now(),Number(example),JSON.stringify(publicKey),JSON.stringify(privateKey))
        if (requestHash) {
          db.prepare('INSERT INTO publications(requestHash,study,setupHash) VALUES(?,?,?)').run(requestHash,id,setupHash)
        }
        if (round) {
          // The ordinal is allocated under the write lock, so concurrent rounds of one project never collide.
          const {projectId} = roundOf(round.previousId)
          db.prepare('INSERT OR IGNORE INTO rounds(study,project,ordinal) VALUES(?,?,1)').run(projectId,projectId)
          const {next} = db.prepare('SELECT max(ordinal)+1 AS next FROM rounds WHERE project=?').get(projectId)
          db.prepare('INSERT INTO rounds(study,project,ordinal,previous,change) VALUES(?,?,?,?,?)')
            .run(id,projectId,next,round.previousId,round.changeNote)
        }
        bridge.publish({id,title,reward,capacity,memoTest,publicKey,claimOpens,claimExpires,example})
        return id
      })
      return study(winner)
    },
    async close(body) {
      const {id} = parse({id:safe}, body)
      write(() => {
        if (!db.prepare('UPDATE studies SET closed=1 WHERE id=?').run(id).changes) {
          fail(404,'NOT_FOUND','Study not found.')
        }
        bridge.close(id)
      })
      return study(id)
    },
    async invite(body) {
      const {id,hashes} = parse({id:safe,hashes:z.array(secret).min(1).max(200)},body)
      if (new Set(hashes).size !== hashes.length) invalid()
      return write(() => {
        const current = study(id)
        const find = db.prepare('SELECT study FROM invitations WHERE tokenHash=?')
        const existing = hashes.map(hash => find.get(hash))
        // An acknowledged batch can be retried even after capacity or enrollment closes.
        // This never reactivates used invitations or inserts a partially overlapping batch.
        if (existing.every(row => row?.study === id)) return {invited:current.invited}
        if (existing.some(Boolean)) fail(409,'CONFLICT','Invitation codes overlap an existing batch.')
        if (current.status !== 'open') fail(409,'CLOSED','Enrollment has ended.')
        if (current.invited + hashes.length > current.capacity) fail(409,'CAPACITY','Not enough invitation slots remain.')
        const insert = db.prepare('INSERT INTO invitations(tokenHash,study) VALUES(?,?)')
        for (const hash of hashes) insert.run(hash,id)
        return {invited:current.invited + hashes.length}
      })
    },
    async enter(body) {
      const {token} = parse({token:secret},body)
      const row = lookup(digest(token))
      if (row.reply) used()
      requireOpen(row)
      return {...JSON.parse(row.setup),id:row.id,publicKey:JSON.parse(row.publicJwk),example:Boolean(row.example)}
    },
    async submit(body) {
      // Zod records silently omit __proto__. Reject it before validating answer keys.
      if (body?.answers && Object.hasOwn(body.answers, '__proto__')) invalid()
      const {token,answers,request,returnKey} = parse({
        token:secret,returnKey:secret,answers:z.record(safe,z.string().max(3000)),
        request:z.string().regex(/^[A-Za-z0-9_-]{512}$/)
      },body)
      if (returnKey === token) invalid()
      const hash = digest(token)
      const row = lookup(hash)
      const {questions} = JSON.parse(row.setup)
      const data = validateAnswers(questions,answers)
      const returnHash = digest(returnKey)
      const fingerprint = digest(JSON.stringify([request,returnHash,data]))
      function replay(current) {
        if (current.fingerprint !== fingerprint) used()
        return {reply:current.reply}
      }
      if (row.reply) return replay(row)
      // Previously accepted submissions remain recoverable. New text cannot
      // enter a thread or consume an invitation before this check passes.
      protectResearch(...questions.filter(q=>q.type==='text').map(q=>answers[q.id]))
      requireOpen(row)
      const input = Buffer.from(request,'base64url')
      const modulus = Buffer.from(JSON.parse(row.publicJwk).n,'base64url')
      if (input.compare(modulus) >= 0 || !input.some(Boolean)) invalid()
      // Signing takes seconds of CPU. Requests for one invitation take turns, so a burst signs once.
      return inTurn(hash, async () => {
        const current = lookup(hash)
        if (current.reply) return replay(current)
        requireOpen(current)
        const key = db.prepare('SELECT privateJwk FROM studies WHERE id=?').get(row.id)
        const reply = await signOffThread(JSON.parse(key.privateJwk),request)
        // The winner commits answers and reply together. Never release a losing signature.
        return write(() => {
          const latest = lookup(hash)
          if (latest.reply) return replay(latest)
          requireOpen(latest)
          const saved = db.prepare(`INSERT INTO threads(id,invitation,returnHash,answers,fingerprint,reply)
            VALUES(?,?,?,?,?,?) ON CONFLICT(returnHash) DO NOTHING`).run(random(),hash,returnHash,data,fingerprint,reply)
          if (!saved.changes) fail(409,'CONFLICT','Generate a fresh conversation key.')
          return {reply}
        })
      })
    },
    async results(body) {
      const {id} = parse({id:safe},body)
      return {study:study(id),threads:threads(id).map(thread),findings:findingsOf(id)}
    },
    async report(body) {
      const {id} = parse({id:safe},body)
      // Quotes keep their words but not the thread they came from.
      const findings = findingsOf(id).map(({quotes,...finding}) => ({...finding,quotes:quotes.map(q => q.text)}))
      return {study:study(id),answers:threads(id).map(r => JSON.parse(r.answers)),findings}
    },
    // Creates a finding, or replaces its statement, quotes and count at the revision the researcher last read.
    async saveFinding(body) {
      const {id,finding,revision} = parse({id:safe,finding:findingSchema,revision:z.int().min(1).optional()},body)
      const current = study(id)
      validateFinding(id,finding)
      if (finding.metric && 'total' in finding.metric && finding.metric.total > current.responses) {
        fail(422,'FINDING','The total cannot exceed the responses to this study.')
      }
      const content = canonical({statement:finding.statement,quotes:finding.quotes,metric:finding.metric})
      return write(() => {
        const row = db.prepare('SELECT * FROM findings WHERE study=? AND id=?').get(id,finding.id)
        const now = Date.now()
        if (!row) {
          if (revision !== undefined) fail(409,'CONFLICT','This finding was removed elsewhere. Reload before saving.')
          if (db.prepare('SELECT count(*) AS n FROM findings WHERE study=?').get(id).n >= findingLimit) {
            fail(409,'FINDING_LIMIT','A study can hold up to ' + findingLimit + ' findings.')
          }
          db.prepare(`INSERT INTO findings(study,id,content,status,revision,created,updated)
            VALUES(?,?,?,'open',1,?,?)`).run(id,finding.id,content,now,now)
        } else if (row.content !== content) {
          // A repeated save of the same content is a replay and succeeds. A different save needs the latest revision.
          if (revision !== row.revision) fail(409,'CONFLICT','This finding changed in another tab. Reload it before saving.')
          // A new count makes an earlier check meaningless, so the finding waits for a new check.
          const recount = row.checked && (JSON.parse(row.checked).review ||
            canonical(JSON.parse(row.content).metric) !== canonical(finding.metric))
          db.prepare(`UPDATE findings SET content=?,revision=revision+1,updated=?,
            status=CASE WHEN ? THEN 'addressed' ELSE status END,checked=CASE WHEN ? THEN NULL ELSE checked END
            WHERE study=? AND id=?`).run(content,now,recount ? 1 : 0,recount ? 1 : 0,id,finding.id)
        }
        return findingView(findingRow(id,finding.id))
      })
    },
    // Records the change the team made in response to a finding.
    async addressFinding(body) {
      const {id,findingId,changeNote} = parse({id:safe,findingId:safe,changeNote:text(500)},body)
      return write(() => {
        const row = findingRow(id,findingId)
        if (row.status === 'addressed' && row.change === changeNote) return findingView(row)
        if (row.status === 'verified') {
          fail(409,'FINDING_STATE','This finding is verified. Record a new finding if the problem returns.')
        }
        db.prepare(`UPDATE findings SET status='addressed',change=?,checked=NULL,revision=revision+1,updated=?
          WHERE study=? AND id=?`).run(changeNote,Date.now(),id,findingId)
        return findingView(findingRow(id,findingId))
      })
    },
    // After a later round, records whether the change fixed what the finding describes.
    async checkFinding(body) {
      const {id,findingId,roundId,outcome,count,total,review} = parse({
        id:safe,findingId:safe,roundId:safe,outcome:z.enum(['verified','persists','inconclusive']),
        count:z.int().min(0).max(200).optional(),total:z.int().min(1).max(200).optional(),
        review:reviewSchema.optional()
      },body)
      if (outcome==='inconclusive' && !review) invalid()
      protectResearch(review?.reason)
      return write(() => {
        const earlier = study(id)
        laterRound(id,roundId)
        const later = study(roundId)
        const row = findingRow(id,findingId)
        const prior = row.checked && JSON.parse(row.checked)
        // Replay a lost success even when more data arrived in the meantime.
        if (prior?.review && prior.roundId===roundId && prior.outcome===outcome && review) {
          const {baseline,...saved}=prior.review
          if (canonical(saved)===canonical(review) &&
              (count===undefined ? total===undefined : count===prior.count && total===prior.total)) return findingView(row)
        }
        if (review) {
          if (row.revision!==review.revision || !sameGroup(review.previous,groupEvidence(earlier)) ||
              !sameGroup(review.current,groupEvidence(later))) {
            fail(409,'REVIEW_CHANGED','The finding or group totals changed. Refresh the comparison before deciding.')
          }
          if (!later.responses) fail(422,'NO_ANSWERS','Wait for the later group to respond.')
        } else if (prior?.review) {
          fail(409,'REVIEW_CHANGED','Refresh the comparison to update a recorded decision.')
        }
        if (row.status === 'open') fail(409,'FINDING_STATE','Record the change before checking this finding in a later round.')
        const {metric} = JSON.parse(row.content)
        let result
        if (metric && 'questionId' in metric) {
          if (review && !matchingOptions(earlier.questions.find(q=>q.id===metric.questionId),
              later.questions.find(q=>q.id===metric.questionId))) {
            fail(422,'NOT_COMPARABLE','The question type or choices changed between rounds.')
          }
          // A counted metric is measured from the later round's answers, never typed in.
          if (count !== undefined || total !== undefined) invalid()
          result = measure(roundId,metric)
          if (!result?.total) fail(422,'NO_ANSWERS','The later round has no answers to this question yet.')
        } else {
          if ((count === undefined) !== (total === undefined) || (metric && count === undefined)) invalid()
          if (count !== undefined && count > total) fail(422,'FINDING','The count cannot exceed the total.')
          if (total !== undefined && total > later.responses) fail(422,'FINDING','The total cannot exceed the responses in that round.')
          result = count === undefined ? {count:null,total:null} : {count,total}
        }
        if (!review && prior && row.status === outcome && prior.roundId === roundId &&
            prior.count === result.count && prior.total === result.total) return findingView(row)
        // More evidence leaves the change addressed. Only the review carries
        // the assessment, so older databases keep their original status set.
        const status=outcome==='inconclusive'?'addressed':outcome
        const check={roundId,outcome,...result,at:Date.now()}
        if (review) check.review={...review,baseline:measure(id,metric)}
        db.prepare('UPDATE findings SET status=?,checked=?,revision=revision+1,updated=? WHERE study=? AND id=?')
          .run(status,JSON.stringify(check),check.at,id,findingId)
        return findingView(findingRow(id,findingId))
      })
    },
    async removeFinding(body) {
      const {id,findingId} = parse({id:safe,findingId:safe},body)
      study(id)
      return {removed:write(() => db.prepare('DELETE FROM findings WHERE study=? AND id=?').run(id,findingId).changes > 0)}
    },
    // One round against the round it followed: the same questions, their counts, and each earlier finding before and after.
    async compareRounds(body) {
      const {id} = parse({id:safe},body)
      const current = study(id)
      const {previousId,changeNote} = current.round
      if (!previousId) fail(404,'NOT_FOUND','This study has no earlier round.')
      const previous = study(previousId)
      const answers = {before:answersOf(previousId),after:answersOf(id)}
      const key = q => q.id + '\0' + q.type
      const earlier = new Map(previous.questions.map(q => [key(q),q]))
      const asked = new Set(current.questions.map(key))
      const pairs = [...current.questions.map(q => [earlier.get(key(q)) ?? null,q]),
        ...previous.questions.filter(q => !asked.has(key(q))).map(q => [q,null])]
      function summary(q,values,group) {
        const given = group.map(a => a[q.id]).filter(v => typeof v === 'string' && v !== '')
        const result = {answered:given.length,skipped:group.length - given.length}
        if (values) result.counts = values.map(value => ({value,count:given.filter(v => v === value).length}))
        if (q.type === 'rating') {
          result.average = given.length ? Math.round(100 * given.reduce((n,v) => n + Number(v),0) / given.length) / 100 : null
        }
        return result
      }
      const questions = pairs.map(([before,after]) => {
        const q = after ?? before
        const values = q.type === 'choice' ? [...new Set([...(after?.options ?? []),...(before?.options ?? [])])]
          : q.type === 'rating' ? ['1','2','3','4','5'] : null
        return {id:q.id,type:q.type,prompt:q.prompt,
          previousPrompt:before && after && before.prompt !== after.prompt ? before.prompt : null,
          options:values,before:before && summary(before,values,answers.before),after:after && summary(after,values,answers.after)}
      })
      const brief = s => ({id:s.id,title:s.title,ordinal:s.round.ordinal,status:s.status,created:s.created,
        closes:s.closes,capacity:s.capacity,invited:s.invited,responses:s.responses,example:s.example})
      const findings = findingsOf(previousId).map(f => ({...f,before:f.measure,
        after:f.metric && 'questionId' in f.metric ? measure(id,f.metric)
          : f.check?.roundId === id && f.check.total !== null ? {count:f.check.count,total:f.check.total} : null}))
      return {previous:brief(previous),current:brief(current),changeNote,questions,findings,later:findingsOf(id)}
    },
    // Sandbox seeding only. Not routed over HTTP. Writes synthetic responses to an example study without
    // signing a reward ticket, so no reward can ever be claimed for them.
    async _exampleResponses(id,responses) {
      return write(() => {
        const row = db.prepare('SELECT setup,example FROM studies WHERE id=?').get(id)
        if (!row?.example) throw Error('Only example studies take synthetic responses.')
        const {questions,capacity} = JSON.parse(row.setup)
        const {invited} = db.prepare('SELECT count(*) AS invited FROM invitations WHERE study=?').get(id)
        if (invited + responses.length > capacity) throw Error('The example study has too few slots.')
        return responses.map(({answers,returnKey}) => {
          const tokenHash = digest(random(32))
          const threadId = random()
          db.prepare('INSERT INTO invitations(tokenHash,study) VALUES(?,?)').run(tokenHash,id)
          db.prepare(`INSERT INTO threads(id,invitation,returnHash,answers,fingerprint,reply) VALUES(?,?,?,?,?,?)`)
            .run(threadId,tokenHash,digest(returnKey),validateAnswers(questions,answers),random(32),'example')
          return threadId
        })
      })
    },
    async followup(body) {
      const {id,threadId,...message} = parse({id:safe,threadId:safe,text:text(2000),
        decision:z.enum(['changed','kept']).optional(),question:text(500).optional()},body)
      if (message.question && !message.decision) invalid()
      const row = db.prepare(`SELECT t.id,t.answers FROM threads t JOIN invitations i ON i.tokenHash=t.invitation
        WHERE i.study=? AND t.id=?`).get(id,threadId)
      if (!row) fail(404,'NOT_FOUND','Conversation not found.')
      post(row.id,'researcher',message)
      return thread(row)
    },
    async conversation(body) {
      return conversation(parse({returnKey:secret},body).returnKey)
    },
    async respond(body) {
      const {returnKey,...message} = body?.declined === true
        ? parse({returnKey:secret,declined:z.literal(true),after:z.int().positive()},body)
        : parse({returnKey:secret,text:text(2000)},body)
      return conversation(returnKey,message)
    }
  }
}

