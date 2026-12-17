import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { createPublisher, isRequestId, pendingKey, readDraft, readPending, requestId } from '../shared/publication.mjs'
import { createResearch } from '../server/research.mjs'
import { createServer } from '../server/http.mjs'

const scope = 'unpaired:builder:testnet:new'
const closes = Date.now() + 3600000
const setup = {
  title:'Synthetic publish study',intro:'Synthetic.',task:'Synthetic task.',capacity:2,reward:10000,
  closes,claimOpens:0,claimExpires:closes + 3600000,memoTest:false,
  questions:[{id:'score',type:'rating',prompt:'How easy?',required:true}]
}
const edited = {...setup,title:'Synthetic publish study, edited'}
const study = {id:'study-1',title:setup.title}

function memory() {
  const map = new Map()
  return {map, getItem:key => map.has(key) ? map.get(key) : null,
    setItem:(key,value) => map.set(key,String(value)), removeItem:key => map.delete(key)}
}
const fail = code => Object.assign(new Error('Synthetic ' + code), {code})
const noWait = async () => {}
// The server's own check for request IDs.
const serverAccepts = s => /^[A-Za-z0-9_-]{43}$/.test(s) && Buffer.from(s,'base64url').toString('base64url') === s

function recorder(...replies) {
  const calls = []
  const post = async body => {
    calls.push(structuredClone(body))
    const reply = replies.length > 1 ? replies.shift() : replies[0]
    if (reply instanceof Error) throw reply
    return typeof reply === 'function' ? reply(body) : reply
  }
  return {calls, post}
}

test('request IDs are canonical base64url of 32 random bytes, as the server requires', () => {
  for (let i = 0; i < 500; i++) {
    const id = requestId()
    assert.ok(serverAccepts(id), id)
    assert.ok(isRequestId(id))
  }
  assert.equal(requestId(bytes => bytes.fill(0)),'A'.repeat(43))
  assert.equal(requestId(bytes => bytes.fill(255)),Buffer.alloc(32,255).toString('base64url'))
  const base = requestId().slice(0,42)
  for (const last of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_') {
    assert.equal(isRequestId(base + last),serverAccepts(base + last),last)
  }
  for (const bad of ['', 'short', base, base + 'AA', base + '=', base + '+', 42, null]) assert.equal(isRequestId(bad),false)
})

test('the pending entry is saved before the post and holds only the scope, request ID and setup', async t => {
  const storage = memory()
  let seen
  const publisher = createPublisher({storage,scope,wait:noWait,post:async body => {
    seen = readPending(storage,scope)
    return study
  }})
  assert.deepEqual(await publisher.publish(setup),{kind:'published',study})
  assert.deepEqual(Object.keys(seen).sort(),['requestId','scope','setup','v'])
  assert.deepEqual(seen.setup,setup)
  assert.ok(isRequestId(seen.requestId))
  assert.equal(storage.map.size,0)
})

test('a lost reply or a timeout is retried with the same ID and the same setup', async t => {
  const storage = memory()
  const {calls,post} = recorder(fail('NETWORK'),fail('INTERNAL'),study)
  const waits = []
  const publisher = createPublisher({storage,scope,post,wait:async ms => { waits.push(ms) }})
  assert.deepEqual(await publisher.publish(setup),{kind:'published',study})
  assert.equal(calls.length,3)
  assert.ok(calls.every(call => call.requestId === calls[0].requestId))
  assert.ok(calls.every(call => JSON.stringify(call.setup) === JSON.stringify(setup)))
  assert.deepEqual(waits,[1000,2000])
  assert.equal(publisher.pending(),undefined)

  // A reply that never arrives counts as lost.
  const slow = []
  const late = createPublisher({storage,scope,wait:noWait,timeoutMs:20,post:body => {
    slow.push(body.requestId)
    return slow.length === 1 ? new Promise(() => {}) : Promise.resolve(study)
  }})
  assert.equal((await late.publish(setup)).kind,'published')
  assert.equal(slow.length,2)
  assert.equal(slow[0],slow[1])
})

