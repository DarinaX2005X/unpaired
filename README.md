<p align="center"><a href="https://www.youtube.com/watch?v=d5-4bxrZOi8"><strong>Watch the full demo on YouTube · 1080p</strong></a></p>

<p align="center">
  <a href="https://unpaired-zec.vercel.app/"><img src="docs/screens/banner.png" width="100%" alt="Unpaired — private conversation and independent reward"></a>
</p>

<h1 align="center">Run paid studies without putting wallet addresses in the research record</h1>

<p align="center">
  Ask someone what they meant, show them what changed and test the revision with a fresh group.<br>
  Participants can collect their reward even if they never reply.
</p>

<p align="center">
  <a href="https://unpaired-zec.vercel.app/#roles"><strong>Who sees what?</strong></a> ·
  <a href="https://unpaired-zec.vercel.app/#studio">Open Research Studio</a> ·
  <a href="https://unpaired-zec.vercel.app/#try">Try a study</a> ·
  <a href="https://unpaired-zec.vercel.app/treasury/#treasury">Open Treasury</a>
</p>

**Can a tester decline a follow-up and still get paid?** Research signs a blinded ticket without seeing its serial number. Treasury pays that ticket once without receiving the answers. A shielded Zcash payment keeps the recipient and amount off the public ledger.

