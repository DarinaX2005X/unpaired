import {createResearch} from '../server/research.mjs'
import {createTreasury} from '../server/treasury.mjs'
import {createWallet} from '../server/wallet.mjs'
import {blind, finish} from '../shared/tickets.mjs'
import {invitationHash} from '../shared/invitations.mjs'
import {roleStudy} from './role-example.mjs'

const secret = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
  .replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '')

function expect(value, message) {
  if (!value) throw Error(message)
}

// A single fictional participant controls the independent conversation and reward
// credentials. None of these credentials or a joint data record leave the runner.
export function createRoleRun(databases) {
  const wallet = createWallet(databases[2], 'sandbox', {})
  const treasury = createTreasury(databases[1], wallet)
  const research = createResearch(databases[0],
    {publish:treasury._publish, close:treasury._close, stats:treasury._stats}, 'sandbox')

  let stage = 'answer'
  let studyId, returnKey, pass, address, receiptKey, paymentId, replayCheck

  function requireStage(expected) {
    expect(stage === expected, 'This action belongs to a different step.')
  }
  async function financeView() {
    const {funds, payments, balance} = await treasury.treasury({})
    const fund = funds[0]
    const payment = payments[0]
    return {
      remaining: fund ? (fund.capacity - fund.claimed) * fund.reward : roleStudy.capacity * roleStudy.reward,
      reserved: fund ? fund.claimed * fund.reward : 0,
      count: payments.length,
      confirmed: fund?.confirmed ?? 0,
      walletBalance: balance,
      payment: payment ? {address:payment.address, amount:payment.amount, state:payment.state} : null
    }
  }

  const actions = {
    async submit({answer}) {
      requireStage('answer')
      expect(roleStudy.answers.includes(answer), 'Select an example answer.')
      const now = Date.now()
      const study = await research.publish({setup:{
        title:roleStudy.title, intro:'A fictional research exercise.', task:roleStudy.task,
        capacity:roleStudy.capacity, reward:roleStudy.reward, memoTest:false,
        closes:now + 3600000, claimOpens:0, claimExpires:now + 7200000,
        questions:[{id:'note',type:'text',prompt:roleStudy.prompt,required:true}]
      }}, true)
      studyId = study.id
      const token = secret()
      returnKey = secret()
      await research.invite({id:studyId,hashes:[await invitationHash(token)]})
      const session = await research.enter({token})
      const key = await crypto.subtle.importKey('jwk', session.publicKey,
        {name:'RSA-PSS',hash:'SHA-384'}, true, ['verify'])
      const {request,state} = await blind(key, studyId)
      const {reply} = await research.submit({token,answers:{note:answer},request,returnKey})
      pass = {policy:studyId,ticket:await finish(key,state,reply)}
      stage = 'followup'
    },
    async followup({text}) {
      requireStage('followup')
      expect(roleStudy.followups.includes(text), 'Select an example follow-up.')
      const {threads} = await research.results({id:studyId})
      expect(threads.length === 1, 'Expected one study conversation.')
      await research.followup({id:studyId,threadId:threads[0].id,text})
      stage = 'decline'
    },
    async decline() {
      requireStage('decline')
      const thread = await research.conversation({returnKey})
      await research.respond({returnKey,declined:true,after:thread.messages.length})
      stage = 'claim'
    },
    async claim() {
      requireStage('claim')
      await treasury.inspect({pass})
      address = wallet.demoWallet({}).address
      receiptKey = secret()
      const payment = await treasury.redeem({pass,address,receiptKey})
      paymentId = payment.id
      expect(payment.state === 'queued', 'The simulated claim did not enter the queue.')
      stage = 'approve'
    },
    async approve() {
      requireStage('approve')
      const submitted = await treasury.approve({id:paymentId})
      expect(submitted.state === 'submitted', 'The simulated payout was not submitted.')
      const confirmed = await treasury.reconcile({id:paymentId})
      expect(confirmed.state === 'confirmed', 'The simulated payout was not confirmed.')
      wallet.inbox(await treasury.receipt({receiptKey}))
      stage = 'replay'
    },
    async replay() {
      requireStage('replay')
      const before = await financeView()
      const secondKey = secret()
      expect(receiptKey !== secondKey, 'Expected a fresh receipt key.')
      let code
      try {
        await treasury.redeem({pass,address,receiptKey:secondKey})
      } catch (error) {
        if (error.code !== 'USED') throw error
        code = error.code
      }
      const after = await financeView()
      expect(code === 'USED', 'A duplicate ticket unexpectedly redeemed.')
      expect(before.remaining === after.remaining && before.reserved === after.reserved &&
        before.count === after.count && before.confirmed === after.confirmed &&
        before.walletBalance === after.walletBalance, 'The duplicate changed the simulation ledger.')
      replayCheck = {code, before, after}
      stage = 'complete'
    }
  }
  const views = {
    async participant() {
      const thread = returnKey ? await research.conversation({returnKey}) : null
      const receipt = receiptKey ? await treasury.receipt({receiptKey}) : null
      return {
        answer:thread?.answers.note ?? null, messages:thread?.messages ?? [],
        ticketReady:!!pass,
        receipt:receipt ? {amount:receipt.amount,state:receipt.state} : null,
        replayCode:replayCheck?.code ?? null
      }
    },
    async research() {
      if (!studyId) return {threads:[]}
      const {threads} = await research.results({id:studyId})
      // Project only Research's own conversation fields. The panel exposes no
      // participant credential, payout address, ticket serial or payment ID.
      return {threads:threads.map(({answers,messages})=>({answer:answers.note,messages}))}
    },
    async treasury() {
      const view = await financeView()
      // These measurements derive only from Treasury, including wallet balance.
      // The duplicate outcome is a client-side experiment, not a Treasury field.
      return {...view, replay:replayCheck ? {
        before:{remaining:replayCheck.before.remaining, count:replayCheck.before.count,
          walletBalance:replayCheck.before.walletBalance},
        after:{remaining:replayCheck.after.remaining, count:replayCheck.after.count,
          walletBalance:replayCheck.after.walletBalance}
      } : null}
    }
  }

  return {
    async act(action, body={}) {
      expect(Object.hasOwn(actions,action), 'Unknown walkthrough action.')
      await actions[action](body)
      return stage
    },
    async view(role) {
      expect(Object.hasOwn(views,role), 'Unknown walkthrough role.')
      return {stage,data:await views[role]()}
    }
  }
}