test('after retries run out the entry stays pending, and a reload repeats it before anything new', async t => {
  const storage = memory()
  const first = recorder(fail('NETWORK'))
  const before = createPublisher({storage,scope,post:first.post,wait:noWait})
  const outcome = await before.publish(setup)
  assert.equal(outcome.kind,'pending')
  assert.equal(outcome.error.code,'NETWORK')
  const entry = readPending(storage,scope)
  assert.equal(entry.requestId,first.calls[0].requestId)

  // A reloaded tab builds a new publisher over the same storage and resumes the same request.
  const second = recorder(study)
  const after = createPublisher({storage,scope,post:second.post,wait:noWait})
  assert.equal(after.pending().requestId,entry.requestId)
  assert.deepEqual(await after.resume(setup),{kind:'published',study})
  assert.deepEqual(second.calls,[{setup,requestId:entry.requestId}])
  assert.equal(after.pending(),undefined)
  assert.equal(await after.resume(setup),undefined)

  // Pressing Publish after a reload also resumes instead of sending a fresh ID.
  const third = recorder(fail('NETWORK'))
  await createPublisher({storage,scope,post:third.post,wait:noWait,retries:0}).publish(setup)
  const fourth = recorder(study)
  assert.equal((await createPublisher({storage,scope,post:fourth.post,wait:noWait}).publish(setup)).kind,'published')
  assert.deepEqual(fourth.calls.map(call => call.requestId),[third.calls[0].requestId])
})

test('changing the draft while a publish is pending does not overwrite it', async t => {
  const storage = memory()
  const down = recorder(fail('NETWORK'))
  const publisher = createPublisher({storage,scope,post:down.post,wait:noWait,retries:0})
  await publisher.publish(setup)
  const entry = readPending(storage,scope)

  // The edited setup is not sent while the earlier request is unresolved.
  assert.equal((await publisher.publish(edited)).kind,'pending')
  assert.deepEqual(down.calls.map(call => call.setup.title),[setup.title,setup.title])
  assert.deepEqual(readPending(storage,scope),entry)

  // Once the earlier request resolves to a study, the edit is not published silently.
  const up = recorder(study)
  const later = createPublisher({storage,scope,post:up.post,wait:noWait})
  assert.deepEqual(await later.publish(edited),{kind:'earlier',study})
  assert.deepEqual(up.calls,[{setup,requestId:entry.requestId}])
  assert.equal(later.pending(),undefined)
  // Publishing the edit again is a deliberate new request with a new ID.
  const next = await later.publish(edited)
  assert.equal(next.kind,'published')
  assert.equal(up.calls.length,2)
  assert.notEqual(up.calls[1].requestId,entry.requestId)
  assert.deepEqual(up.calls[1].setup,edited)

  // If the earlier request definitely created nothing, the edit goes out with a new ID right away.
  await createPublisher({storage,scope,post:down.post,wait:noWait,retries:0}).publish(setup)
  const stale = readPending(storage,scope).requestId
  const window = recorder(fail('WINDOW'),study)
  assert.equal((await createPublisher({storage,scope,post:window.post,wait:noWait}).publish(edited)).kind,'published')
  assert.equal(window.calls[0].requestId,stale)
  assert.notEqual(window.calls[1].requestId,stale)
  assert.deepEqual(window.calls[1].setup,edited)
  assert.equal(storage.map.size,0)
})

