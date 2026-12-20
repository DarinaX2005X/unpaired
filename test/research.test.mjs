import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { createResearch } from '../server/research.mjs'
import { createTreasury } from '../server/treasury.mjs'
import { invitationHash } from '../shared/invitations.mjs'
import { blind, finish, verify } from '../shared/tickets.mjs'

const secret = () => randomBytes(32).toString('base64url')
const closes = Date.now() + 3600000
const setup = {
  title:'Activity view',intro:'Try the new layout.',task:'Find a transfer.',capacity:2,reward:10000,
  closes,claimOpens:closes + 1,claimExpires:closes + 3600000,memoTest:true,
  questions:[
    {id:'score',type:'rating',prompt:'How easy?',required:true},
    {id:'found',type:'choice',prompt:'Found it?',required:true,options:['Yes','No']},
    {id:'note',type:'text',prompt:'Any other thoughts?',required:false}
  ]
}
function fixture(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const policies = new Map()
  const closed = new Set()
  const bridge = {
    publish:policy => policies.set(policy.id,policy),
    close:id => closed.add(id),
    stats:() => ({claimed:0,submitted:0,confirmed:0,acknowledged:0})
  }
  return {db,bridge,policies,closed,r:createResearch(db,bridge)}
}

test('strict setup rejects invalid dates, limits, unsafe keys and financial fields', async t => {
  const {r,policies} = fixture(t)
  const q = setup.questions[0]
  for (const patch of [
    {closes:0},{claimOpens:closes-1},{claimExpires:closes+1},{reward:1},{reward:100000001},
    {capacity:201},{questions:[]},{questions:[q,q]},{questions:[{...q,id:'__proto__'}]},
    {questions:[{...setup.questions[1],options:['No','No']}]},{address:'never'},{title:' '}
  ]) await assert.rejects(r.publish({setup:{...setup,...patch}}),err => [400,422].includes(err.status))
  assert.equal(policies.size,0)
  await assert.rejects(r.studies({unexpected:true}),{code:'BAD_INPUT'})
})

test('publish rolls back if treasury declines the policy', async t => {
  const {r,bridge} = fixture(t)
  bridge.publish = () => { throw Error('Declined') }
  await assert.rejects(r.publish({setup:{...setup,claimOpens:0}}),/Declined/)
  assert.deepEqual(await r.studies({}),[])
})

test('lost final invitation response can be replayed after restart without spending more slots', async t => {
  const {r,db,bridge,policies} = fixture(t)
  const {id} = await r.publish({setup})
  const tokens = [secret(),secret()]
  const hashes = await Promise.all(tokens.map(invitationHash))
  await assert.rejects(r.invite({id,hashes:[hashes[0],hashes[0]]}),{code:'BAD_INPUT'})
  await assert.rejects(r.invite({id,count:1}),{code:'BAD_INPUT'})
  await r.invite({id,hashes}) // Commit succeeds but its HTTP reply never reaches Studio.
  const retry = createResearch(db,bridge)
  assert.deepEqual(await retry.invite({id,hashes}),{invited:2})
  await assert.rejects(retry.invite({id,hashes:[hashes[0],secret()]}),{code:'CONFLICT'})
  await assert.rejects(retry.invite({id,hashes:[secret()]}),{code:'CAPACITY'})
  for (const token of tokens) assert.equal((await retry.enter({token})).id,id)
  assert.deepEqual(db.prepare('SELECT tokenHash FROM invitations').all().map(row=>row.tokenHash).sort(),[...hashes].sort())
  assert.equal(policies.get(id).capacity,2)
  assert.equal((await retry.results({id})).study.invited,2)
})

