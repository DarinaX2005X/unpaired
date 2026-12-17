import { RSABSSA } from '@cloudflare/blindrsa-ts'

const suite = RSABSSA.SHA384.PSS.Randomized()
const bytes = 384 // 3072-bit dedicated signing key
const randomPrefix = 32
const serialSize = 32

function encode(data) {
  return btoa(String.fromCharCode(...data)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '')
}

function decode(text, length) {
  if (typeof text !== 'string' || text.length !== Math.ceil(length * 4 / 3)) throw Error('Invalid length')
  const data = Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')), c => c.charCodeAt(0))
  if (data.length !== length || encode(data) !== text) throw Error('Noncanonical encoding')
  return data
}

function header(policy) {
  if (typeof policy !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(policy)) throw Error('Invalid policy')
  return new TextEncoder().encode('unpaired/reward/v1\0' + policy + '\0')
}

export function generateKeys() {
  return RSABSSA.SHA384.generateKey({modulusLength:bytes * 8, publicExponent:Uint8Array.of(1,0,1)})
}

// Only request goes to the issuer. Keep state locally until finish succeeds.
export async function blind(publicKey, policy) {
  const serial = crypto.getRandomValues(new Uint8Array(serialSize))
  const prepared = suite.prepare(Uint8Array.of(...header(policy), ...serial))
  const {blindedMsg, inv} = await suite.blind(publicKey, prepared)
  return {request:encode(blindedMsg), state:{policy, message:encode(prepared), inverse:encode(inv)}}
}

// The issuer must authorize the invitation and reserve it for this exact request first.
export async function sign(privateKey, request) {
  return encode(await suite.blindSign(privateKey, decode(request, bytes)))
}

export async function finish(publicKey, {policy,message,inverse}, reply) {
  const prepared = decode(message, randomPrefix + header(policy).length + serialSize)
  const signature = await suite.finalize(publicKey, prepared, decode(reply, bytes), decode(inverse, bytes))
  return {message, signature:encode(signature)}
}

// Both policy and key must come from the payout service's own configuration.
export async function verify(publicKey, policy, ticket) {
  const prefix = header(policy)
  try {
    if (!ticket || Object.keys(ticket).sort().join('|') !== 'message|signature') return null
    const prepared = decode(ticket.message, randomPrefix + prefix.length + serialSize)
    if (!prefix.every((b, i) => prepared[randomPrefix + i] === b)) return null
    const signature = decode(ticket.signature, bytes)
    if (!await suite.verify(publicKey, signature, prepared)) return null
    return encode(prepared.slice(-serialSize))
  } catch {
    return null
  }
}
