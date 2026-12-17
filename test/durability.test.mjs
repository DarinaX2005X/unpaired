import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { createResearch, messageLimit, studyLimit } from '../server/research.mjs'
import { createTreasury, balanceWait } from '../server/treasury.mjs'
import { invitationHash } from '../shared/invitations.mjs'
import { blind } from '../shared/tickets.mjs'

const secret = () => randomBytes(32).toString('base64url')
const closes = Date.now() + 3600000
const setup = {
  title:'Synthetic bounds study',intro:'Synthetic.',task:'Synthetic task.',capacity:2,reward:10000,
  closes,claimOpens:0,claimExpires:closes + 3600000,memoTest:false,
  questions:[{id:'score',type:'rating',prompt:'How easy?',required:true}]
}

function fixture(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const published = []
  const bridge = {
    publish:policy => published.push(policy.id), close() {},
    stats:() => ({claimed:0,submitted:0,confirmed:0,acknowledged:0})
  }
  return {db,bridge,published,r:createResearch(db,bridge)}
}

async function respondent(r) {
  const {id} = await r.publish({setup})
  const token = secret()
  await r.invite({id,hashes:[await invitationHash(token)]})
  const session = await r.enter({token})
  const key = await crypto.subtle.importKey('jwk',session.publicKey,{name:'RSA-PSS',hash:'SHA-384'},true,['verify'])
  const returnKey = secret()
  await r.submit({token,returnKey,request:(await blind(key,id)).request,answers:{score:'3'}})
  const [{id:threadId}] = (await r.results({id})).threads
  return {id,threadId,returnKey}
}

test('private threads are bounded per side, and a resend after a lost reply posts once', async t => {
  const {r,db,bridge} = fixture(t)
  const {id,threadId,returnKey} = await respondent(r)
  const count = () => db.prepare('SELECT count(*) AS n FROM messages').get().n

  // The reply to the first send is lost and the participant sends the same text again.
  await r.respond({returnKey,text:'Message 1'})
  assert.deepEqual((await r.respond({returnKey,text:'  Message 1 '})).messages,[{from:'participant',text:'Message 1'}])
  // The same text after another message is a new message.
  await r.followup({id,threadId,text:'Why?'})
  await r.followup({id,threadId,text:'Why?'})
  await r.respond({returnKey,text:'Message 1'})
  assert.equal(count(),3)

  for (let i = 2; i < messageLimit; i++) await r.respond({returnKey,text:'Message ' + i})
  await assert.rejects(r.respond({returnKey,text:'One more'}),{status:409,code:'THREAD_FULL'})
  // A resend of the last accepted message still succeeds at the limit.
  const last = await r.respond({returnKey,text:'Message ' + (messageLimit - 1)})
  assert.equal(last.messages.filter(m => m.from === 'participant').length,messageLimit)
  // A full participant side never blocks the researcher.
  const answer = await r.followup({id,threadId,text:'Thanks, that helps.'})
  assert.equal(answer.messages.at(-1).text,'Thanks, that helps.')
  assert.equal(count(),messageLimit + 2)

  // Stores written before the limit keep loading every message and refuse new ones explicitly.
  const insert = db.prepare("INSERT INTO messages(thread,author,body) VALUES (?,'researcher',?)")
  for (let i = 0; i < messageLimit; i++) insert.run(threadId,'Older note ' + i)
  const reopened = createResearch(db,bridge)
  assert.equal((await reopened.conversation({returnKey})).messages.length,2 * messageLimit + 2)
  await assert.rejects(reopened.followup({id,threadId,text:'New note'}),{code:'THREAD_FULL'})
  await assert.rejects(reopened.respond({returnKey,text:'Late reply'}),{code:'THREAD_FULL'})
  assert.equal(count(),2 * messageLimit + 2)
})

test('a full workspace refuses new studies before generating keys or publishing terms', async t => {
  const {r,db,published} = fixture(t)
  const insert = db.prepare(`INSERT INTO studies(id,setup,created,example,publicJwk,privateJwk)
    VALUES(?,?,?,0,'{}','{}')`)
  for (let i = 0; i < studyLimit; i++) insert.run('old' + i,JSON.stringify(setup),i)
  await assert.rejects(r.publish({setup}),{status:409,code:'STUDY_LIMIT'})
  await assert.rejects(r.publish({setup},true),{code:'STUDY_LIMIT'})
  assert.deepEqual(published,[])
  assert.equal(db.prepare('SELECT count(*) AS n FROM studies').get().n,studyLimit)
})