test('two responses, reverse ticket verification, private threads and replay after early close', async t => {
  const {r,db,policies,closed,bridge} = fixture(t)
  const {id} = await r.publish({setup},true)
  const policy = policies.get(id)
  assert.equal(policy.example,true)
  assert.equal(policy.publicKey.d,undefined)
  assert.deepEqual(Object.keys(policy).sort(),[
    'id','title','reward','capacity','memoTest','publicKey','claimOpens','claimExpires','example'
  ].sort())
  const [a,b] = [secret(),secret()]
  const hashes = await Promise.all([a,b].map(invitationHash))
  await r.invite({id,hashes})
  await assert.rejects(r.invite({id,hashes:[secret()]}),{code:'CAPACITY'})
  const session = await r.enter({token:a})
  const pub = await crypto.subtle.importKey('jwk',session.publicKey,{name:'RSA-PSS',hash:'SHA-384'},true,['verify'])
  const first = await blind(pub,id), second = await blind(pub,id)
  const left = {token:a,returnKey:secret(),request:first.request,answers:{score:'1',found:'No'}}
  const right = {token:b,returnKey:secret(),request:second.request,answers:{score:'5',found:'Yes',note:'Easy'}}
  for (const patch of [{score:'0'},{score:1},{found:'Other'},{note:'x'.repeat(3001)},{extra:'x'},{['__proto__']:'x'}]) {
    await assert.rejects(r.submit({...left,answers:{...left.answers,...patch}}),{code:'BAD_INPUT'})
  }
  await assert.rejects(r.submit({...left,answers:{}}),{code:'REQUIRED'})
  await assert.rejects(r.submit({...left,request:'A'.repeat(512)}),{code:'BAD_INPUT'})
  await assert.rejects(r.submit({...left,address:'no'}),{code:'BAD_INPUT'})
  const [result,again] = await Promise.all([r.submit(left),r.submit(left)])
  assert.ok(result.reply === again.reply)
  const other = await r.submit(right)
  assert.deepEqual(await r.invite({id,hashes}),{invited:2})
  await assert.rejects(r.enter({token:a}),{code:'USED'})
  const ticketB = await finish(pub,second.state,other.reply)
  const ticketA = await finish(pub,first.state,result.reply)
  const serialB = await verify(pub,id,ticketB)
  const serialA = await verify(pub,id,ticketA)
  assert.ok(serialB && serialA && serialA !== serialB)
  const end = await r.close({id})
  assert.ok(closed.has(id))
  assert.equal(end.claimOpens,setup.claimOpens)
  assert.equal(end.responses,2)
  assert.equal(end.status,'closed')
  await assert.rejects(r.enter({token:a}),{code:'USED'})
  const resumed = createResearch(db,bridge)
  assert.ok((await resumed.submit({...left,answers:{found:'No',score:'1'}})).reply === result.reply)
  for (const patch of [{returnKey:secret()},{request:second.request},{answers:right.answers}]) {
    await assert.rejects(resumed.submit({...left,...patch}),{code:'USED'})
  }
  const {threads} = await r.results({id})
  const threadId = threads.find(row => row.answers.score === '1').id
  await assert.rejects(r.followup({id:'other',threadId,text:'Hi'}),{code:'NOT_FOUND'})
  await r.followup({id,threadId,text:'Where first?'})
  const {returnKey} = left
  const after = await r.respond({returnKey,text:'Activity'})
  assert.deepEqual(after.messages,[{from:'researcher',text:'Where first?'},{from:'participant',text:'Activity'}])
  assert.deepEqual(await r.conversation({returnKey}),after)
  assert.deepEqual((await r.conversation({returnKey:right.returnKey})).messages,[])
  await assert.rejects(r.respond({returnKey,text:'x'.repeat(2001)}),{code:'BAD_INPUT'})
  const report = await r.report({id})
  assert.equal(report.answers.length,2)
  const exported = JSON.stringify([report,threads,await r.studies({}),session])
  const storage = JSON.stringify(['invitations','threads','messages'].map(table =>
    db.prepare('SELECT * FROM ' + table).all()))
  for (const secretValue of [a,b,left.returnKey,right.returnKey,first.request,second.request,serialA,serialB]) {
    assert.ok(!exported.includes(secretValue) && !storage.includes(secretValue))
  }
  assert.ok(!exported.includes(result.reply))
  assert.ok(!JSON.stringify(report).includes(threadId))
})

