// Synthetic, single-browser demo only. No Node or wallet signing authority.
import { Buffer as Bytes } from 'buffer'
import { sha256 } from '@noble/hashes/sha2.js'
import { hmac } from '@noble/hashes/hmac.js'
const encode = (data, fmt) => fmt === 'base64url'
  ? Bytes.from(data).toString('base64').replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '')
  : Bytes.from(data).toString(fmt)
function asBytes(value) {
  const b = Bytes.from(value)
  const show = b.toString.bind(b)
  b.toString = fmt => fmt === 'base64url' ? encode(b, fmt) : show(fmt)
  return b
}
export const Buffer = {
  from: (value, fmt) => asBytes(Bytes.from(value,fmt==='base64url' ? 'base64' : fmt)),
  byteLength: Bytes.byteLength
}
export const randomBytes = n => asBytes(crypto.getRandomValues(new Uint8Array(n)))
export const randomInt = n => {
  let value
  do { value = crypto.getRandomValues(new Uint32Array(1))[0] } while (value >= 2**32 - (2**32 % n))
  return value % n
}
function digest(name, hash) {
  if (name !== 'sha256') throw Error('Unexpected algorithm')
  return {update(value) {hash.update(Bytes.from(value));return this},digest(fmt){return encode(hash.digest(),fmt)}}
}
export const createHash = name => digest(name,sha256.create())
export const createHmac = (name,key) => digest(name,hmac.create(sha256,key))
// Equality between synthetic, local values only. The real two-service build
// uses Node's timingSafeEqual on the server.
export const timingSafeEqual = (left,right) => Bytes.compare(left,right) === 0
