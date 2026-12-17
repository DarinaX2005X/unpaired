import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { RSABSSA } from '@cloudflare/blindrsa-ts'
import { generateKeys, blind, sign, finish, verify } from '../shared/tickets.mjs'

// Public values only, from RFC 9474, Appendix A.1, RSABSSA-SHA384-PSS-Randomized.
// https://www.rfc-editor.org/rfc/rfc9474.html#appendix-A.1
test('RFC 9474 Appendix A.1 finalization matches the published signature byte for byte', async () => {
  const vector = JSON.parse(readFileSync(new URL('./fixtures/rfc9474-a1.json', import.meta.url)))
  const bytes = field => new Uint8Array(Buffer.from(vector[field], 'hex'))
  const jwk = field => Buffer.from(bytes(field)).toString('base64url')
  const key = await crypto.subtle.importKey('jwk', {kty:'RSA', n:jwk('n'), e:jwk('e')},
    {name:'RSA-PSS', hash:'SHA-384'}, true, ['verify'])
  const suite = RSABSSA.SHA384.PSS.Randomized()
  const msg = bytes('prepared_msg')
  const sig = await suite.finalize(key,msg,bytes('blind_sig'),bytes('inv'))
  assert.deepEqual(sig,bytes('sig'))
  assert.ok(await suite.verify(key,sig,msg))
  msg[0] ^= 1
  assert.equal(await suite.verify(key,sig,msg),false)
  msg[0] ^= 1
  // Finalization itself checks the unblinded signature, so corrupted inputs never yield one.
  for (const [field, index] of [['blind_sig', 0], ['blind_sig', 511], ['inv', 0], ['inv', 511]]) {
    const changed = bytes(field)
    changed[index] ^= 1
    const args = field === 'blind_sig' ? [changed, bytes('inv')] : [bytes('blind_sig'), changed]
    await assert.rejects(suite.finalize(key, msg, ...args))
  }
  const tampered = bytes('sig')
  tampered[100] ^= 1
  assert.equal(await suite.verify(key,tampered,msg),false)
  const other = (await RSABSSA.SHA384.generateKey({modulusLength:4096, publicExponent:Uint8Array.of(1,0,1)})).publicKey
  assert.equal(await suite.verify(other,sig,msg),false)
})

test('the issuer signs only canonical blinded requests of the exact key size and below the modulus', async () => {
  const {publicKey,privateKey} = await generateKeys()
  const {request} = await blind(publicKey,'one')
  assert.equal(request.length, 512)
  const invalid = [
    '', request.slice(0,-1), request + 'A', request.slice(0,-4), request + 'AAAA',
    request.slice(0,-1) + '=', '+' + request.slice(1), '/' + request.slice(1),
    ' ' + request.slice(1), request.slice(0,-1) + '.', null, 42, {request},
    '_'.repeat(512) // 0xff..ff exceeds every 3072-bit modulus
  ]
  for (const value of invalid) await assert.rejects(sign(privateKey,value), undefined, String(value).slice(0,20))
  assert.equal((await sign(privateKey,request)).length, 512)
})

test('finishing rejects a reply from another key or a corrupted reply and state', async () => {
  const {publicKey,privateKey} = await generateKeys()
  const other = await generateKeys()
  const {request,state} = await blind(publicKey,'one')
  const reply = await sign(privateKey,request)
  const flip = text => (text[0] === 'A' ? 'B' : 'A') + text.slice(1)
  // A blinded request can exceed the other key's modulus, so either signing or finishing must refuse.
  await assert.rejects(sign(other.privateKey,request).then(foreign => finish(publicKey,state,foreign)))
  await assert.rejects(finish(publicKey,state,flip(reply)))
  await assert.rejects(finish(publicKey,{...state,inverse:flip(state.inverse)},reply))
  await assert.rejects(finish(publicKey,{...state,message:flip(state.message)},reply))
  await assert.rejects(finish(publicKey,{...state,policy:'three'},reply))
  await assert.rejects(finish(publicKey,state,reply.slice(0,-1)))
  await assert.rejects(finish(other.publicKey,state,reply))
  // The signed message, not the local policy label, carries the study binding.
  const relabeled = await finish(publicKey,{...state,policy:'two'},reply)
  assert.equal(await verify(publicKey,'two',relabeled),null)
  assert.ok(await verify(publicKey,'one',await finish(publicKey,state,reply)))
})

test('verification rejects wrong studies, near-miss policies, malformed and oversized tickets', async () => {
  const {publicKey,privateKey} = await generateKeys()
  const issue = async policy => {
    const {request,state} = await blind(publicKey,policy)
    return finish(publicKey,state,await sign(privateKey,request))
  }
  const ticket = await issue('study_one')
  const serial = await verify(publicKey,'study_one',ticket)
  assert.match(serial, /^[A-Za-z0-9_-]{43}$/)
  // The policy is length-delimited, so prefixes, extensions and case changes all fail.
  for (const policy of ['study_on','study_one_','Study_one','study-one','study_two'])
    assert.equal(await verify(publicKey,policy,ticket),null)
  // A ticket from another study under the same key never verifies for this one.
  assert.equal(await verify(publicKey,'study_one',await issue('study_two')),null)
  const malformed = [
    null, undefined, 'ticket', [], [ticket.message, ticket.signature], {},
    {message:ticket.message}, {signature:ticket.signature},
    {...ticket, message:ticket.message.slice(0,-1)}, {...ticket, message:ticket.message + 'A'},
    {...ticket, message:ticket.message + '='}, {...ticket, message:' ' + ticket.message.slice(1)},
    {...ticket, signature:ticket.signature.slice(0,-1)}, {...ticket, signature:ticket.signature + 'AAAA'},
    {...ticket, signature:'A'.repeat(512)}, {...ticket, signature:'_'.repeat(512)},
    {...ticket, signature:'A'.repeat(100000)}, {...ticket, message:'A'.repeat(100000)},
    {...ticket, message:123}, {...ticket, signature:null},
    {...ticket, policy:'study_one'}
  ]
  for (const value of malformed) assert.equal(await verify(publicKey,'study_one',value),null)
  // Policy and key come from the payout service's own configuration, never from the ticket.
  await assert.rejects(verify(publicKey,'bad policy',ticket))
  assert.equal(await verify(publicKey,'study_one',ticket),serial)
})

test('a blinded ticket binds its policy and dedicated key and rejects extra fields', async () => {
  const {publicKey,privateKey} = await generateKeys()
  const {request,state} = await blind(publicKey,'one')
  const reply = await sign(privateKey,request)
  const ticket = await finish(publicKey,state,reply)
  const serial = await verify(publicKey,'one',ticket)
  assert.ok(serial && !request.includes(serial))
  assert.equal(await verify(publicKey,'two',ticket),null)
  assert.equal(await verify((await generateKeys()).publicKey,'one',ticket),null)
  assert.equal(await verify(publicKey,'one',{...ticket,invite:'extra'}),null)
  for (const field of ['message','signature']) {
    const changed = (ticket[field][0] === 'A' ? 'B' : 'A') + ticket[field].slice(1)
    assert.equal(await verify(publicKey,'one',{...ticket,[field]:changed}),null)
  }
})
