# Unpaired

**Run a paid wallet study, ask follow-up questions and send shielded Zcash rewards without putting a wallet address next to anyone’s answers.**

An invited tester who gets stuck earns the same reward as someone who finishes the task. They can collect it without ever replying to the researcher.

In a [supervised browser trial](docs/application-evidence.json), Unpaired paid **0.01 TAZ** on Zcash testnet. The receiving wallet decrypted the memo, and the app confirmed payment before accepting the phrase.

[Try the local app](#4-installation) · [Five-minute walkthrough](#6-testing) · [How the separation works](docs/architecture.md) · [Testnet guide](docs/testnet.md)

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

Select **View testnet evidence** on the home page to inspect two recorded transfers.

| Testnet block | What we checked |
| --- | --- |
| [4,756,520 · Application](docs/application-evidence.json) | An automated Chromium session submitted synthetic feedback and exercised the payout flow. Unpaired rejected an unsupported destination and a wrong phrase. One claim led to one confirmed payment and one acknowledgement. |
| [4,756,491 · Native wallet](docs/testnet-evidence.json) | Two disposable profiles on one host checked the shielded amount, memo and change independently of the study app. |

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

- [Open Research Studio](http://127.0.0.1:4321/#studio) or [try a sample as a participant](http://127.0.0.1:4321/#try).
- [Open Private Treasury](http://127.0.0.1:4322/#treasury) in a separate tab.

Use the exact loopback host. Stop with Ctrl+C and restart the built app with `npm start`. Data persists under `data/sandbox`. To start fresh without deleting prior studies, set `UNPAIRED_DATA_DIR` to a new private directory. If either port is busy, set `UNPAIRED_RESEARCH_PORT` and `UNPAIRED_TREASURY_PORT` to distinct free ports and use the printed URLs.

Loopback links point to the device opening them. See [phone setup](docs/phone.md) before scanning a QR code on another device. For a supervised network payment, follow the [testnet operator guide](docs/testnet.md) with disposable profiles. Never enter personal recovery words or use real funds.

## 6. Testing

**Five-minute walkthrough.** Use fictional data and keep each tab open.

1. **Studio.** Choose **New study → Wallet test**. Review **Questions**, then in **Rewards** leave claims immediate, enable the optional memo test and publish. Select **Create invitation → Open study**.
2. **Tester.** Start the study. Simulate getting stuck with **No**, **1** and “I looked in Settings.” Submit. Both passes should appear despite the low score.
3. **Follow-up.** In Studio, refresh the study and open **Responses**. Ask “What did you expect to see there?” Return to the tester tab and select **Open conversation** to reply. No wallet is involved.
4. **Claim.** From the two passes, choose **Open in Treasury → Use a simulated wallet → Review claim → Claim 0.01 TAZ**. Keep the receipt. Open the same reward ticket again in a fresh tab. It should report a used ticket, with only one payment in the queue.
5. **Treasury.** In the operator tab, refresh and filter by the new study. Choose **Review → Approve simulation → Check confirmation**. Refresh the tester’s receipt. Payment should be confirmed before any memo exercise.
6. **Inspect.** Optionally open the simulated inbox and enter its phrase. Refresh **Results** in Studio. Compare **Export report** with **Finance JSON** in Treasury. The answer belongs in the research report and the transaction reference in the finance report. Neither should include the conversation.

For a second perspective, open **Compare studies** in Studio and select the two example payment previews. Look at how answers about memo privacy differ when the preview explains who can read a note. These examples use invented responses to illustrate the analysis.

Run the automated suite from another terminal.

```sh
npm test
```

Expect zero failures. Tests cover a published signature vector, tampering, competing claims, restart recovery, role boundaries and wallet faults without broadcasting. The [browser regression](qa/README.md) also checks traffic and exports across isolated browser contexts.

## 7. Project Limitations

- This is a supervised prototype. Anyone with local access to the sandbox can act as either operator. Testnet uses separate credentials. Both services share a process and host, with readable SQLite data. Trust the operator and client code.
- The study, small groups, timing, assigned invitations or identifying text can expose a connection. A single invitation limits submissions per link. It cannot establish one person per response.
- The submission tab temporarily holds both passes. Anyone holding a saved link can use it. Save each privately before closing the tab. There is no account recovery.
- Study budgets are limits, with no escrow. The test client spends one funding note at a time and can require manual review after an interruption. No independent security audit or real-world user study has been completed.

## 8. Demo

**Application** — [Local demo](http://127.0.0.1:4321/) after starting the server. The local setup keeps experimental data under the reviewer’s control.

**Presentation video** — Pending recording and publication for Build Weekend.