In [Who sees what?](https://unpaired-zec.vercel.app/#roles), submit a fictional answer, ask a question, decline it and collect the reward. Try the same ticket with a new receipt key. Treasury returns `USED` and the budget stays unchanged. This runs the real ticket checks with a simulated wallet in a fresh browser session. No funds move.

[![Research Studio with two rounds of the same study](docs/screens/studio.png)](https://unpaired-zec.vercel.app/#studio)

**Try the decision in under a minute.** Open [Studio](https://unpaired-zec.vercel.app/#studio) → **Payment preview → Compare rounds**. Select **Read thread** to hear why a tester expected a lock next to a private note. Return to the comparison and choose **Record decision**. Would you ship the explanation or test another change?

The hosted demo uses the real interface with fictional studies and simulated rewards. Data stays in this browser profile. Open invitations in another tab of the same browser. For independent devices and separate service origins, [run locally](#4-installation).

## 1. Team

[Darina](https://github.com/DarinaX2005X) led product strategy, design and implementation. **Identity, Access & Communication** · Category entry only.

<details>
<summary>What was built during Build Weekend, prior work and credits</summary>

**Before the event.** Development started on December 17. The [December 18 baseline](https://github.com/DarinaX2005X/unpaired/tree/f98c444cb2eacb0bd40e69c73c30ab0c6eda26a8) already had authoring, QR invitations, responses, private threads, findings, basic round comparisons, blind tickets, Treasury, recovery, a native client and two testnet trials.

**During the event.** We connected private return visits and original answers, decisions and declines, progressive editing, grouped studies, cohort review, counts-only summaries, disclosure checks, separate memo comparisons, queue prioritization, Noir Wallet support and one-use local TAZ pairing. The public browser demo lets reviewers try a study without installing software. [Review the changes](https://github.com/DarinaX2005X/unpaired/compare/f98c444...main).

Claude and Codex assisted with research, design, code, testing, media and documentation. The project uses React, TypeScript, SQLite, Cloudflare blindrsa-ts and Zcash Rust crates. [Dependency inventory](docs/licenses.md) · [License](LICENSE).

</details>

## 2. Project description

A wallet team wants to know who people think can read a payment memo. One tester says, “I looked for a lock next to the note.” The researcher asks where an explanation belongs. The tester suggests a line under the memo. The team adds it and invites a new group.

| What changed in the synthetic example | Original | Revised |
|---|---:|---:|
| Expected a public audience or were unsure | 3 of 5 answers | 1 of 6 answers |
| Found and returned a phrase from the wallet | 3 of 4 confirmed payments | 2 of 3 confirmed payments |

The revised wording was clearer to this small second group. The optional phrase returns do not establish that people could find a wallet memo more easily. The two counts cannot be paired by person. The team can keep the new explanation and test the remaining concern about lock screen notifications.

| [Compare independent groups](https://unpaired-zec.vercel.app/#studio) | [Read a private follow-up](docs/screens/thread.png) |
|---|---|
| [![The privacy switch study, a second example with two groups of twelve](docs/screens/rounds.png)](docs/screens/rounds.png) | [![The researcher revisits a specific response](docs/screens/thread.png)](docs/screens/thread.png) |

The gallery also shows a second study about an auto-shield setting. Both examples are fictional. Teams can create their own questions and bring their own participants.

## 3. Zcash integration

A participant gets two independent credentials after completing a study. One returns to the private thread. The other can redeem one reward. Replying or declining has no effect on eligibility.

| Role | What happens |
|---|---|
| Research Studio | A one-use invitation admits one response. The researcher sees answers, follow-ups and group totals. |
| Participant | The browser blinds a random ticket. Research signs it using [RFC 9474](https://www.rfc-editor.org/rfc/rfc9474.html). The browser completes the signature locally. A conversation pass cannot claim money. |
| Private Treasury | The service verifies the ticket and checks for prior use. An operator sees the payment destination and amount without the participant’s answers. An uncertain transfer goes to reconciliation. |
| Wallet | The native client selects the Orchard receiver for a shielded testnet payment. The recipient can voluntarily acknowledge a phrase from an encrypted memo. Research receives aggregate counts. |

[![Private Treasury with a simulated budget and claim](docs/screens/treasury.png)](https://unpaired-zec.vercel.app/treasury/#treasury)

**Recorded Zcash testnet evidence.** On December 17 a [standalone wallet trial](docs/testnet-evidence.json) reached block 4,756,491. An [application trial](docs/application-evidence.json) at `1b315ba` reached block 4,756,520. The controlled receiver observed 0.01 TAZ and a matching memo in each trial. The app recorded an acknowledgement. The [independent node check](tools/verify/chain.md) verifies transaction IDs and inclusion, not the shielded recipient or amount. These trials predate the current interface.

[Architecture](docs/architecture.md) · [Testnet operation](docs/testnet.md) · [Noir Wallet and local TAZ](tools/taz/README.md#bring-a-receiver-address-to-local-treasury)

## 4. Installation

Use Node.js 22.15 or newer and npm. These commands build and start the two-service sandbox.

```sh
npm ci
npm run demo
```

Open [Studio](http://127.0.0.1:4321/#studio) and [Treasury](http://127.0.0.1:4322/#treasury). The first startup generates keys. The default store persists in `data/sandbox`. Set `UNPAIRED_DATA_DIR` to a fresh directory before starting if an older workspace lacks the linked examples. Restart an existing build with `npm start`. [Phone setup](docs/phone.md) · [Browser-only build](hosting/README.md).

## 5. Running the project

**Try the participant journey.** [Open a sample](https://unpaired-zec.vercel.app/#try), submit fictional answers, optionally save access to the private inbox and choose **Collect my reward**. Review a simulated wallet claim. From the receipt choose **Review this payment in Treasury**, approve the simulation, check confirmation and refresh the receipt. A second redemption cannot create another payout in the same workspace.

| Start the task | Return privately | Review evidence | Recover a receipt |
|---|---|---|---|
| [![Task](docs/screens/task.png)](docs/screens/task.png) | [![Return to a reply](docs/screens/decision.png)](docs/screens/decision.png) | [![Decision](docs/screens/review.png)](docs/screens/review.png) | [![Receipt](docs/screens/receipts.png)](docs/screens/receipts.png) |

**Run your own study.** In Studio choose **New study**, enter a task and a question, set the group size and reward, then publish. Open a one-use invitation, respond and ask a follow-up from **Results**. Record a finding and the change. Run a new round with fresh invitations. Keep **Export report** private. **Summary** excludes raw responses, but small counts can still identify people.

Under **Claim settings**, turn on **Delay payment totals** to open claims together after enrollment. Studio and research exports withhold payment counts until tickets expire. Treasury can still process claims.

## 6. Testing

```sh
npm test
npm run build
node tools/verify/check.mjs
```

The [verification guide](tools/verify/README.md) covers blind issuance, independent redemption, two-round comparisons, deliberately corrupted exports and evidence checks. Add `--all` for crash recovery and native wallet tests on Linux or WSL with Rust and the locked dependencies. [Browser checks](qa/README.md) include the original answer, private decision, recovery and stale-evidence cases. The [optional receiver check](qa/README.md#optional-native-receiver-check) stops before transfer approval.

## 7. Project limitations

- The hosted demo runs both roles in the same browser. It is a walkthrough for fictional data. Clearing browser storage removes its workspace. Use the two-origin build to evaluate the actual service boundary.
- The local sandbox grants operator access and simulates payments. Never expose it publicly or connect it to real funds. Testnet operators require separate credentials. Both services still trust one host administrator.
- Timing, network metadata, small cohorts, address reuse and identifying text can connect records. One invitation does not establish a unique person. [Private-text checks](docs/architecture.md#accidental-disclosure) cannot recognize every disclosure.
- Saved credentials and browser history can expose private links on shared devices. Without a backup, lost access may be permanent.
- Rewards must be positive. The testnet client uses a single chain of notes and one confirmation without reorg handling. No independent audit or real-participant usability study is claimed.

## 8. Demo

[Watch the full demo on YouTube in 1080p](https://www.youtube.com/watch?v=d5-4bxrZOi8) · [Who sees what?](https://unpaired-zec.vercel.app/#roles) · [Open Unpaired](https://unpaired-zec.vercel.app/) · [Try a study](https://unpaired-zec.vercel.app/#try) · [Inspect testnet evidence](tools/verify/chain.md)
