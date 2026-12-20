<p align="center">
  <img src="docs/screens/banner.png" width="100%" alt="Unpaired — a conversation pass and a separate reward ticket">
</p>

<h1 align="center">Find out where your users get stuck</h1>

<p align="center">
  Unpaired helps product teams run paid usability studies with their own audience.<br>
  Ask a tester what they meant, show them what changed and try it with a fresh group.
</p>

<p align="center">
  <a href="#4-installation"><strong>Run locally</strong></a> &nbsp; · &nbsp;
  <a href="#5-running-the-project">Try a study</a> &nbsp; · &nbsp;
  <a href="#6-testing">Verify the build</a> &nbsp; · &nbsp;
  <a href="docs/architecture.md">Architecture</a> &nbsp; · &nbsp;
  <a href="tools/verify/chain.md">Testnet evidence</a>
</p>

<p align="center">
  <img src="docs/screens/studio.png" width="100%" alt="Research Studio with the full study list and two rounds of a privacy setting test">
</p>

After [local setup](#4-installation), open [Studio](http://127.0.0.1:4321/#studio). Choose **Compare rounds** under **Payment preview** to [follow one change](#review-a-wallet-change), or **New study** to invite your own participants. The sandbox runs the study and claims APIs with sample data and a simulated wallet.

## 1. Team

[Darina](https://github.com/DarinaX2005X) is the sole team member. She leads product strategy, design and implementation.

| Category | Challenge |
| --- | --- |
| Identity, Access & Communication | None selected |

**Before the event** · Development started December 17, 2026. The December 18 baseline at `f98c444cb2eacb0bd40e69c73c30ab0c6eda26a8` already included the editor, QR invitations, responses, private threads, findings, rounds, basic comparisons, blind tickets, Treasury and recovery, the native client, verification tools and both testnet trials.

**During the event** · December 20 work adds the optional device inbox, original answers in conversations, decisions and declines, evidence-to-thread navigation, progressive editing, project grouping, cohort and finding review, queue prioritization, a counts-only download, private-text checks, two-round decision records, wallet memo comparisons, Noir Wallet integration and one-use local TAZ pairing. [See the changes since December 18](https://github.com/DarinaX2005X/unpaired/compare/f98c444...main).

**AI and reuse** · Claude and Codex assisted substantially with research, design, code, tests and documentation. The project uses React, Vite, SQLite, Lucide, Fontsource, Cloudflare’s blindrsa-ts and the Zcash Rust crates. See the [dependency and licence inventory](docs/licenses.md) and [MIT licence](LICENSE).

## 2. Project description

A wallet team wants to know whether people understand a privacy switch. One tester expects it to hide their balance from the passenger beside them on the bus. The team can ask why, share a clearer label and let the tester correct its interpretation. Their original answer stays intact. A critical answer or a decision to stop replying has no effect on the reward.

The team invites new people to try the revised switch. In the sample study, **8 of 12** missed the intended meaning in the first group and **2 of 12** in the second. One still expected a hidden balance. The other was unsure. These are separate groups with synthetic responses. The team decides whether to revise the control again.

Choose **Compare rounds** under **Auto-shield setting**, then **Round 1** and **Read thread** to inspect the example.

## 3. Zcash integration and architecture

A conversation pass opens the participant’s own answers and replies. A separate reward ticket lets Treasury pay once without receiving the answers. The researcher sees aggregate payment counts and never needs a wallet address.

<p align="center">
  <img src="docs/screens/treasury.png" width="100%" alt="Private Treasury shows the study budget and one claim awaiting review">
</p>

In this sandbox study, the team budgeted 0.1 simulated TAZ for ten people. One person has claimed 0.01. Treasury can review the destination and amount without seeing the participant’s comments.

| Boundary | What happens |
| --- | --- |
| Research | React and TypeScript call a Node API backed by SQLite. An invitation admits one submission. A private conversation pass opens that response and its messages. The operator report includes raw answers, quoted findings and aggregate counts. |
| Participant | The browser blinds a random ticket with [RFC 9474](https://www.rfc-editor.org/rfc/rfc9474.html), obtains a study signature and finalizes it locally. The pass cannot redeem a reward. The ticket cannot read the conversation. |
| Treasury | A separate origin, API and database validate the ticket and reserve a single claim. The operator sees destinations and amounts. An uncertain send goes to reconciliation. Only aggregate payment counts return to Research. |
| Zcash | The native client selects the Orchard receiver for a shielded testnet payment. An optional encrypted memo carries a phrase the receiver can acknowledge. A missing acknowledgement is inconclusive. |

**Wallet connections** · In the default sandbox, [check a wallet](http://127.0.0.1:4322/#wallet) without claiming anything. [Noir Wallet V2](https://docs.zknoir.com/noir-sdk-integration/) requires a Zcash account in Testnet Mode. The [local TAZ receiver](tools/taz/README.md#bring-a-receiver-address-to-local-treasury) uses a one-time code. These checks never turn a sandbox ticket into a testnet payment. Only a testnet study can pay test coins. See [receiver options and limits](docs/testnet.md#choosing-a-receiving-wallet).

**Historical evidence** · On December 17, a [standalone trial](docs/testnet-evidence.json) reached block 4,756,491 and an [application trial](docs/application-evidence.json) at `1b315ba` reached block 4,756,520. A [public-node check](tools/verify/chain.md) at 20:45 UTC verified transaction IDs and block inclusion against one server. Only the controlled receiver observed the 0.01 TAZ amounts and matching memos. The app also recorded an acknowledgement. This revision has no new live payment evidence.

## 4. Installation

Use Node.js 22.15 or newer and npm. Run these commands from the repository root.

```sh
npm ci
npm run demo
```

This builds and starts the sandbox. Allow time for first-run signing keys. Use the printed loopback addresses. To isolate a review, set `UNPAIRED_DATA_DIR` to a fresh directory first. Otherwise the sandbox persists in `data/sandbox`. Stop with Ctrl+C and restart the built app with `npm start`. See [phone setup](docs/phone.md) for USB forwarding of both ports and [testnet operation](docs/testnet.md) for the separate authenticated setup.

## 5. Running the project

### Review a wallet change

Start with a fresh sandbox. Older stores retain their original study records and independent payment examples. To try the linked example without touching earlier studies, set `UNPAIRED_DATA_DIR` to a new empty directory before starting the server.

In **Payment preview → Compare rounds**, open **See both tasks**. The team added a single line explaining who could read the memo. Select **Round 1** and **Read thread**. The tester who wanted a lock icon now understands the audience but worries about lock screen notifications.

| What the team can check | Original | Revised |
| --- | ---: | ---: |
| Chose a public audience or were unsure | 3 of 5 answers | 1 of 6 answers |
| Returned the phrase from the wallet | 3 of 4 confirmed payments | 2 of 3 confirmed payments |

These are initial synthetic counts. New submissions, claims and replies can change them. A larger share of the new group identified the intended audience. Neither the small samples nor the optional replies establish that people can find the note more easily. The two rows cannot be joined by person.

Select **Record decision**. For example, choose **Need more data** and write “Keep the explanation. Test whether lock screen notifications reveal the memo.” Save, then reopen **Evidence when saved**. The private report retains the rationale and counts. New evidence is flagged separately. Saving a decision never sends a message or changes a reward.

### Collect a reward

[Try the study](http://127.0.0.1:4321/#try). The sandbox requires no account or wallet setup.

1. Read the payment preview and submit your answers. On your own device you can save both passes to your private inbox. On a shared device take separate backups before exiting.
2. Select **Collect my reward**, choose a simulated wallet and review your claim. Keep the receipt.
3. Open **Review this payment in Treasury** from the receipt. Approve the simulation and check confirmation. Return to the receipt and refresh. Trying the same ticket again cannot create a second payment.

<p align="center">
  <img width="39%" src="docs/screens/collect.png" alt="Participant reviews a simulated 0.01 TAZ claim">
  &nbsp;&nbsp;
  <img width="39%" src="docs/screens/paid.png" alt="The participant’s receipt after Treasury confirms the simulated payment">
</p>

### Check the wallet experience

In a memo study, the reward also lets the team test whether people can find a private message in their wallet. After confirmation, open the simulated wallet inbox on the receipt and return the phrase. In Studio, open **Payment preview → Round 2 · Revised**, then **Results → Wallet memo check**. Research receives aggregate counts. It cannot look up which answer belongs to a particular return.

Only confirmed payments enter the denominator. A missing reply is inconclusive. When testing another version, enable the same optional task in the next round. Compare groups after giving both time to respond.

### Run your own study

1. In **New study**, enter a task and a question. Set the group size and reward. Preview, publish and open a single-use invitation in a separate browser profile.
2. Submit a response. From **Results**, ask a question about that answer. The participant can open **Read the team’s reply** to clarify or decline.
3. Record a finding and the change you made. Run another round with fresh invitations and compare the results.
4. Keep **Export report** private. It includes raw answers. **Summary** keeps aggregate counts by question and option position, the round and environment flags. Review small counts before sharing.

### Screenshots

| Compare two groups | Review a participant’s explanation |
| --- | --- |
| [![Round comparison](docs/screens/rounds.png)](docs/screens/rounds.png) | [![Research thread](docs/screens/thread.png)](docs/screens/thread.png) |

| Try the task | Read the team’s reply | Review the change | Recover a receipt |
| --- | --- | --- | --- |
| [![Payment preview](docs/screens/task.png)](docs/screens/task.png) | [![Private follow-up](docs/screens/decision.png)](docs/screens/decision.png) | [![Private decision](docs/screens/review.png)](docs/screens/review.png) | [![Receipt recovery](docs/screens/receipts.png)](docs/screens/receipts.png) |

## 6. Testing

```sh
npm test
npm run build
node tools/verify/check.mjs
node tools/verify/check.mjs --all
```

The [verification guide](tools/verify/README.md) covers temporary stores, cross-role checks, two rounds, corrupted export controls and offline evidence checks. The full run adds concurrent claims, crash recovery and offline native tests requiring Linux or WSL with Rust and cached locked crates. Run `python qa/decision.py` with the [Chromium prerequisites](qa/README.md) to reproduce the two groups and the stale-decision safeguard. The other browser tests cover publication, isolated browser roles, interrupted collection, recovery files, shared-device exit and comparison. The [optional native receiver test](qa/README.md#optional-native-receiver-check) queues a claim with disposable testnet profiles and stops before approval. Add `--noir-vector` to exercise the [Noir Wallet 2.3.0 address format](tools/taz/README.md#noir-wallet-compatibility) through the SDK and native client with a stand-in provider. The default signer policy must refuse an external receiver. Enabling it in the disposable profile must allow one claim. This checks compatibility without authorizing a live extension account or sending funds.

## 7. Project limitations

- The loopback sandbox gives local users operator access. Use fictional data only. Never expose it publicly or attach a live wallet. Testnet uses separate operator credentials. Both services still share a process and host. An administrator can read both stores.
- The [private-text check](docs/architecture.md#accidental-disclosure) flags recognizable wallet addresses, memo phrases and private links in new written answers and messages. It cannot identify everything a person might disclose.
- Timing, network metadata, named invitations, small groups and self-identifying text can reconnect records. Recruitment and keeping cohorts distinct are the organizer’s responsibility. One invitation does not prove one unique person.
- Anyone with a conversation pass, including one issued by an earlier version, can read the original answers and reply. The opt-in inbox stores both credentials in the local Research browser. Treasury keeps its own recovery state. Another user of that browser can open saved items. Clearing data without backups can permanently lose access. Exit each origin separately and clear other tabs, history and downloaded copies.
- Only positive rewards are supported. Testnet payouts depend on funding, approval and the claim window. The wallet uses a single chain of notes and one confirmation without reorg handling. See [operational limits](docs/architecture.md). No independent audit or real-participant usability study has taken place.

## 8. Demo

[Local product](http://127.0.0.1:4321/) · [Try as a participant](http://127.0.0.1:4321/#try) · [Recorded testnet evidence](tools/verify/chain.md)

The application runs locally. The demonstration video has not been published.