test('decisions and optional questions stay with one observation, even across declines and retries', async t => {
  const {r} = fixture(t)
  const {id} = await r.publish({setup},true)
  const returnKey = secret(), other = secret()
  const answers = {score:'1',found:'No',note:'I looked under Transfers.'}
  const [threadId] = await r._exampleResponses(id,[
    {returnKey,answers}, {returnKey:other,answers:{score:'5',found:'Yes'}}
  ])
  const initial = {title:setup.title,task:setup.task,questions:setup.questions,answers,messages:[]}
  assert.deepEqual(await r.conversation({returnKey}),initial)
  const report = await r.report({id})
  const count = async () => (await r.studies({}))[0].replies
  const update = {id,threadId,text:'Transfers still shows outgoing payments only.'}
  for (const fields of [{question:'Where?'},{decision:'fixed'},{decision:'kept',question:' '},
      {decision:'changed',question:'x'.repeat(501)},{decision:'kept',address:'no'}]) {
    await assert.rejects(r.followup({...update,...fields}),{code:'BAD_INPUT'})
  }
  const decline = after => r.respond({returnKey,declined:true,after})
  await r.followup({...update,decision:'kept'})
  await assert.rejects(decline(1),{code:'THREAD_CHANGED'}) // No question.
  const ask = {...update,decision:'kept',question:'What did you expect there?'}
  await r.followup(ask)
  await r.followup(ask)
  const revised = await r.followup({...ask,question:'Would you look here for incoming payments?'})
  assert.equal(revised.messages.length,3)
  assert.deepEqual(revised.messages[0],{from:'researcher',text:update.text,decision:'kept'})
  await assert.rejects(decline(2),{code:'THREAD_CHANGED'}) // A newer question arrived.
  const skipped = await decline(3)
  assert.deepEqual(await decline(3),skipped)
  // The server supplied the decline text. It is not a participant quotation.
  await assert.rejects(r.saveFinding({id,finding:{id:'made-up',statement:'Not their words',metric:null,
    quotes:[{threadId,text:skipped.messages.at(-1).text}]}}),{code:'QUOTE'})
  assert.equal(await count(),0)
  const next = await r.followup({id,threadId,text:'Can we send the next version?'})
  assert.deepEqual((await decline(3)).messages,next.messages) // Replay cannot skip a new question.
  const correction = await r.respond({returnKey,text:'I meant the search inside Transfers.'})
  assert.equal(await count(),1)
  assert.deepEqual(correction.answers,answers)
  const thread = (await r.results({id})).threads.find(t => t.id === threadId)
  assert.deepEqual(thread,{id:threadId,answers,messages:correction.messages})
  assert.deepEqual(await r.conversation({returnKey:other}),{...initial,answers:{score:'5',found:'Yes'}})
  assert.deepEqual(await r.report({id}),report)
  await r.followup({id,threadId,text:'Thanks for clarifying.'})
  assert.equal(await count(),0)
})

test('competing requests release one signature, and close blocks a pending new submission', async t => {
  const {r} = fixture(t)
  const {id} = await r.publish({setup})
  const [token,unused] = [secret(),secret()]
  await r.invite({id,hashes:await Promise.all([token,unused].map(invitationHash))})
  const session = await r.enter({token})
  const pub = await crypto.subtle.importKey('jwk',session.publicKey,{name:'RSA-PSS',hash:'SHA-384'},true,['verify'])
  const requests = await Promise.all([blind(pub,id),blind(pub,id)])
  const results = await Promise.allSettled(requests.map(({request}) =>
    r.submit({token,request,returnKey:secret(),answers:{score:'2',found:'No'}})))
  assert.equal(results.filter(x => x.status === 'fulfilled').length,1)
  assert.equal(results.find(x => x.status === 'rejected').reason.code,'USED')
  const pending = r.submit({token:unused,request:requests[0].request,returnKey:secret(),answers:{score:'4',found:'Yes'}})
  await r.close({id})
  await assert.rejects(pending,{code:'CLOSED'})
  await assert.rejects(r.enter({token:unused}),{code:'CLOSED'})
  assert.equal((await r.studies({}))[0].responses,1)
})


