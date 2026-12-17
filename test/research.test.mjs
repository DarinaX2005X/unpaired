import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { createResearch } from '../server/research.mjs'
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

