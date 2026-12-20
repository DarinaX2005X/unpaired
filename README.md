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

From the repository root with Node 22.15+, run `npm ci` and `npm run demo`. Open [Studio](http://127.0.0.1:4321/#studio) and choose **Compare rounds**, or [join as a participant](http://127.0.0.1:4321/#try) without an account. The local demo uses the real study and claims APIs with a simulated wallet. No money moves.

## 1. Team

[Darina](https://github.com/DarinaX2005X) led the product, design direction and implementation. **Identity, Access & Communication** is the sole category. No challenge or companion repository is required.

**Before the event** · Development started December 17, 2026. The December 18 baseline at `f98c444cb2eacb0bd40e69c73c30ab0c6eda26a8` already included the editor, QR invitations, responses, private threads, findings, rounds, basic comparisons, blind tickets, Treasury and recovery, the native client, verification tools and both testnet trials.

**During the event** · December 20 work adds the optional device inbox, original answers in conversations, decisions and declines, evidence-to-thread navigation, progressive editing, project grouping, cohort and finding review, queue prioritization, a counts-only download, Noir Wallet integration, one-use local TAZ pairing and expanded verification. Review with `git diff f98c444..HEAD`.

**AI and reuse** · Claude and Codex assisted substantially with research, design, code, tests and documentation. The project uses React, Vite, SQLite, Lucide, Fontsource, Cloudflare’s blindrsa-ts and the Zcash Rust crates. See the [dependency and licence inventory](docs/licenses.md) and [MIT licence](LICENSE).

## 2. Project description

A tester expects a privacy switch to hide their balance from someone on the bus. The researcher can ask what the tester expected, share a revised label or explain why the team kept the original. The tester can clarify or decline. Either way, their original answer stands and the same reward is available.

The organizer invites a fresh group to test the change. In the **synthetic** example, 8 of 12 missed the intended meaning in the first group. In the next group, 2 of 12 missed it. One expected the balance to disappear and one was unsure. These are different groups. The change needs a human judgment. The seeded comparison issues no reward tickets.

<p align="center">
  <img src="docs/screens/rounds.png" alt="Two groups tried the privacy switch. Eight of twelve and two of twelve missed its meaning. One person in the second group still expected a hidden balance." width="100%">
</p>

Choose **Round 1** and **Read thread** to see the comment about the bus. Compare the original answer with the clarification. The team decides whether the problem still needs work.

## 3. Zcash integration and architecture

| Boundary | What happens |
| --- | --- |
| Research | React and TypeScript call a Node API backed by SQLite. An invitation admits one submission. A private conversation pass opens that response and its messages. The operator report includes raw answers, quoted findings and aggregate counts. |
| Participant | The browser blinds a random ticket with [RFC 9474](https://www.rfc-editor.org/rfc/rfc9474.html), obtains a study signature and finalizes it locally. The pass cannot redeem a reward. The ticket cannot read the conversation. |
| Treasury | A separate origin, API and database validate the ticket and reserve a single claim. The operator sees destinations and amounts. An uncertain send goes to reconciliation. Only aggregate payment counts return to Research. |
| Zcash | The native testnet client builds a shielded Orchard payment. An optional encrypted memo carries a phrase the receiver can acknowledge. A missing acknowledgement is inconclusive. |

**Wallet connections** · In the default sandbox, [check a wallet](http://127.0.0.1:4322/#wallet) without claiming anything. [Noir Wallet V2](https://docs.zknoir.com/noir-sdk-integration/) requires a Zcash account in Testnet Mode. The [local TAZ receiver](tools/taz/README.md#bring-a-receiver-address-to-local-treasury) uses a one-time code. These checks never turn a sandbox ticket into a testnet payment. Only a testnet study can pay test coins. See [receiver options and limits](docs/testnet.md#choosing-a-receiving-wallet).

**Historical evidence** · On December 17, a [standalone trial](docs/testnet-evidence.json) reached block 4,756,491 and an [application trial](docs/application-evidence.json) at `1b315ba` reached block 4,756,520. A [public-node check](tools/verify/chain.md) at 20:45 UTC verified transaction IDs and block inclusion against one server. Only the controlled receiver observed the 0.01 TAZ amounts and matching memos. The app also recorded an acknowledgement. This revision has no new live payment evidence.

## 4. Installation

Use Node 22.15+ with npm and the locked dependencies. Tested with Node 22.23.5. From the web repository root run

```sh
npm ci
npm run demo
```

This builds and starts the sandbox. Allow time for first-run signing keys. Use the printed loopback addresses. To isolate a review, set `UNPAIRED_DATA_DIR` to a fresh directory first. Otherwise the sandbox persists in `data/sandbox`. Stop with Ctrl+C and restart the built app with `npm start`. See [phone setup](docs/phone.md) for USB forwarding of both ports and [testnet operation](docs/testnet.md) for the separate authenticated setup.

## 5. Running the project

1. Open [Research Studio](http://127.0.0.1:4321/#studio). Try the example comparison or start a new study. Enter a task and a question, set capacity and a positive reward, preview, publish and create a single-use invitation.
2. Open the invitation in another browser profile. Submit feedback. On a personal device choose **Save to private inbox**. On a shared device take separate backups before exiting.
3. In **Results**, open the written answer and ask a question. In the [private inbox](http://127.0.0.1:4321/#inbox) choose **Read the team’s reply**. Reply or decline. The team can send a decision and another question.
4. Choose **Collect my reward** independently. Confirm the simulated destination. Save the receipt. In [Treasury](http://127.0.0.1:4322/#treasury) filter by study, review, approve the simulation and check confirmation. A second redemption cannot create another payment.
5. Record a finding and a change, then run the study again with new invitations. Compare counts and denominators. **Export report** is private. **Summary** downloads only aggregate counts by question and option position, round and environment flags. Review small counts before sharing. No publication or public quotation is enabled.

<p align="center">
  <img width="35%" src="docs/screens/task.png" alt="Participant reviewing a simulated payment before answering three questions">
  &nbsp;&nbsp;
  <img width="35%" src="docs/screens/receipts.png" alt="Treasury offers separate actions for an unused reward ticket and a saved payment receipt">
</p>

## 6. Testing

```sh
npm test
npm run build
node tools/verify/check.mjs
node tools/verify/check.mjs --all
```

The [verification guide](tools/verify/README.md) covers temporary stores, cross-role checks, two rounds, corrupted export controls and offline evidence checks. The full run adds concurrent claims, crash recovery and offline native tests requiring Linux or WSL with Rust and cached locked crates. The [Chromium suites](qa/README.md) cover publication, isolated browser roles, interrupted collection, recovery files, shared-device exit and comparison. Local tests use synthetic data. They do not query the chain.

## 7. Project limitations

- The loopback sandbox gives local users operator access. Use fictional data only. Never expose it publicly or attach a live wallet. Testnet uses separate operator credentials. Both services still share a process and host. An administrator can read both stores.
- Timing, network metadata, named invitations, small groups and self-identifying text can reconnect records. Recruitment and keeping cohorts distinct are the organizer’s responsibility. One invitation does not prove one unique person.
- Anyone with a conversation pass, including one issued by an earlier version, can read the original answers and reply. The opt-in inbox stores both credentials in the local Research browser. Treasury keeps its own recovery state. Another user of that browser can open saved items. Clearing data without backups can permanently lose access. Exit each origin separately and clear other tabs, history and downloaded copies.
- Only positive rewards are supported. Testnet payouts depend on funding, approval and the claim window. The wallet uses a single chain of notes and one confirmation without reorg handling. See [operational limits](docs/architecture.md). No independent audit or real-participant usability study has taken place.

## 8. Demo

[Local product](http://127.0.0.1:4321/) · [Try as a participant](http://127.0.0.1:4321/#try) · [Recorded testnet evidence](tools/verify/chain.md)

The application runs locally. The demonstration video has not been published.
