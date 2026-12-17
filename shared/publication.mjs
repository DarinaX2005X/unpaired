// Publishing a study exactly once, even when the reply is lost or the tab reloads.
// Before posting, the exact setup and a random request ID are saved next to the draft.
// Until the server answers definitely, every retry repeats that request unchanged, and
// the server returns the study it already created instead of creating a second one.
// Only the setup and the request ID are stored here, never operator or wallet credentials.

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/**
 * @typedef {{getItem(key:string):string|null; setItem(key:string,value:string):void; removeItem(key:string):void}} Store
 * @typedef {{v:1; scope:string; requestId:string; setup:object}} Pending
 * @typedef {{kind:'published'; study:any}} Published
 * @typedef {{kind:'earlier'; study:any}} Earlier
 * @typedef {{kind:'pending'|'rejected'|'reused'; error:any}} Failed
 * @typedef {Published|Earlier|Failed} Outcome
 */

// The server rejects these before it looks up or creates anything for the request ID.
// After an attempt that may have reached the server, they prove nothing about that attempt.
const gates = new Set(['FORBIDDEN','BAD_HOST','BAD_ORIGIN','NOT_FOUND','TOO_LARGE','JSON_REQUIRED','POST_REQUIRED'])
// The server checks for an earlier study under the request ID before these, so none exists.
const settled = new Set(['BAD_INPUT','WINDOW','STUDY_LIMIT'])

/** @param {(bytes:Uint8Array)=>Uint8Array} [random] */
export function requestId(random = bytes => crypto.getRandomValues(bytes)) {
  const bytes = random(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}

/** Mirrors the server: 43 base64url characters that decode to 32 bytes and encode back unchanged. */
export function isRequestId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) && alphabet.indexOf(value[42]) % 4 === 0
}

/** Stable JSON with sorted object keys, matching how the server compares setups. */
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
  }
  return JSON.stringify(value)
}

/** The pending publication sits next to its draft, so each workspace and draft has its own. */
export const pendingKey = (/** @type {string} */ draftKey) => draftKey + ':publish'

/**
 * Reads a saved draft in the existing format. Returns undefined when there is none.
 * @param {Store} storage
 * @param {string} key
 */
export function readDraft(storage, key) {
  const value = JSON.parse(storage.getItem(key) || 'null')
  if (value?.questions?.length && typeof value.reward === 'string') return value
}

/**
 * @param {Store} storage
 * @param {string} scope
 * @returns {Pending|undefined}
 */
export function readPending(storage, scope) {
  const value = JSON.parse(storage.getItem(pendingKey(scope)) || 'null')
  if (value?.v === 1 && value.scope === scope && isRequestId(value.requestId) &&
      value.setup && typeof value.setup === 'object') return value
}

/**
 * @param {{
 *   storage:Store; scope:string;
 *   post:(body:{setup:object; requestId:string})=>Promise<any>;
 *   random?:(bytes:Uint8Array)=>Uint8Array;
 *   wait?:(ms:number)=>Promise<unknown>;
 *   retries?:number; timeoutMs?:number
 * }} options
 */
export function createPublisher({storage, scope, post, random, wait = ms => new Promise(go => setTimeout(go, ms)),
  retries = 2, timeoutMs = 30000}) {
  const key = pendingKey(scope)
  // Keeps retries in this tab working when browser storage is unavailable.
  /** @type {Pending|undefined} */
  let memory

  function pending() {
    try { return readPending(storage, scope) ?? memory } catch { return memory }
  }
  /** @param {Pending} entry */
  function save(entry) {
    memory = entry
    try { storage.setItem(key, JSON.stringify(entry)) } catch { /* Retries in this tab still use the same ID. */ }
  }
  // Another tab may have started a newer publication; leave it alone.
  /** @param {string} id */
  function clear(id) {
    if (memory?.requestId === id) memory = undefined
    try { if (readPending(storage, scope)?.requestId === id) storage.removeItem(key) } catch { /* Nothing to clear. */ }
  }
  /** @param {Promise<any>} reply */
  function limit(reply) {
    let timer
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('The service did not respond. Check your connection and try again.'), {code:'TIMEOUT'})), timeoutMs)
    })
    return Promise.race([reply, late]).finally(() => clearTimeout(timer))
  }

  /**
   * Sends one entry until the server answers definitely or the retries run out.
   * @param {Pending} entry
   * @param {boolean} fresh whether no earlier attempt with this ID can have reached the server
   * @returns {Promise<Published|Failed>}
   */
  async function attempt(entry, fresh) {
    for (let n = 0; ; n++) {
      try {
        const study = await limit(post({setup:entry.setup, requestId:entry.requestId}))
        clear(entry.requestId)
        return {kind:'published', study}
      } catch (error) {
        const code = /** @type {any} */ (error)?.code
        if (code === 'REQUEST_REUSED') {
          clear(entry.requestId)
          return {kind:'reused', error}
        }
        if (settled.has(code) || (fresh && gates.has(code))) {
          clear(entry.requestId)
          return {kind:'rejected', error}
        }
        // A gate error keeps an earlier, possibly delivered attempt pending without retrying.
        if (gates.has(code) || n >= retries) return {kind:'pending', error}
        fresh = false
        await wait(1000 * (n + 1))
      }
    }
  }

  /**
   * @param {object} setup
   * @returns {Promise<{outcome:Outcome; same:boolean}|undefined>}
   */
  async function settle(setup) {
    const entry = pending()
    if (!entry) return
    const same = canonical(entry.setup) === canonical(setup)
    const outcome = await attempt(entry, false)
    // The earlier request created a study, but the draft has changed since.
    if (outcome.kind === 'published' && !same) return {outcome:{kind:'earlier', study:outcome.study}, same}
    return {outcome, same}
  }

  /**
   * Settles a pending publication, if any, by repeating it with the same ID and setup.
   * @param {object} setup the setup the editor would publish now
   * @returns {Promise<Outcome|undefined>}
   */
  async function resume(setup) {
    return (await settle(setup))?.outcome
  }

  /**
   * Publishes the setup once. A pending publication is settled first and never overwritten.
   * @param {object} setup
   * @returns {Promise<Outcome>}
   */
  async function publish(setup) {
    const earlier = await settle(setup)
    // Only an earlier request that definitely created nothing and carried other content lets a new one start.
    if (earlier && (earlier.same || earlier.outcome.kind !== 'rejected')) return earlier.outcome
    /** @type {Pending} */
    const entry = {v:1, scope, requestId:requestId(random), setup}
    save(entry)
    return attempt(entry, true)
  }

  /**
   * Forgets the pending publication when the operator discards the draft.
   * Throws when storage refuses, and then keeps the pending request in this tab as well.
   */
  function discard() {
    storage.removeItem(key)
    memory = undefined
  }

  return {pending, resume, publish, discard}
}