test('a definite rejection clears the entry and leaves the draft editable', async t => {
  for (const code of ['BAD_INPUT','WINDOW','STUDY_LIMIT','FORBIDDEN']) {
    const storage = memory()
    const {calls,post} = recorder(fail(code))
    const outcome = await createPublisher({storage,scope,post,wait:noWait}).publish(setup)
    assert.equal(outcome.kind,'rejected',code)
    assert.equal(outcome.error.code,code)
    assert.equal(calls.length,1)
    assert.equal(storage.map.size,0)
  }
  // A gate error after an attempt that may have arrived proves nothing, so the entry stays.
  const storage = memory()
  const {calls,post} = recorder(fail('NETWORK'),fail('FORBIDDEN'))
  const outcome = await createPublisher({storage,scope,post,wait:noWait}).publish(setup)
  assert.equal(outcome.kind,'pending')
  assert.equal(outcome.error.code,'FORBIDDEN')
  assert.equal(calls.length,2)
  assert.equal(readPending(storage,scope).requestId,calls[0].requestId)
})

test('a reused request ID is reported, cleared and never retried with a new ID', async t => {
  const storage = memory()
  const {calls,post} = recorder(fail('REQUEST_REUSED'))
  const outcome = await createPublisher({storage,scope,post,wait:noWait}).publish(setup)
  assert.equal(outcome.kind,'reused')
  assert.equal(outcome.error.code,'REQUEST_REUSED')
  assert.equal(calls.length,1)
  assert.equal(storage.map.size,0)
})

test('success clears only its own entry, not a newer one from another tab', async t => {
  const storage = memory()
  let answer
  const tabA = createPublisher({storage,scope,wait:noWait,post:() => new Promise(resolve => { answer = resolve })})
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const slow = tabA.publish(setup)
  await tick()
  const idA = readPending(storage,scope).requestId

  // Tab B finds tab A's request pending and resolves it to the same study instead of creating one.
  let finishB
  const b = recorder(study,() => new Promise(resolve => { finishB = resolve }))
  const tabB = createPublisher({storage,scope,post:b.post,wait:noWait})
  assert.deepEqual(await tabB.publish(setup),{kind:'published',study})
  assert.equal(b.calls[0].requestId,idA)
  // Tab B then starts a different publication that is still in flight.
  const inFlight = tabB.publish(edited)
  await tick()
  const idB = readPending(storage,scope).requestId
  assert.notEqual(idB,idA)

  answer(study)
  assert.deepEqual(await slow,{kind:'published',study})
  assert.equal(readPending(storage,scope).requestId,idB)
  finishB({id:'study-2'})
  assert.equal((await inFlight).kind,'published')
  assert.equal(storage.map.size,0)
})

test('drafts in the existing format still load next to a pending publication', () => {
  const storage = memory()
  const draft = {
    title:'Old draft',intro:'Saved before publish IDs.',task:'Try it.',
    questions:[{id:'q1',type:'text',prompt:'What happened?',required:false}],
    capacity:'10',reward:'0.01',memoTest:false,closes:'2026-12-25T12:00',starts:'close',
    opens:'2026-12-26T12:00',expires:'2027-01-01T12:00'
  }
  storage.setItem(scope,JSON.stringify(draft))
  assert.deepEqual(readDraft(storage,scope),draft)
  storage.setItem(pendingKey(scope),JSON.stringify({v:1,scope,requestId:requestId(),setup}))
  assert.notEqual(pendingKey(scope),scope)
  assert.deepEqual(readDraft(storage,scope),draft)
  assert.equal(readDraft(storage,'unpaired:builder:testnet:other'),undefined)
  storage.setItem(scope,JSON.stringify({title:'No questions',reward:'0.01'}))
  assert.equal(readDraft(storage,scope),undefined)
  // A pending entry for another draft or workspace is ignored.
  assert.equal(readPending(storage,'unpaired:builder:sandbox:new'),undefined)
  storage.setItem(pendingKey('other'),JSON.stringify({v:1,scope,requestId:requestId(),setup}))
  assert.equal(readPending(storage,'other'),undefined)
})

