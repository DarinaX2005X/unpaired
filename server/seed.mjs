import { randomBytes, randomInt } from 'node:crypto'
import { invitationHash } from '../shared/invitations.mjs'
import { blind, finish } from '../shared/tickets.mjs'

const secret = () => randomBytes(32).toString('base64url')
const day = 86400000
const choices = ['The sender and recipient', 'Anyone with the transaction ID', 'I’m not sure']
const memoHint = 'Only you and the recipient can read this note.'
const memoChange = 'Added “' + memoHint + '” below the memo.'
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
    states: ['acknowledged', 'confirmed', 'acknowledged', 'acknowledged'],
  },
  {
    title: 'Payment preview · Revised',
    preview: 'Send 0.05 TAZ\nMemo: Lunch on Friday\n' + memoHint + '\nFee: 0.0001 TAZ\nConfirm',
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
    capacity: 24, reward: 1000000, memoTest: true,
    closes: now + 30 * day, claimOpens: 0, claimExpires: now + 45 * day,
  }
}

async function issue(research, token, [clarity, choice, notes, response], returnKey) {
  const {id, publicKey} = await research.enter({token})
  const key = await crypto.subtle.importKey('jwk', publicKey, {name: 'RSA-PSS', hash: 'SHA-384'}, true, ['verify'])
  const {request, state} = await blind(key, id)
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

async function shareMemoChange(research, id, returnKey) {
  const {answers} = await research.conversation({returnKey})
  const {threads} = await research.results({id})
  const threadId = threads.find(t => t.answers.notes === answers.notes).id
  const findingId = 'memo-audience'
  await research.saveFinding({id, finding: {
    id: findingId,
    statement: 'Two people were unsure who could read the memo. One thought anyone with the transaction ID could read it.',
    metric: {questionId: 'audience', values: choices.slice(1)},
    quotes: [{threadId, text: answers.notes}],
  }})
  await research.addressFinding({id, findingId, changeNote: memoChange})
  await research.followup({id, threadId, decision: 'changed',
    text: 'We put a line below the memo as you suggested. It reads “' + memoHint + '”',
    question: 'What, if anything, would still make you hesitate to add a note?'})
  await research.respond({returnKey,
    text: 'Now I know who can read it. I’d still check whether the note appears in a lock screen notification.'})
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

// A two-round example: a team learns that most people misread a privacy setting, renames it and checks again.
// Its answers are synthetic and written without reward tickets, so the example starts quickly and pays nothing.
export const roundsTitle = 'Auto-shield setting'
const meanings = ['Moves money I receive into my private balance', 'Hides my balance on this screen',
  'Blocks payments from people I don’t know', 'I’m not sure']
const wordings = [
  {
    screen: 'Settings › Privacy\n\nAuto-shield incoming funds   [On]',
    // [meaning, confidence, notes]
    rows: [
      [1, '4', 'Shield sounds like a screen protector. I assumed it hides the numbers.'],
      [0, '3', 'Shielded is the private pool, so I guessed it moves funds there.'],
      [1, '3', 'I thought it was for when someone looks over my shoulder.'],
      [2, '2', 'Shield made me think of a firewall that blocks strangers.'],
      [3, '1', ''],
      [1, '4', 'My bank app has a similar switch that hides the balance.'],
      [0, '4', 'I’ve used Zcash before, so I knew the word.'],
      [2, '2', 'It sounds like protection from spam payments.'],
      [3, '2', 'Incoming funds and shield don’t explain anything together.'],
      [1, '3', ''],
      [0, '5', 'I read the help page about shielded addresses last week.'],
      [0, '3', ''],
    ],
    conversations: [
      [0, 'What did you expect the switch to protect you from?', 'Someone next to me on the bus seeing how much I have. It didn’t say anything about other people on the network.'],
      [3, 'What would have told you it isn’t about blocking people?', 'If it said where the money goes. Shield is a verb with no object.'],
    ],
  },
  {
    screen: 'Settings › Privacy\n\nMove received funds to your private balance   [On]\nSenders can still see their own payment. This doesn’t hide your balance on screen.',
    rows: [
      [0, '5', 'It says where the money goes.'],
      [0, '4', 'The second line answered my question before I asked it.'],
      [0, '4', ''],
      [1, '3', 'I still thought private balance meant hidden on screen.'],
      [0, '5', 'Clear. Received funds go to the private part.'],
      [0, '4', 'I liked that it says what it does not do.'],
      [0, '4', ''],
      [3, '2', 'Private from whom? The sentence helps but I hesitated.'],
      [0, '5', ''],
      [0, '4', 'Move is the right word.'],
      [0, '3', 'I would still want a link to learn more.'],
      [0, '5', 'Plain and short.'],
    ],
    conversations: [
      [3, 'What made you hesitate after reading the second line?', 'Private balance sounded like something only I see on this screen. The rest was clear.'],
    ],
  },
]
const changeNote = 'Renamed the switch to “Move received funds to your private balance” and added one line that says what it does not do.'

function roundSetup(index) {
  const now = Date.now()
  return {
    title: roundsTitle,
    intro: 'We’re checking whether a wallet setting says what it does. This is a text preview. You won’t send funds or need a wallet.',
    task: 'Imagine you just installed a wallet and opened its privacy settings. Read the setting below and decide what it does.\n\n' + wordings[index].screen,
    questions: [
      {id: 'meaning', type: 'choice', prompt: 'What do you think this setting does?', options: meanings, required: true},
      {id: 'confidence', type: 'rating', prompt: 'How sure are you? Rate from 1 (guessing) to 5 (certain).', required: true},
      {id: 'notes', type: 'text', prompt: 'What made you choose that answer?', required: false},
    ],
    capacity: 12, reward: 1000000, memoTest: false,
    closes: now + 30 * day, claimOpens: 0, claimExpires: now + 45 * day,
  }
}

async function fill(research, id, wording) {
  const keys = wording.rows.map(() => secret())
  const threads = await research._exampleResponses(id, wording.rows.map(([meaning, confidence, notes], i) => ({
    returnKey: keys[i], answers: {meaning: meanings[meaning], confidence, ...(notes ? {notes} : {})},
  })))
  for (const [row, question, answer] of wording.conversations) {
    await research.followup({id, threadId: threads[row], text: question})
    await research.respond({returnKey: keys[row], text: answer})
  }
  await research.close({id})
  return threads
}

// The misreading is counted from answers: every choice except the correct first one.
const misread = {questionId: 'meaning', values: meanings.slice(1)}

async function seedRounds(research) {
  const existing = (await research.studies({})).filter(s => s.example && s.title === roundsTitle)
  let first = existing.find(s => s.round.ordinal === 1)
  if (!first) {
    first = await research.publish({setup: roundSetup(0)}, true)
    const threads = await fill(research, first.id, wordings[0])
    await research.saveFinding({id: first.id, finding: {
      id: 'misread-setting', metric: misread,
      statement: 'Eight of twelve missed what “Auto-shield incoming funds” does. Six expected a different action and two were unsure.',
      quotes: [
        {threadId: threads[0], text: wordings[0].rows[0][2]},
        {threadId: threads[3], text: wordings[0].rows[3][2]},
      ],
    }})
    await research.addressFinding({id: first.id, findingId: 'misread-setting', changeNote})
  }
  if (existing.some(s => s.round.previousId === first.id)) return
  const second = await research.publish({setup: {...roundSetup(1), round: {previousId: first.id, changeNote}}}, true)
  const threads = await fill(research, second.id, wordings[1])
  await research.saveFinding({id: second.id, finding: {
    id: 'private-balance', metric: {questionId: 'meaning', values: [meanings[1]]},
    statement: 'One person still read “private balance” as hidden on screen, and another hesitated over the same words.',
    quotes: [{threadId: threads[3], text: wordings[1].rows[3][2]}],
  }})
}

async function seedPaymentRounds(research, treasury) {
  let previousId
  for (const release of releases) {
    const study = setup(release)
    if (previousId) study.round = {previousId, changeNote: memoChange}
    const {id} = await research.publish({setup: study}, true)
    const tokens = release.rows.map(() => secret())
    await research.invite({id, hashes: await Promise.all(tokens.map(invitationHash))})
    const passes = []
    const firstKey = secret()
    for (const [i, row] of release.rows.entries()) passes.push(await issue(research, tokens[i], row, i === 0 ? firstKey : secret()))
    // Claims and optional phrase returns are sampled independently of what each person said.
    for (const target of release.states) {
      const [pass] = passes.splice(randomInt(passes.length), 1)
      await simulate(treasury, pass, target)
    }
    if (release === releases[0]) {
      await research.close({id})
      await shareMemoChange(research, id, firstKey)
      previousId = id
    }
  }
}

export async function seedSandbox(research, treasury) {
  if ((await treasury.treasury({})).mode !== 'sandbox') throw Error('Examples require sandbox mode.')
  // Never link older, independent examples or change the terms of already issued tickets.
  if (!(await research.studies({})).length) await seedPaymentRounds(research, treasury)

  // A full workspace keeps its own studies and simply goes without this example.
  await seedRounds(research).catch(error => { if (error.code !== 'STUDY_LIMIT') throw error })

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