test('a stalled wallet balance shares one lookup and leaves the ledger readable', async t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  let calls = 0
  let answer
  const wallet = {
    mode:'sandbox', validate:async () => true, send:async () => ({txid:'sim'}), lookup:async () => ({state:'review'}),
    balance:() => { calls++; return new Promise(resolve => { answer = resolve }) }
  }
  const api = createTreasury(db,wallet)
  const views = [api.treasury({}),api.treasury({})]
  t.mock.timers.tick(balanceWait)
  for (const view of await Promise.all(views)) assert.deepEqual(view,{balance:null,mode:'sandbox',funds:[],payments:[]})
  // A dashboard poll while the wallet is still busy joins the same lookup.
  const waiting = api.treasury({})
  answer(250000)
  assert.equal((await waiting).balance,250000)
  assert.equal(calls,1)
  wallet.balance = async () => { calls++; throw Error('private wallet detail') }
  assert.equal((await api.treasury({})).balance,null)
  assert.equal(calls,2)
})

test('publish with a request ID replays the original study, across restart and concurrent retries', async t => {
  const {r,db,bridge,published} = fixture(t)
  const count = () => db.prepare('SELECT count(*) AS n FROM studies').get().n
  const requestId = secret()

  // Two retries of one request race through key generation and create a single study.
  const [first,second] = await Promise.all([r.publish({setup,requestId}),r.publish({setup,requestId})])
  assert.equal(first.id,second.id)
  assert.deepEqual(second,first)
  assert.equal(count(),1)
  assert.deepEqual(published,[first.id])

  // The reply was lost. The same request with the same setup in another key order returns the same study.
  const reordered = Object.fromEntries(Object.entries(setup).reverse())
  assert.deepEqual(await r.publish({requestId,setup:{...reordered,title:'  ' + setup.title + ' '}}),first)
  const restarted = createResearch(db,bridge)
  assert.deepEqual(await restarted.publish({setup,requestId}),first)
  // A replay reflects the study as it is now, not a stale snapshot.
  await restarted.invite({id:first.id,hashes:[await invitationHash(secret())]})
  assert.equal((await restarted.publish({setup,requestId})).invited,1)

  await assert.rejects(restarted.publish({setup:{...setup,reward:20000},requestId}),
    {status:409,code:'REQUEST_REUSED',message:'This request ID was already used for a different study.'})
  await assert.rejects(restarted.publish({setup,requestId},true),{code:'REQUEST_REUSED'})
  for (const bad of ['', 'short', requestId + 'A', requestId.slice(0,42) + '=', requestId.slice(0,42) + '+', 42, null]) {
    await assert.rejects(restarted.publish({setup,requestId:bad}),{status:400,code:'BAD_INPUT'})
  }
  assert.equal(count(),1)

  // Without a request ID every publish creates a new study, exactly as before.
  const a = await restarted.publish({setup})
  const b = await restarted.publish({setup})
  assert.notEqual(a.id,b.id)
  assert.equal(count(),3)
  assert.equal(db.prepare('SELECT count(*) AS n FROM publications').get().n,1)
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM publications').all()).includes(requestId))
})

test('a replay is honoured at the study limit and after the enrollment deadline, new requests are not', async t => {
  const {r,db} = fixture(t)
  const requestId = secret()
  const original = await r.publish({setup,requestId})
  const insert = db.prepare(`INSERT INTO studies(id,setup,created,example,publicJwk,privateJwk)
    VALUES(?,?,?,0,'{}','{}')`)
  for (let i = 1; i < studyLimit; i++) insert.run('old' + i,JSON.stringify(setup),i)
  assert.equal((await r.publish({setup,requestId})).id,original.id)
  await assert.rejects(r.publish({setup,requestId:secret()}),{code:'STUDY_LIMIT'})
  t.mock.timers.enable({apis:['Date'],now:closes + 1})
  assert.equal((await r.publish({setup,requestId})).id,original.id)
})

test('studies from before publish replay still load and accept new publications', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`CREATE TABLE studies (
      id TEXT PRIMARY KEY, setup TEXT NOT NULL, created INTEGER NOT NULL,
      example INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0,
      publicJwk TEXT NOT NULL, privateJwk TEXT NOT NULL
    ) STRICT;
    CREATE TABLE invitations (tokenHash TEXT PRIMARY KEY, study TEXT NOT NULL REFERENCES studies(id)) STRICT;`)
  db.prepare(`INSERT INTO studies(id,setup,created,example,publicJwk,privateJwk) VALUES('legacy',?,1,0,'{}','{}')`)
    .run(JSON.stringify(setup))
  const stats = () => ({claimed:0,submitted:0,confirmed:0,acknowledged:0})
  const r = createResearch(db,{publish() {},close() {},stats})
  assert.deepEqual((await r.studies({})).map(s => s.id),['legacy'])
  const requestId = secret()
  const study = await r.publish({setup,requestId})
  assert.equal((await r.publish({setup,requestId})).id,study.id)
})