test('concurrent studies stay separate and every count matches its rows', async t => {
  const dbs = [new DatabaseSync(':memory:'),new DatabaseSync(':memory:')]
  t.after(() => dbs.forEach(db => db.close()))
  const wallet = {mode:'sandbox',validate:async a => a.startsWith('shielded-'),balance:async () => 1e9,
    send:async ({id}) => ({txid:'t' + id}),lookup:async ({id}) => ({state:'confirmed',txid:'t' + id,height:5})}
  const treasury = createTreasury(dbs[1],wallet)
  const r = createResearch(dbs[0],{publish:treasury._publish,close:treasury._close,stats:treasury._stats})
  const studies = {}
  const tokens = {}
  for (const [name,capacity,invited] of [['A',3,3],['B',2,2],['C',2,0],['D',1,1]]) {
    studies[name] = (await r.publish({setup:{...setup,title:'Study ' + name,capacity,claimOpens:0}})).id
    tokens[name] = Array.from({length:invited},secret)
    if (invited) await r.invite({id:studies[name],hashes:await Promise.all(tokens[name].map(invitationHash))})
  }
  async function respond(name,i,note) {
    const id = studies[name]
    const pub = await crypto.subtle.importKey('jwk',(await r.enter({token:tokens[name][i]})).publicKey,
      {name:'RSA-PSS',hash:'SHA-384'},true,['verify'])
    const {request,state} = await blind(pub,id)
    const body = {token:tokens[name][i],returnKey:secret(),request,answers:{score:'3',found:'Yes',note}}
    return {body,finish:async reply => ({policy:id,ticket:await finish(pub,state,reply)})}
  }
  const entries = await Promise.all([respond('A',0,'a0'),respond('A',1,'a1'),respond('B',0,'b0'),respond('B',1,'b1'),
    respond('A',0,'a0 again')])
  // All five arrive at once. The duplicate use of one invitation is the only one refused.
  const outcomes = await Promise.allSettled(entries.map(e => r.submit(e.body)))
  assert.deepEqual(outcomes.map(o => o.status === 'fulfilled' ? 'ok' : o.reason.code).sort(),['USED','ok','ok','ok','ok'])
  const winner = outcomes[0].status === 'fulfilled' ? 0 : 4
  const pass = async i => entries[i].finish(outcomes[i].value.reply)
  const passes = {a0:await pass(winner),a1:await pass(1),b0:await pass(2),b1:await pass(3)}

  const thread = async (name,note) => (await r.results({id:studies[name]})).threads.find(x => x.answers.note.startsWith(note)).id
  const a0 = await thread('A','a0')
  await r.followup({id:studies.A,threadId:a0,text:'Why?'})
  await r.followup({id:studies.B,threadId:await thread('B','b1'),text:'Why?'})
  // Identifiers from one study never reach another.
  await assert.rejects(r.followup({id:studies.B,threadId:a0,text:'Cross'}),{code:'NOT_FOUND'})
  await assert.rejects(r.invite({id:studies.B,hashes:[await invitationHash(tokens.A[2])]}),{code:'CONFLICT'})
  await assert.rejects(treasury.inspect({pass:{...passes.a1,policy:studies.B}}),{code:'INVALID_TICKET'})
  await r.close({id:studies.B})

  const pay = async (p,settle) => {
    const {id} = await treasury.redeem({pass:p,address:'shielded-x',receiptKey:secret()})
    if (settle) { await treasury.approve({id}); await treasury.reconcile({id}) }
  }
  await pay(passes.a0,false)
  await pay(passes.b0,false)
  await pay(passes.b1,true)

  const rows = (sql,id) => dbs[0].prepare(sql).get(id).n
  const payments = id => dbs[1].prepare("SELECT count(*) AS n, count(*) FILTER (WHERE state='confirmed') AS c FROM payments WHERE policy=?").get(id)
  const all = await r.studies({})
  assert.equal(all.length,4)
  for (const s of all) {
    const {threads} = await r.results({id:s.id})
    const {answers,study} = await r.report({id:s.id})
    assert.equal(s.invited,rows('SELECT count(*) AS n FROM invitations WHERE study=?',s.id))
    assert.equal(s.responses,rows('SELECT count(*) AS n FROM threads t JOIN invitations i ON i.tokenHash=t.invitation WHERE i.study=?',s.id))
    assert.equal(threads.length,s.responses)
    assert.equal(answers.length,s.responses)
    const replies = threads.filter(t => t.messages.at(-1)?.from === 'participant' && !t.messages.at(-1).declined).length
    assert.ok(!Object.hasOwn(study,'replies'))
    assert.deepEqual({...study,replies},s)
    assert.equal(s.stats.claimed,payments(s.id).n)
    assert.equal(s.stats.confirmed,payments(s.id).c)
    // Every denominator a report can use is ordered: paid within claimed within responded within invited.
    assert.ok(s.stats.acknowledged <= s.stats.confirmed && s.stats.confirmed <= s.stats.submitted &&
      s.stats.submitted <= s.stats.claimed && s.stats.claimed <= s.responses &&
      s.responses <= s.invited && s.invited <= s.capacity)
    // Answers belong to their own study only.
    const prefix = s.title.slice(-1).toLowerCase()
    assert.ok(answers.every(a => a.note.startsWith(prefix)))
  }
  const by = name => all.find(s => s.id === studies[name])
  const summary = name => [by(name).invited,by(name).responses,by(name).stats.claimed,by(name).stats.confirmed,by(name).status]
  assert.deepEqual(summary('A'),[3,2,1,0,'open'])
  assert.deepEqual(summary('B'),[2,2,2,1,'closed'])
  // A study with no invitations or responses reports zeros, never a missing or fractional value.
  assert.deepEqual(summary('C'),[0,0,0,0,'open'])
  assert.deepEqual((await r.report({id:studies.C})).answers,[])
  assert.deepEqual(summary('D'),[1,0,0,0,'open'])
  const total = all.reduce((n,s) => n + s.responses,0)
  assert.equal(total,dbs[0].prepare('SELECT count(*) AS n FROM threads').get().n)
  assert.equal(all.reduce((n,s) => n + s.stats.claimed,0),dbs[1].prepare('SELECT count(*) AS n FROM payments').get().n)
  assert.equal(dbs[0].prepare('SELECT count(*) AS n FROM messages').get().n,2)
})

