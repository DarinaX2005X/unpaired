# Unpaired

**Run private studies. Keep the conversation going.**

<!-- PLACEHOLDER (hero image): replace the paragraph below with a real product image, e.g.
<p align="center"><img src="docs/media/hero.png" width="830" alt="Research Studio with a study, its anonymous responses and a follow-up thread"></p>
-->
<p align="center"><b>[ Hero image placeholder ]</b></p>

Unpaired is a web app for running paid research studies with anonymous participants you can keep talking to. You invite people with single-use links, collect their feedback and ask follow-up questions without collecting names or emails. Each participant is paid for their time in shielded Zcash, and their wallet address never ends up next to their answers. It is meant for product teams, UX researchers, companies gathering confidential feedback from employees, event organisers, communities and universities. It runs on Zcash testnet with test coins (TAZ).

<!-- PLACEHOLDER (video): replace the first link target with the Telegram post link, https://t.me/zcashkz/595/... -->
<p align="center">
  <a href="#8-demo"><b>[ Video link placeholder ]</b></a> ·
  <a href="#4-installation">Run it locally</a> ·
  <a href="#6-testing">Check it yourself</a> ·
  <a href="tools/verify/chain.md">Public testnet record</a> ·
  <a href="docs/architecture.md">Architecture</a>
</p>

The example study in this repository is a usability test of a Zcash wallet. A tester writes “I couldn’t find my shielded address,” and the researcher wants to ask where she looked first. She has earned the same reward as everyone who took part, so she can collect it today and answer the follow-up tomorrow or never. The researcher reads her answers and the conversation and never learns where the money went. The person who pays her sees the destination and cannot read anything she wrote.

## 1. Team

