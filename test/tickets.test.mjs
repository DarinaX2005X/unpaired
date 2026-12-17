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
