# Unpaired

**Run a paid wallet study, ask follow-up questions and send shielded Zcash rewards without putting a wallet address next to anyone’s answers.**

An invited tester who gets stuck earns the same reward as someone who finishes the task. They can collect it without ever replying to the researcher.

In a [supervised browser trial](docs/application-evidence.json), Unpaired paid **0.01 TAZ** on Zcash testnet. The receiving wallet decrypted the memo, and the app confirmed payment before accepting the phrase.

[Try the local app](#4-installation) · [Testing and walkthrough](#6-testing) · [Architecture](docs/architecture.md) · [Testnet guide](docs/testnet.md)

Want to check what each side can see? The [one-command experiment](tools/verify/README.md) pays two testers in reverse order and checks both exports for leaks.

## 1. Team

**Darina** ([@DarinaX2005X](https://github.com/DarinaX2005X)) leads product decisions and review. Track — Identity, Access & Communication.

**Before Build Weekend, December 17–18, 2026.** We chose the workflow and built the study editor, participant passes, private threads, payout queue, reports, testnet wallet integration and tests. AI agents contributed substantially to research, design, implementation across the stack, testing and documentation. The project uses existing cryptography and wallet libraries, local fonts and icons. See the [reuse and license inventory](docs/licenses.md).

This revision predates kickoff. No work is attributed to the event period yet.

## 2. Project Description

“I couldn’t find my shielded address.” A wallet designer wants to ask where the tester looked first. The person paying testers needs a destination. A spreadsheet with both answers and addresses would give each person more information than they need.

Unpaired gives the tester two separate ways back after they submit feedback.

| Workspace | What someone can do |
| --- | --- |
| Research Studio | Design a task, issue single-use invitations, ask a question in a tester’s thread and compare results across releases. |
| Participant | Use a conversation pass to return without an account. Take a separate reward ticket to Treasury now or later. |
| Private Treasury | Verify the ticket, review the destination, approve payment and reconcile its status without reading the feedback. |

The workflow has a practical precedent. At [Mexico Tech Week](https://forum.zcashcommunity.com/t/grant-application-mexico-tech-week-october-2026-zcash-mexico/57829/19), organizers reported encrypted welcome memos and a Zingo incentive for a wallet survey. Unpaired combines those activities into an optional usability exercise. The event did not use Unpaired.

## 3. Zcash Integration

On **Zcash testnet**, Treasury sends test coins (TAZ) to a shielded destination through a [Rust client](tools/taz/) using `librustzcash`, `orchard` and `lightwalletd`. If the study enables the memo exercise, the payment carries a phrase. Once paid, testers can look for it in their wallet and enter it on their receipt. Researchers see a count of matches. A match shows knowledge of the phrase, and silence could mean someone skipped the exercise.

Select **View testnet evidence** on the [local home page](http://127.0.0.1:4321/) to inspect two recorded transfers.

| Testnet block | What we checked |
| --- | --- |
| [4,756,520 · Unpaired study payout](docs/application-evidence.json) | An automated Chromium session submitted synthetic feedback and exercised the payout flow. Unpaired rejected an unsupported destination and a wrong phrase. One claim led to one confirmed payment and one acknowledgement. |
| [4,756,491 · Standalone wallet test](docs/testnet-evidence.json) | Two disposable profiles on one host checked the shielded amount, memo and change independently of the study app. |

A public observer can check the transaction IDs and blocks. Verifying the recorded wallet observations requires private access because the chain alone [doesn’t reveal the shielded recipient, amount or memo](https://z.cash/learn/is-zcash-traceable/).

Before payment, the browser hides a random ticket number while Research signs it. Treasury verifies the resulting [blind signature](https://www.rfc-editor.org/rfc/rfc9474.html) and checks for reuse. This part runs off-chain in both modes. **Sandbox** uses local simulated payments throughout.

## 4. Installation

Use Windows or Linux with Node.js 22.15+ (tested with 22.23.5), npm and a current Chromium browser with Web Crypto and session storage enabled. From the repository root in PowerShell or a Linux shell, install the locked dependencies.

```sh
npm ci
```

The sandbox uses Node’s built-in SQLite, React, TypeScript and Vite. It needs no wallet, API keys or Rust installation.

## 5. Running the Project

With no environment variables set, run

```sh
npm run demo
```

Wait for both URLs. The first launch generates signing keys and two example studies with synthetic feedback. Node may print an experimental SQLite warning.

Open [Unpaired](http://127.0.0.1:4321/) and choose **Studio** for the walkthrough below. **Try a study** opens a separate example with a new invitation. **Treasury** opens the payment workspace on [port 4322](http://127.0.0.1:4322/#treasury).

Use the exact loopback host. Stop with Ctrl+C and restart the built app with `npm start`. Data persists under `data/sandbox`. To start fresh without deleting prior studies, set `UNPAIRED_DATA_DIR` to a new private directory. If either port is busy, set `UNPAIRED_RESEARCH_PORT` and `UNPAIRED_TREASURY_PORT` to distinct free ports and use the printed URLs.

Loopback links point to the device opening them. See [phone setup](docs/phone.md) before scanning a QR code on another device. For a supervised network payment, follow the [testnet operator guide](docs/testnet.md) with disposable profiles. Never enter personal recovery words or use real funds.

## 6. Testing

**Check the data separation.** After `npm ci`, run this from the repository root. It starts its own temporary sandbox, even if the app is already running.

```sh
node tools/verify/experiment.mjs
```

Two synthetic testers give opposite reviews and redeem in reverse order for equal simulated rewards. The experiment checks for duplicate claims and searches exports and database files for values that belong only on the other side. It also plants four leaks in copies of the exports to test the detector.

Look for **4 of 4 caught** and **17 passed, 0 failed**. This checks specific values in one run. Other encodings, timing and identifying text can still reveal connections. See [what the experiment checks](tools/verify/README.md).

**Five-minute walkthrough.** Use fictional data and keep each tab open.

1. **Study archive.** Choose **New study → Wallet test**. Review **Questions**. Under **Rewards**, leave **Claims open** set to **Immediately**, enable **Offer an optional wallet memo test** and select **Publish study**.
2. **Invitations.** Choose **Create invitation → Open study**. In the new tab select **Start study**, then simulate getting stuck with **No**, **1** and “I looked in Settings.” Choose **Submit feedback**. Both passes should appear despite the low score.
3. **Follow-up.** In Studio, choose **Refresh → Responses**. Ask “What did you expect to see there?” and select **Send message**. Back on **Your passes**, choose **Open conversation** to reply.
4. **Claim.** From **Your passes**, choose **Open in Treasury → Use a simulated wallet → Review claim → Claim 0.01 TAZ**. Keep the receipt tab open. Reopen the same ticket in a fresh tab. It should report a used ticket.
5. **Approval.** On the receipt, choose **Sandbox operator**. In **Private treasury**, filter by the new study. Expect one queued payment. Select **Review → Approve simulation → Check confirmation → Done**. Back on the receipt, choose **Refresh status**. Look for **Payment confirmed** before entering any phrase.
6. **Inspect.** Choose **Open simulated wallet inbox**, enter the phrase and select **Confirm phrase**. In Studio, refresh **Results**. Compare **Export report** with **Finance JSON** under **Study funds** in Treasury. The answer belongs in the research report and the transaction reference in the finance report. Neither should include the conversation.

**Try recovery.** Use **Save file** on each pass before claiming, then on the receipt after claiming. In fresh tabs import the matching JSON at [conversation](http://127.0.0.1:4321/#pass), [ticket](http://127.0.0.1:4322/#claim) or [receipt](http://127.0.0.1:4322/#receipt). A spent ticket stays spent. The receipt still opens.

**Compare releases.** In the study archive select **Compare studies**. Use **Choose studies** if the selector is closed. Pick both example payment previews and switch between **Counts** and **Percentages** to see how the different group sizes affect the comparison. The responses are synthetic.

Run the automated suite from another terminal.

```sh
npm test
```

Expect zero failures. Tests cover a published signature vector, tampering, competing claims, restart recovery, role boundaries and wallet faults without broadcasting. The [browser tests](qa/README.md) check traffic and exports. They also drop invitation registration replies, restore passes in fresh contexts and verify that a wrong memo phrase leaves the payment confirmed.

## 7. Project Limitations

- This is a supervised prototype. Anyone with local access to the sandbox can act as either operator. Testnet uses separate credentials. Both services share a process and host, with readable SQLite data. Trust the operator and client code.
- The study, small groups, timing, assigned invitations or identifying text can expose a connection. A single invitation limits submissions per link. It cannot establish one person per response.
- A workspace holds up to 500 studies including examples, each with up to 200 invitations. Each side can send 25 messages per conversation. An immediate repeat of the same message by the same author counts as a retry.
- The submission tab temporarily holds both passes. Anyone holding a saved link can use it. Save each privately before closing the tab. There is no account recovery. Save or print invitation links before reloading Studio. If registration is uncertain, use **Retry registration** in that tab to reuse the same batch.
- Study budgets are limits, with no escrow. The test client spends one funding note at a time and can require manual review after an interruption. No independent security audit or real-world user study has been completed.

## 8. Demo

**Application** — [Local demo](http://127.0.0.1:4321/) after starting the server. The local setup keeps experimental data under the reviewer’s control.

**Presentation video** — Pending recording and publication for Build Weekend.