test('a dropped reply from the real server is retried into a single study', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const research = createResearch(db,{publish() {},close() {},stats:() => ({claimed:0,submitted:0,confirmed:0,acknowledged:0})})
  const origin = 'http://127.0.0.1:4321'
  const server = createServer({role:'research',mode:'testnet',researchUrl:origin,treasuryUrl:'http://127.0.0.1:4322',
    handlers:research,adminToken:'research-secret'})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const send = body => new Promise((resolve,reject) => {
    const req = request({hostname:'127.0.0.1',port:server.address().port,method:'POST',path:'/api/publish',
      headers:{host:new URL(origin).host,origin,'content-type':'application/json',authorization:'Bearer research-secret'}}, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data',chunk => { text += chunk })
      res.on('end',() => resolve({status:res.statusCode,data:JSON.parse(text)}))
    })
    req.on('error',reject)
    req.end(JSON.stringify(body))
  })
  let sent = 0
  const post = async body => {
    const {status,data} = await send(body)
    // The first reply is dropped after the server has committed the study.
    if (++sent === 1) throw fail('NETWORK')
    if (status !== 200) throw Object.assign(new Error(data.error),{code:data.code})
    return data
  }
  const storage = memory()
  const outcome = await createPublisher({storage,scope,post,wait:noWait}).publish(setup)
  assert.equal(outcome.kind,'published')
  assert.equal(sent,2)
  assert.equal(db.prepare('SELECT count(*) AS n FROM studies').get().n,1)
  assert.deepEqual((await research.studies({})).map(s => s.id),[outcome.study.id])
  assert.equal(storage.map.size,0)
})

test('discarding forgets the pending publication, and a failed discard keeps it', async t => {
  const storage = memory()
  const lost = recorder(fail('NETWORK'))
  const publisher = createPublisher({storage,scope,wait:noWait,retries:0,post:lost.post})
  assert.equal((await publisher.publish(setup)).kind,'pending')
  const first = lost.calls[0].requestId
  publisher.discard()
  assert.equal(publisher.pending(),undefined)
  assert.equal(storage.map.size,0)
  // The next publication starts fresh with the current draft and a new ID.
  const next = recorder(study)
  const fresh = createPublisher({storage,scope,wait:noWait,post:next.post})
  assert.deepEqual(await fresh.publish(edited),{kind:'published',study})
  assert.equal(next.calls.length,1)
  assert.notEqual(next.calls[0].requestId,first)
  assert.deepEqual(next.calls[0].setup,edited)

  // Blocked storage: the discard fails visibly and the pending request stays the one to repeat.
  const blocked = {getItem() { throw fail('BLOCKED') },setItem() { throw fail('BLOCKED') },removeItem() { throw fail('BLOCKED') }}
  const again = recorder(fail('NETWORK'))
  const stuck = createPublisher({storage:blocked,scope,wait:noWait,retries:0,post:again.post})
  assert.equal((await stuck.publish(setup)).kind,'pending')
  assert.throws(() => stuck.discard(),{code:'BLOCKED'})
  assert.equal(stuck.pending()?.requestId,again.calls[0].requestId)
})

test('a pending publication from one network mode is never sent from the other', async t => {
  const storage = memory()
  const sandboxScope = 'unpaired:builder:sandbox:new'
  const lost = recorder(fail('NETWORK'))
  await createPublisher({storage,scope:sandboxScope,wait:noWait,retries:0,post:lost.post}).publish(setup)
  // Even a copy placed under the testnet key keeps its own scope and is ignored.
  storage.setItem(pendingKey(scope),storage.getItem(pendingKey(sandboxScope)))
  assert.equal(readPending(storage,scope),undefined)
  const testnet = recorder(study)
  const publisher = createPublisher({storage,scope,wait:noWait,post:testnet.post})
  assert.equal(await publisher.resume(setup),undefined)
  assert.deepEqual(await publisher.publish(setup),{kind:'published',study})
  assert.notEqual(testnet.calls[0].requestId,lost.calls[0].requestId)
  assert.ok(readPending(storage,sandboxScope))
})
