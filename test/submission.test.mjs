import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import {invitationHash} from '../shared/invitations.mjs'
import {createResearch} from '../server/research.mjs'
import {blind,finish,verify} from '../shared/tickets.mjs'
import {prepareAnswers,editableDraft} from '../src/submission.mjs'

test('a rejected optional blank can be edited, and uncertain delivery retains the original ticket',async t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const r=createResearch(db,{publish(){},stats(){return {claimed:0,submitted:0,confirmed:0,acknowledged:0}}})
  const closes=Date.now()+3600000
  const {id}=await r.publish({setup:{
    title:'Usability',intro:'Test the design.',task:'Find the wallet.',capacity:1,reward:10000,
    closes,claimOpens:0,claimExpires:closes+3600000,memoTest:false,questions:[
      {id:'review',prompt:'What happened?',type:'text',required:true},
      {id:'extra',prompt:'Anything else?',type:'text',required:false}
    ]
  }})
  const token=randomBytes(32).toString('base64url')
  await r.invite({id,hashes:[await invitationHash(token)]})
  const session=await r.enter({token})
  const key=await crypto.subtle.importKey('jwk',session.publicKey,{name:'RSA-PSS',hash:'SHA-384'},true,['verify'])
  const answers={review:'  It was hard.\n',extra:' \t\n\u00a0'}
  const pending={answers,...await blind(key,id),returnKey:randomBytes(32).toString('base64url')}
  const send=({answers,request,returnKey})=>r.submit({token,answers,request,returnKey})
  await assert.rejects(send(pending),{code:'BAD_INPUT'})
  const recovery=editableDraft(pending,'BAD_INPUT')
  assert.deepEqual(recovery,{draft:answers,code:'BAD_INPUT'})
  const ready=prepareAnswers(recovery.draft)
  assert.deepEqual(ready,{review:answers.review,extra:''})
  const retry={answers:ready,...await blind(key,id),returnKey:randomBytes(32).toString('base64url')}
  const saved=JSON.stringify(retry)
  await send(retry) // response lost
  assert.equal(editableDraft(retry,'NETWORK'),undefined)
  assert.equal(JSON.stringify(retry),saved)
  const restored=JSON.parse(saved)
  const {reply}=await send(restored)
  assert.ok(await verify(key,id,await finish(key,restored.state,reply)))
  assert.equal((await r.results({id})).threads.length,1)
})