**Darina** ([@DarinaX2005X](https://github.com/DarinaX2005X)) designed and built Unpaired. Category: **Identity, Access & Communication**.

### Built before and during the event

I started Unpaired on 17 December 2026, two days before Build Weekend. Everything in the Git history before 19 December 11:00 (UTC+5) was built then: the study editor, single-use invitations, the participant flow with its two passes, private follow-up threads, the Treasury payout queue with crash recovery, the native testnet wallet client, the verification tools and both recorded testnet payments. This command lists what was committed during the event.

```sh
git log --since="2026-12-19T11:00:00+05:00" --format="%h %ad %s" --date=iso
```

<!-- PLACEHOLDER (optional): one or two sentences on what was added during the event, once the work is final. -->

### What was reused

Unpaired builds on existing cryptography and wallet libraries. Cloudflare’s [blindrsa-ts](https://github.com/cloudflare/blindrsa-ts) performs the RFC 9474 blind signatures. The Zcash Rust crates ([librustzcash](https://github.com/zcash/librustzcash), [orchard](https://github.com/zcash/orchard) and their dependencies) build, prove and decrypt the shielded transactions. Payments go through the public lightwalletd server `testnet.fastz.cash`, and the test funds came from the Valar testnet faucet. The interface uses React, Vite, Lucide icons and open fonts from Fontsource. The study workflow, the ticket protocol around the signature library, the Treasury and its payment states, the wallet adapter, the native client and the tests were written for this project. The [reuse and licence inventory](docs/licenses.md) lists every direct dependency.

### AI assistance

I built Unpaired with major help from AI coding assistants, Anthropic’s Claude and OpenAI’s Codex. They wrote most of the code, tests and documentation and helped with research and interface design. I decided what the product does and who sees what, set the payment-safety rules and reviewed the results.

## 2. Project Description

When a study pays people, the usual form asks for a name, an email or a wallet address on the same page as the answers. Once those sit together, the answers are no longer anonymous. Anonymous surveys avoid that, but then the researcher loses the participant after the first answer and can never ask what they meant. Unpaired keeps an anonymous participant reachable and pays them, while the people running the study each hold only the part they need.

The app has three workspaces, one for each person involved.

| Workspace | Who uses it | What they can do |
| --- | --- | --- |
| Research Studio | The researcher | Design a study with questions and a fixed reward, create single-use invitation links and QR codes, read responses, ask follow-up questions in private threads, compare two or three studies, and export a report with answers and no payment details. |
| Participant | The person taking part, usually on a phone | Open an invitation, complete the task and give feedback without an account, email or social login. Keep two separate passes: one to come back to the conversation, one to collect the reward. |
| Private Treasury | The person who pays | Check reward tickets, review each destination, approve shielded payouts, follow them to confirmation and export a finance report with payments and no answers. |

### How it works

1. The researcher publishes a study with a fixed reward and creates invitation links.
2. A participant opens a link, does the task and submits feedback. Everyone who submits earns the same reward, whatever they said.
3. After submitting, the participant gets two separate documents. The **conversation pass** opens a private thread with the researcher. The **reward ticket** entitles its holder to the study’s reward. Each one is saved on its own, and either can be used first.
4. The reward ticket is blind-signed. The participant’s browser seals a random ticket number in a cryptographic envelope, the Research Studio stamps the envelope with its signature, and the browser opens it again with the stamp still valid. The studio has signed a ticket it never saw, so it cannot recognise that ticket when it is spent. This is the RSA blind signature scheme from [RFC 9474](https://www.rfc-editor.org/rfc/rfc9474.html).
5. The participant takes the ticket to the Private Treasury together with a fresh shielded testnet address. Treasury checks the stamp against the study’s public key and checks that the ticket has not been used before. It never receives answers, invitations or conversation passes, and its API has no request that would return them.
6. The Treasury operator approves the payment, and a shielded Zcash testnet transaction goes to the participant’s wallet. Treasury writes down its intention before it calls the wallet. If the wallet times out, the server restarts or the reply is unclear, the payment waits in review until the operator checks what happened, and it is never sent a second time.
7. The researcher can ask follow-up questions at any time, before or after payment. Replying is optional and never changes the reward.

The [architecture document](docs/architecture.md) follows each piece of data through the system, with the payment states, backups and bounds.

### Who sees what

| Viewer | Can see | Cannot see |
| --- | --- | --- |
| Researcher | The study, every answer, the follow-up threads and study-wide counts of claims and payments | Wallet addresses, and which payment belongs to which answer |
| Treasury operator | Study terms, each destination address, amounts and payment status | Answers, invitations and conversations |
| Anyone watching the public chain | That a transaction happened, its ID, block and public fee | The amount, the recipient and the memo, which the shielded transaction hides |
| Participant | Both of their passes, their own conversation and their payment receipt | Other participants’ data |

The blind ticket and the shielded payment protect different things. The blind ticket stops the Research Studio from linking a ticket to the answers that earned it, and stops Treasury from learning which answers stand behind a ticket. The shielded payment keeps the amount, the recipient and the memo off the public chain. Neither one does the other’s job. Treasury still sees every destination it pays, and a blind ticket has no effect on what the chain reveals.

## 3. Zcash Integration

Payouts are real shielded transactions on the Zcash public testnet. Treasury hands an approved payment to `taz`, a small Rust client in [`tools/taz`](tools/taz/) built on `zcash_primitives`, `zcash_client_backend` and `orchard`. It builds and proves a fully shielded transaction (NU8, Ironwood pool) to a testnet Unified Address with a single Orchard receiver and broadcasts it through lightwalletd. Mainnet, transparent and mixed addresses are refused before anything is signed. Each payment carries a fixed public fee of 2,000 zatoshi.

A study can switch on an optional memo exercise. The payment then carries a short phrase in its encrypted memo, which only the recipient’s wallet can read. The participant can type the phrase on their receipt, and the researcher sees how many people found it. The app accepts the phrase only after the payment is confirmed, and the reward never depends on it.

Without a wallet the app runs in sandbox mode, which simulates payments locally. That is the mode `npm run demo` starts.

### What is proven on public testnet

Two payments were made on Zcash public testnet, and anyone can check them.

| Block | Transaction | What it was |
| --- | --- | --- |
| 4,756,491 | `3f22cb0a391c7cb6680caf848655af0057eea746bda94e6e0b53f4e601781432` | A standalone wallet trial between two disposable profiles, outside the study app |
| 4,756,520 | `18989fc241381188932382611c0af8be49b38241a49553dfee2f10df671fc804` | A reward paid by Unpaired itself, at commit `1b315ba`, in an automated browser trial with synthetic feedback |

`node tools/verify/chain.mjs --online` asks the public server `testnet.fastz.cash:443` whether each block lists its transaction, then recomputes both transaction IDs from the raw bytes. On 17 December 2026 at 20:45 UTC it returned `VERIFIED` for both: each is fully shielded with two actions on the NU8 branch and states a public fee of 2,000 zatoshi. The check trusts that one server and does not verify consensus rules or proofs. The [public record check](tools/verify/chain.md) explains every step.

Some details were seen only by the receiving wallet. The amount of each payment (0.01 TAZ), the decrypted memo and the app’s acknowledgement of the phrase were observed by two disposable testnet profiles that I controlled. A shielded transaction hides exactly these details, so nobody else can confirm them from the chain. They are recorded in [`docs/testnet-evidence.json`](docs/testnet-evidence.json) and [`docs/application-evidence.json`](docs/application-evidence.json). The current revision has not made a testnet payout since that trial.

### Which protections come from Zcash and which from the app

| Protection | Where it comes from |
| --- | --- |
| The amount, recipient and memo of a payout stay off the public record | Zcash shielded transactions |
| Only the recipient can read the memo | Zcash memo encryption |
| The same funds cannot be spent twice | Zcash consensus |
| The Research Studio cannot link a reward ticket to the answers that earned it | Unpaired, with RFC 9474 blind signatures |
| Each ticket pays once, and a study never pays more people than its capacity | Unpaired’s Treasury ledger |
| A timeout, crash or unclear wallet reply never leads to a second payment | Unpaired’s payment states and wallet adapter |
| The researcher never sees addresses, and the operator never sees answers | Unpaired’s separate origins, databases and APIs |
| The participant can return to the conversation without an account | Unpaired’s conversation pass |

## 4. Installation

Use Windows or Linux with Node.js 22.15 or newer (tested with 22.23.5) and npm. From the repository root, install the locked dependencies.

```sh
npm ci
```

The sandbox uses Node’s built-in SQLite, React, TypeScript and Vite. It needs no wallet, API keys, Rust toolchain or network access beyond loopback.

## 5. Running the Project

With no environment variables set, run

```sh
npm run demo
```

This builds the app and starts both services. When it is ready it prints

```text
Unpaired (sandbox)
Research Studio  http://127.0.0.1:4321
Private Treasury http://127.0.0.1:4322
```

The first launch creates signing keys and example studies with synthetic feedback, which can take about twenty seconds. Node may print a warning that SQLite is experimental. Open [Research Studio](http://127.0.0.1:4321/) to start. Use the exact loopback address, because both services accept only `127.0.0.1` with their own port.

Stop with Ctrl+C and restart the built app with `npm start`. Data persists under `data/sandbox`. These optional variables change the defaults.

| Variable | Effect |
| --- | --- |
| `UNPAIRED_DATA_DIR` | Keeps the stores in another directory, for example a new empty one for a fresh start |
| `UNPAIRED_RESEARCH_PORT`, `UNPAIRED_TREASURY_PORT` | Use other ports if 4321 or 4322 are busy |

### On a phone

On a phone, `127.0.0.1` points back to the phone itself. With an Android phone connected by USB, USB debugging enabled and Android Platform Tools installed, forward both ports and open `http://127.0.0.1:4321` in the phone’s browser.

```sh
adb devices
adb -d reverse --no-rebind tcp:4321 tcp:4321
adb -d reverse --no-rebind tcp:4322 tcp:4322
```

Remove the mappings afterwards with `adb -d reverse --remove tcp:4321` and `adb -d reverse --remove tcp:4322`. The [phone guide](docs/phone.md) also covers private HTTPS access for testnet.

### Testnet mode

A real testnet payout needs Linux or WSL Ubuntu, a Rust toolchain, the `taz` client, two disposable wallet profiles and one note from the testnet faucet. The [testnet operator guide](docs/testnet.md) walks through it. Never use personal recovery words or real funds.

## 6. Testing

### One command

After `npm ci`, run this from the repository root. It takes about a minute on a laptop and needs no wallet, credentials or network.

```sh
node tools/verify/check.mjs
```

It runs the Node test suite, then a complete sandbox study over HTTP with two participants who give opposite reviews and claim in reverse order. That study checks that each service answers only its own requests, that reused invitations and tickets are refused, that exactly two rewards are paid, and that neither export nor stored database holds the other side’s values. It also plants leaks in copies of the exports and requires every one to be caught. Finally it checks the two testnet evidence files offline.

The summary separates three kinds of evidence: what was checked on this machine, what anyone can check against the public testnet, and what only the controlled receiving wallet observed. It ends with a list of what none of these establish. The exit code is 0 when every suite passed, 1 when one failed and 2 when one could not run on this machine.

`node tools/verify/check.mjs --all` adds two longer suites. The reliability run gives a synthetic cohort real blind tickets, fires simultaneous duplicate claims and approvals, kills the server in the middle of both and restarts it, then checks that every ticket was paid exactly once and the budget adds up. The Rust suite runs the `taz` wallet tests offline and needs Linux or WSL with `cargo`; without it the suite is reported as unavailable. `npm test` runs only the Node suite. The [verification guide](tools/verify/README.md) describes every suite and its limits.

### Public testnet check (opt-in)

This reads public data only, never signs or sends anything, and needs the `taz` binary built once in Linux or WSL (`cd tools/taz && cargo build --release --locked`). On Windows, add `--distro Ubuntu`.

```sh
node tools/verify/chain.mjs --online
```

### Try it by hand

Use fictional data and keep each tab open.

1. In Research Studio, create a new study from the wallet test template, keep the reward and publish it.
2. Create an invitation and open it in a new tab. Answer as a tester who got stuck, with a low score, and submit. Both passes appear whatever the score.
3. Back in Research Studio, open the response and send a follow-up question. In the participant’s tab, open the conversation and reply.
4. From the reward ticket, open Private Treasury, use a simulated wallet and claim the reward. Open the same ticket again in a fresh tab, and it is reported as already used.
5. In Private Treasury, continue as the sandbox operator, approve the queued payment and check its confirmation. The participant’s receipt then shows the payment as confirmed.
6. Export the research report in Research Studio and the finance report in Private Treasury. The answers appear only in the first, and the payment references only in the second.

Browser tests in [`qa/`](qa/README.md) repeat these journeys in Chromium, including lost replies and pass recovery in fresh browser contexts.

## 7. Project Limitations

- Unpaired is a prototype on Zcash testnet. It has never paid mainnet ZEC, and it has had no independent security audit and no study with real participants.
- Research and Treasury run as two origins in one Node process on one host, with readable SQLite files in one directory. The separation is enforced by the APIs and the storage layout, so the host administrator can see both sides.
- Metadata can still connect an answer to a payment. Timing, network addresses, identifying free text and small groups can all reveal a match, and with one or two respondents the counts alone can identify a person. There is no minimum group size. Shuffling invitations and opening claims only after enrollment closes reduces the timing risk.
- A ticket is unique per invitation, and it says nothing about who the person is. Someone with two invitations can take part twice, and anyone holding an unused ticket can redeem it.
- Right after submitting, the participant’s browser holds both passes, so that device can link them. Passes work like bearer links, and there is no account recovery if they are lost.
- The Treasury operator sees every destination, and the lightwalletd server sees network addresses and broadcast timing.
- The testnet wallet spends one chain of notes, so payouts go out one at a time. A payment counts as confirmed after one block, and a chain reorganization would go unnoticed.
- A phone reaches the local app only through USB forwarding or a private HTTPS proxy, and the Research API has no rate limit of its own. A workspace holds up to 500 studies with up to 200 participants each.

## 8. Demo

<!-- PLACEHOLDER (video): replace with the Telegram post link, https://t.me/zcashkz/595/... -->
**Video:** [ Video link placeholder ]

**Application:** [Research Studio](http://127.0.0.1:4321/) on your own machine after `npm run demo`. There is no hosted copy, so all study data stays under the reviewer’s control.

**Testnet evidence:** the [public record check](tools/verify/chain.md) and the two evidence files in [`docs/`](docs/).

<!-- companion-wallet:start (self-contained section, safe to delete as a whole) -->
## Companion wallet (in progress)

I am also building Unpaired Wallet, an Android wallet based on [Unstoppable Wallet](https://github.com/horizontalsystems/unstoppable-wallet-android), in a separate repository, [unpaired-wallet](https://github.com/DarinaX2005X/unpaired-wallet). It switches the Unstoppable code to Zcash testnet and adds a screen that opens a reward ticket link, creates a fresh shielded address, claims the reward from Treasury and shows the payment arriving. The wallet only handles the reward ticket, and the conversation pass never enters it. This work is still in progress, and nothing else in this README depends on it.
<!-- companion-wallet:end -->

## Licence and credits

Unpaired is released under the [MIT licence](LICENSE). The [reuse and licence inventory](docs/licenses.md) lists every direct dependency with its licence.

- Blind signatures: [Cloudflare blindrsa-ts](https://github.com/cloudflare/blindrsa-ts) (Apache-2.0), implementing [RFC 9474](https://www.rfc-editor.org/rfc/rfc9474.html).
- Shielded payments: the Zcash Rust crates from [librustzcash](https://github.com/zcash/librustzcash) and [orchard](https://github.com/zcash/orchard) (MIT or Apache-2.0).
- Network: the public lightwalletd server `testnet.fastz.cash` and the [Valar testnet faucet](https://faucet.testnet.valargroup.dev/).
- Interface: [React](https://github.com/facebook/react), [Vite](https://github.com/vitejs/vite), [Lucide](https://github.com/lucide-icons/lucide) icons and fonts from [Fontsource](https://fontsource.org/) (OFL-1.1).
- Companion wallet: [Unstoppable Wallet for Android](https://github.com/horizontalsystems/unstoppable-wallet-android) by Horizontal Systems and the [Zodl Android wallet SDK](https://github.com/horizontalsystems/zodl-android-wallet-sdk), both MIT.
