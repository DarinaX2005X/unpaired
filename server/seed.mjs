import { randomBytes, randomInt } from 'node:crypto'
import { invitationHash } from '../shared/invitations.mjs'
import { blind, finish } from '../shared/tickets.mjs'

const secret = () => randomBytes(32).toString('base64url')
const day = 86400000
const choices = ['The sender and recipient', 'Anyone with the transaction ID', 'I’m not sure']
const releases = [
  {
    title: 'Payment preview · Original',
    preview: 'Send 0.05 TAZ\nMemo: Lunch on Friday\nFee: 0.0001 TAZ\nConfirm',
    rows: [
      ['2', 2, 'I looked for a lock next to the note.', 'A small line below the memo would help.'],
      ['3', 1, 'It looks like the description on a public payment.'],
      ['5', 0, 'I’ve used shielded payments before.'],
      ['2', 2, 'I would leave the memo blank just in case.'],
      ['4', 0, 'The word memo was familiar, but I had to think.'],
    ],
    states: ['confirmed', 'confirmed', 'confirmed', 'confirmed'],
  },
  {
    title: 'Payment preview · Revised',
    preview: 'Send 0.05 TAZ\nMemo: Lunch on Friday\nOnly you and the recipient can read this note.\nFee: 0.0001 TAZ\nConfirm',
    rows: [
      ['5', 0, 'The sentence under the memo answered my question.'],
      ['4', 0, 'I noticed the explanation when I checked the fee.'],
      ['2', 2, 'I skimmed straight to Confirm.', 'I’d notice it if it was part of the field name.'],
      ['4', 0, 'I could explain it to the person I’m paying.'],
      ['5', 0, 'I liked that the note and its explanation were together.'],
      ['3', 0, 'Does this also hide the amount?'],
    ],
    states: ['acknowledged', 'confirmed', 'acknowledged', 'submitted', 'queued'],
  },
]

function setup(release) {
  const now = Date.now()
  return {
    title: release.title,
    intro: 'We’re testing the wording on a wallet’s payment screen. This is a text preview. You won’t send funds or need a wallet.',
    task: 'Imagine paying a friend for lunch. Read the payment preview below and decide who could read the memo.\n\n' + release.preview,
    questions: [
      {id: 'audience', type: 'choice', prompt: 'Who do you think can read the memo?', options: choices, required: true},
      {id: 'clarity', type: 'rating', prompt: 'How clear was the payment preview?', required: true},
      {id: 'notes', type: 'text', prompt: 'What helped you decide, or left you unsure?', required: false},
    ],
    capacity: 24, reward: 1000000, memoTest: release === releases[1],
    closes: now + 30 * day, claimOpens: 0, claimExpires: now + 45 * day,
  }
}

async function issue(research, token, [clarity, choice, notes, response]) {
  const {id, publicKey} = await research.enter({token})
  const key = await crypto.subtle.importKey('jwk', publicKey, {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
  const {request, state} = await blind(key, id)
  const returnKey = secret()
  const answers = {clarity, audience: choices[choice], notes}
  const {reply} = await research.submit({token, answers, request, returnKey})
  if (response) {
    const {threads} = await research.results({id})
    const threadId = threads.find(thread => thread.answers.notes === notes).id
    await research.followup({id, threadId, text: 'Where would you expect an explanation of who can read the note?'})
    await research.respond({returnKey, text: response})
  }
  return {policy: id, ticket: await finish(key, state, reply)}
}

async function simulate(treasury, pass, target) {
  const receiptKey = secret()
  const {address} = await treasury.demoWallet({})
  const {id} = await treasury.redeem({pass, address, receiptKey})
  if (target === 'queued') return
  await treasury.approve({id})
  if (target === 'submitted') return
  await treasury.reconcile({id})
  if (target === 'acknowledged') {
    const {memo} = await treasury.demoWallet({receiptKey})
    const phrase = memo.split('Optional phrase: ')[1]
    await treasury.acknowledge({receiptKey, phrase})
  }
}

export async function seedSandbox(research, treasury) {
  if ((await treasury.treasury({})).mode !== 'sandbox') throw Error('Examples require sandbox mode.')
  const existing = await research.studies({})
  for (const release of releases) {
    if (existing.some(s => s.example && s.title === release.title)) continue
    const {id} = await research.publish({setup: setup(release)}, true)
    const tokens = release.rows.map(() => secret())
    await research.invite({id, hashes: await Promise.all(tokens.map(invitationHash))})
    const passes = []
    for (const [i, row] of release.rows.entries()) passes.push(await issue(research, tokens[i], row))
    if (release === releases[0]) await research.close({id})
    for (const target of release.states) {
      const [pass] = passes.splice(randomInt(passes.length), 1)
      await simulate(treasury, pass, target)
    }
  }

  // Serialize rollover so two visitors at the last slot cannot create competing examples.
  async function mint() {
    const release = releases[1]
    while (true) {
      const studies = await research.studies({})
      const study = studies.find(s => s.example && s.title === release.title &&
        s.memoTest && !s.claimOpens && s.status === 'open' && s.invited < s.capacity)
        ?? await research.publish({setup: setup(release)}, true)
      try {
        const token = secret()
        await research.invite({id: study.id, hashes: [await invitationHash(token)]})
        return {token}
      } catch (error) {
        if (!['CLOSED', 'CAPACITY'].includes(error.code)) throw error
      }
    }
  }
  let pending = Promise.resolve()
  return () => {
    const result = pending.then(mint)
    pending = result.then(() => {}, () => {})
    return result
  }
}