test('enrollment ends exactly at the deadline, and clock changes cannot undo an explicit close', async t => {
  const {r} = fixture(t)
  const {id} = await r.publish({setup:{...setup,capacity:4}})
  const tokens = [secret(),secret(),secret()]
  const batch = await Promise.all(tokens.map(invitationHash))
  await r.invite({id,hashes:batch})
  const session = await r.enter({token:tokens[0]})
  const pub = await crypto.subtle.importKey('jwk',session.publicKey,{name:'RSA-PSS',hash:'SHA-384'},true,['verify'])
  const submission = {token:tokens[0],returnKey:secret(),request:(await blind(pub,id)).request,answers:{score:'4',found:'Yes'}}
  const {reply} = await r.submit(submission)
  const late = {token:tokens[1],returnKey:secret(),request:(await blind(pub,id)).request,answers:{score:'2',found:'No'}}

  t.mock.timers.enable({apis:['Date'],now:closes - 1})
  assert.equal((await r.enter({token:tokens[1]})).id,id)
  assert.equal((await r.studies({}))[0].status,'open')
  // At the deadline itself enrollment has ended.
  t.mock.timers.setTime(closes)
  assert.equal((await r.studies({}))[0].status,'closed')
  await assert.rejects(r.enter({token:tokens[1]}),{code:'CLOSED'})
  await assert.rejects(r.submit(late),{code:'CLOSED'})
  await assert.rejects(r.invite({id,hashes:[await invitationHash(secret())]}),{code:'CLOSED'})
  await assert.rejects(r.publish({setup:{...setup,closes}}),{code:'WINDOW'})
  // A batch acknowledged before the deadline can still be retried, and earlier submissions replay.
  assert.deepEqual(await r.invite({id,hashes:batch}),{invited:3})
  assert.equal((await r.submit(submission)).reply,reply)
  // Known limit: the deadline follows the server clock, so a clock moved back before it reopens enrollment.
  t.mock.timers.setTime(closes - 1)
  assert.equal((await r.enter({token:tokens[1]})).id,id)
  // An explicit close is stored and holds whatever the clock does next.
  await r.close({id})
  for (const now of [closes - 3600000,closes + 1,closes - 1]) {
    t.mock.timers.setTime(now)
    assert.equal((await r.studies({}))[0].status,'closed')
    await assert.rejects(r.submit(late),{code:'CLOSED'})
  }
  assert.equal((await r.studies({}))[0].responses,1)
})

test('reward and capacity accept only whole numbers inside their limits', async t => {
  const {r,policies} = fixture(t)
  const bad = [10000.5,-10000,0,NaN,Infinity,-Infinity,'10000',null,true,[10000],{},2 ** 53,2 ** 53 + 2,
    Number.MAX_SAFE_INTEGER,Number.MAX_VALUE,1e-7,-0.5,'0x2710','1e4']
  for (const reward of [...bad,9999,100000001]) {
    await assert.rejects(r.publish({setup:{...setup,reward}}),{code:'BAD_INPUT'},'reward ' + String(reward))
  }
  for (const capacity of [...bad,1.5,201]) {
    await assert.rejects(r.publish({setup:{...setup,capacity}}),{code:'BAD_INPUT'},'capacity ' + String(capacity))
  }
  // The same values over JSON: overflowing literals become Infinity, fractions stay fractions.
  for (const literal of ['1e400','-1e400','10000.5','9007199254740993','1e8.5']) {
    let body
    try { body = JSON.parse('{"setup":' + JSON.stringify(setup).replace('"reward":10000','"reward":' + literal) + '}') }
    catch { continue }
    await assert.rejects(r.publish(body),{code:'BAD_INPUT'},literal)
  }
  assert.equal(policies.size,0)
  // Both limits themselves are accepted, and a whole number written with a decimal point is the same number.
  for (const [reward,capacity] of [[10000,1],[100000000,200],[JSON.parse('10000.0'),2]]) {
    assert.equal((await r.publish({setup:{...setup,reward,capacity}})).reward,reward)
  }
  assert.equal(policies.size,3)
})

test('concurrent submissions for one invitation sign once, not once per request', async t => {
  const {r} = fixture(t)
  const {id} = await r.publish({setup:{...setup,capacity:2}})
  const [first,second] = [secret(),secret()]
  await r.invite({id,hashes:await Promise.all([first,second].map(invitationHash))})
  const pub = await crypto.subtle.importKey('jwk',(await r.enter({token:first})).publicKey,
    {name:'RSA-PSS',hash:'SHA-384'},true,['verify'])
  const body = async token => ({token,returnKey:secret(),request:(await blind(pub,id)).request,answers:{score:'3',found:'Yes'}})
  // One blind signature takes seconds of CPU in this library and blocks the process while it runs.
  let start = performance.now()
  await r.submit(await body(first))
  const single = performance.now() - start
  const flood = await Promise.all(Array.from({length:5},() => body(second)))
  start = performance.now()
  const outcomes = await Promise.allSettled(flood.map(b => r.submit(b)))
  const elapsed = performance.now() - start
  assert.deepEqual(outcomes.map(o => o.status === 'fulfilled' ? 'ok' : o.reason.code).sort(),['USED','USED','USED','USED','ok'])
  assert.ok(elapsed < 2.5 * single,'five concurrent requests took ' + Math.round(elapsed) + ' ms, one took ' + Math.round(single) + ' ms')
})

test('signing a reward ticket leaves the process responsive to other requests', async t => {
  const {r} = fixture(t)
  const {id} = await r.publish({setup})
  const token = secret()
  await r.invite({id,hashes:[await invitationHash(token)]})
  const pub = await crypto.subtle.importKey('jwk',(await r.enter({token})).publicKey,
    {name:'RSA-PSS',hash:'SHA-384'},true,['verify'])
  const body = {token,returnKey:secret(),request:(await blind(pub,id)).request,answers:{score:'3',found:'Yes'}}
  const started = performance.now()
  const submitted = r.submit(body)
  // A short timer and a listing must not wait behind the signature, which takes seconds of CPU.
  const lateness = []
  for (let i = 0; i < 10; i++) {
    const before = performance.now()
    await new Promise(resolve => setTimeout(resolve,20))
    lateness.push(performance.now() - before - 20)
    assert.equal((await r.studies({})).length,1)
  }
  await submitted
  const total = performance.now() - started
  const worst = Math.max(...lateness)
  assert.ok(worst < 250,'the event loop stalled for ' + Math.round(worst) + ' ms during a ' + Math.round(total) + ' ms submission')
})

test('wallet details and bearer links never enter new answers, messages or the shared title', async t => {
  const {r,policies} = fixture(t)
  const marker='utest1'+'q'.repeat(70)
  await assert.rejects(r.publish({setup:{...setup,title:marker}}),{code:'PRIVATE_TEXT'})
  assert.equal(policies.size,0)
  const {id}=await r.publish({setup})
  const token=secret(), returnKey=secret()
  await r.invite({id,hashes:[await invitationHash(token)]})
  const session=await r.enter({token})
  const pub=await crypto.subtle.importKey('jwk',session.publicKey,{name:'RSA-PSS',hash:'SHA-384'},true,['verify'])
  const {request}=await blind(pub,id)
  const answers={score:'2',found:'No',note:'I copied '+marker}
  await assert.rejects(r.submit({token,returnKey,request,answers}),err=>
    err.code==='PRIVATE_TEXT'&&!err.message.includes(marker))
  assert.deepEqual((await r.report({id})).answers,[])
  assert.equal((await r.enter({token})).id,id)
  answers.note='I copied the wrong field.'
  await r.submit({token,returnKey,request,answers})
  const threadId=(await r.results({id})).threads[0].id
  await assert.rejects(r.respond({returnKey,text:'Try https://example.org/#claim/'+secret()}),{code:'PRIVATE_TEXT'})
  await assert.rejects(r.followup({id,threadId,text:marker}),{code:'PRIVATE_TEXT'})
  await assert.rejects(r.followup({id,threadId,text:'Updated',decision:'changed',question:'FA34-ACED-1234-00A2?'}),{code:'PRIVATE_TEXT'})
  assert.deepEqual((await r.conversation({returnKey})).messages,[])
  assert.deepEqual((await r.report({id})).answers,[answers])
})
