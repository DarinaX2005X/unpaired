# One study, two independent passes

Consider the participant who writes “I tried Settings first.” They want to come back tomorrow to answer a follow-up, but they also want to get paid today. The conversation pass authorizes reading and writing in one thread. A different credential tells Treasury that someone earned the study’s fixed reward. Either can be used first.

This document explains how the two sides stay apart, what stops a reward from being paid twice, what the limits are, and how each claim is checked. The [testnet operator guide](testnet.md) covers running the native wallet, and the [phone guide](phone.md) covers opening invitations on a phone.

## Follow the information

```mermaid
sequenceDiagram
    participant R as Research
    participant B as Participant browser
    participant T as Treasury
    participant W as Testnet wallet
    R->>T: Study terms and verification key
    B->>R: Invitation, answers, return key, blinded request
    R-->>B: Blind signature
    Note over B: Finalize ticket locally and save passes separately
    opt Follow up independently
        B->>R: Return key and reply
        R-->>B: Conversation
    end
    B->>T: Signed ticket, destination, receipt key
    T-->>B: Queued payment
    Note over T: Operator checks destination and approves
    T->>W: Amount, destination, optional memo
    W-->>T: Transaction ID, then mined height on lookup
    opt Tester finds the memo
        B->>T: Receipt key and phrase
    end
    R->>T: Request study totals
    T-->>R: Claimed, submitted, confirmed, acknowledged
```

Each origin serves a local React build and a restricted JSON API. [The composition root](../server/app.mjs) starts both listeners in one Node process. The research service receives three Treasury functions to publish terms, mark enrollment closed and read counts. Neither service has an API for looking up a payment by thread.

| Location | What it holds | What that means |
| --- | --- | --- |
| Participant browser | During submission, answers, invitation and blinding state. After success, both passes in the original tab and optionally in this browser’s Research inbox. Treasury keeps a pending claim until the receipt loads. | The device can link both sides. Anyone with a conversation link can read original answers and post as that respondent. An unspent ticket can be claimed by its holder. A receipt reveals payment details. |
| Research database | The network mode, study settings, signing and verification keys, hashed invitations and return keys, hashed publication request IDs, thread IDs, answers, messages, retry fingerprints and blind replies | Research can associate a submission with an invitation. If invitations were assigned by name, that could identify the respondent. The research report includes verbatim answers and aggregate payment counts. |
| Treasury database | The network mode, study terms and public key, hashed ticket serials and receipt keys, full destinations, payment records, acknowledgement status and memo generation key | Treasury sees the destination of each payout. Its JSON export masks addresses but retains payment IDs, transaction references and visible address fragments. |
| Wallet database and native profiles | In sandbox, simulated destinations, amounts and memos. In testnet, spend reservations and transaction references. Native profiles hold spending material and signed records. | Anyone controlling the test wallet can spend its funds. The sender knows the amount, destination and memo. A recipient can read their own payment. |

## Publishing a study and issuing invitations

A publish request can carry an optional random 32-byte `requestId`. Repeating it with the same setup returns the study that was already created, and using it with a different setup is refused with 409 `REQUEST_REUSED`. The [builder](../src/Builder.tsx) relies on this through [the publication module](../shared/publication.mjs). It saves a pending entry next to the draft before posting, retries a lost reply with the same ID, and settles any pending entry before it publishes anything new. A pending entry is never sent from the other network mode, and if the browser refuses to delete it when the draft is discarded, the entry is kept rather than forgotten. A dropped reply therefore leaves one study, and later edits publish as a separate study.

Research and Treasury keep separate SQLite files, so publication spans two transactions. Treasury commits the study terms first. If the process dies before Research commits, Treasury keeps terms for a study that no ticket can ever match, because the only signing key was in the Research row that never committed.

Invitation links are generated in the researcher's browser, and the server stores only a SHA-256 hash of each code. When a batch is created, the server commits the hashes before the browser shows or saves the links. If the tab closes, the browser crashes or the reply is lost after that commit and the links were not copied, those invitations exist and count toward the study's capacity, but nobody can recover them, because the server never had the links and the app keeps no durable copy of them. Retrying with the same batch while the page still holds it returns the same count without spending more slots. Once the links are gone, the only remedy is to issue a new batch if capacity remains, or to publish a new study. Unused lost invitations cannot be revoked, but they also cannot be used by anyone, because entering requires the original code.

## Return, decisions and recovery

A conversation pass authorizes reading the original task, questions, answers and subsequent messages for one response. This applies to existing passes as well. A team message can explain a change or a decision to keep the original and optionally include a question. A decline names the message count it refers to. An earlier decline cannot silently dismiss a new question. A reply or decline appends a message without overwriting the initial observation or touching payment state.

On a private device the browser can retain the conversation pass and the separate reward ticket together in [local storage](../src/inbox.ts). This convenience allows the device to link both credentials. It does not send the conversation key with the ticket. Recovery files hold one capability each. A ticket cannot recover a lost receipt. The Treasury tab keeps the exact claim and receipt key before sending. If the participant opts in, the Treasury origin also stores that pending request, including the address, until it can replace it with the receipt. Clear each origin separately. Closing a view cannot erase another tab, history, synced devices or downloads.

Research operators can download a private report with raw answers and findings. A separate [counts projection](../src/aggregateSummary.mjs) builds a new object locally from the authenticated results. It emits fixed categories, flags, round number, sample size and ordered counts. It never copies titles, prompts, options, identifiers, text, quotes, timestamps or payment fields into that file. Small or unusual counts can still identify people. There is no external publication feature.

## Findings and rounds

A finding is the researcher's own conclusion about a study: a short statement, up to five quotes and an optional count such as 8 of 12. The count either points at answers to one rating or choice question, so the server counts it from the data, or it is a number the researcher counted by hand. A quote must be words a participant actually wrote in that study, in an answer or a reply. A finding goes from open to addressed when the team records what it changed, and then to verified or persists when someone checks it against a later round. A study holds up to 20 findings. Each save carries the revision it was based on, so two tabs cannot silently overwrite each other, and an exact replay of a save succeeds.

Running a study again publishes a new study through the same idempotent publish request. The setup carries an optional `round` with the previous study and a change note, so the request ID and setup hash cover them, and a replay returns the same round. Research stores them in its `rounds` table instead of the setup, so participants never receive the note. Every study without a row, including every study from before rounds existed, is the first round of its own project. The next ordinal is allocated under the write lock. A new round gets its own signing key, Treasury policy and invitations. Answers, invitations and conversation passes are never copied, and participants are not linked across rounds, so a comparison compares two groups of people. `compareRounds` returns both rounds' counts for questions with the same ID and type, the change note and each earlier finding measured in both rounds.

Findings and rounds exist only in the Research database (`findings` and `rounds` tables, created with `CREATE TABLE IF NOT EXISTS` on older stores). Treasury receives the same policy fields as before. The research report includes findings with their quoted words but without the thread each quote came from. The sandbox example "Auto-shield setting" has two rounds whose answers are synthetic and written without reward tickets, so nothing can be claimed for them.

## What the signature proves

1. [Research](../server/research.mjs) creates a dedicated 3072-bit RSA key for each study. Treasury fixes its verification key, study ID, title, capacity, amount, claim window and memo setting. Clients cannot choose their own amount or verification key, and no code path registers new terms for an existing study ID, so tickets stay bound to the study and key they were issued for.
2. [The browser](../src/Participant.tsx) generates a 32-byte random serial and a separate 32-byte conversation key. [The ticket module](../shared/tickets.mjs) prepares a message with a randomized prefix, the domain `unpaired/reward/v1`, study ID and serial. Cloudflare’s implementation of [RFC 9474](https://www.rfc-editor.org/rfc/rfc9474.html) performs randomized SHA-384 RSA-PSS blinding, signing, finalization and verification.
3. Research validates the invitation and answer format, then signs the blinded request. Submissions for the same invitation take turns, so a burst of them produces one signature, and the response record and blind reply commit together under a SQLite write lock. A retry using the original request, return key and answers recovers the same reply. A competing submission is refused.
4. The browser removes the blinding and verifies the signature. The ticket contains the study ID, prepared message and final signature. [Treasury](../server/treasury.mjs) verifies the expected study context, checks the claim window, validates the address and checks capacity again under a write lock. A unique constraint on study and hashed serial reserves one payment. An exact retry with the same receipt key and address returns that payment.

One signature costs about 2 seconds of CPU in pure JavaScript on the laptop used for testing. It runs in a worker thread, so both services keep answering while a ticket is signed. Signatures still run one at a time, which means N simultaneous submissions for different invitations finish after roughly N × 2 seconds.

This proves possession of a ticket signed for the study. A participant may share a ticket, obtain a second invitation or submit an untruthful response. The issuer controls the signing key and must be trusted to issue tickets fairly. Closing enrollment preserves the original deadlines for earned tickets.

## How a payment avoids being sent twice

| State | Next safe action |
| --- | --- |
| `queued` | The claim has reserved a slot. Review the destination and approve once. |
| `processing` | A durable operation ID guards the wallet call. After a restart, uncertain work goes to review. Testnet preflight can return to failed only if the original marker matches and the wallet has no reservation. |
| `submitted` | The service acknowledged the broadcast. Look up the transaction to check for a mined height. A lookup that fails or finds nothing yet leaves the payment here, and it is never sent again. |
| `review` | The outcome is uncertain. Reconcile against saved wallet records. Do not issue a replacement. |
| `failed` | The adapter reported a definitive failure before anything could be sent, such as invalid payment details, an unfunded note or a withdrawn approval. Fix the cause before approving again. |
| `confirmed` | The adapter returned a positive height. Payment is complete for this prototype, regardless of any memo response. |

The rules behind this table are deliberately one-sided. Treasury writes its intent before any wallet call, and the [wallet adapter](../server/wallet.mjs) writes a spend reservation before it hands anything to the [native sender](../tools/taz/src/main.rs). A failure can be marked safe to retry only while no reservation exists, or when the adapter deletes that exact reservation because the operator withdrew the approval before the sender was called. A timeout, a crash, a partial or malformed reply, or any failure after the sender was called leaves the payment in review. Once a transaction ID has been recorded, a later lookup that reports failure cannot erase it or reopen the payment for sending, so the payment stays in review.

Before reserving anything, the adapter checks the payment details against the signer's own rules: a testnet address it can validate, an amount within limits, and a memo that is well-formed UTF-8, at most 512 bytes and free of trailing NUL bytes. A missing memo is sent as the empty no-memo marker. The memo only carries the optional phrase exercise. It never decides whether a payment is sent or how much it is for.

Amounts are whole numbers of zatoshi from 10,000 to 100,000,000, enforced identically in the study setup, the Treasury terms and the wallet adapter. Fractional, negative, non-numeric and unsafe values are refused before storage. Each testnet payment costs a 2,000-zat fee and must leave at least 1 zat of change, so a note of exactly reward plus 2,000 zats is refused. The fee is fixed for the two-action transaction the sender builds, and the native sender asserts the same value. A wallet balance that is not a safe whole number never funds a payment. The number of payments per study never exceeds its capacity, also when claims and approvals arrive concurrently.

The testnet wallet spends one chain of funding and change notes. Each payment spends the change from the previous one, so payments go out one at a time and the next can start only after the previous one has been reconciled as mined. Two studies approving at the same time share that chain, and the second approval fails safely until the first is mined. A height is accepted as confirmed after one block and is never rechecked, so a chain reorganization would go unnoticed.

The public redeem endpoint asks the wallet to validate each new destination. In testnet each check starts a native process, so at most four of them run at once. Any further claim gets 422 `UNAVAILABLE`, and its ticket stays usable for a later attempt. Operator approvals and reconciliations need the operator token and are not capped.

The testnet wallet database keeps no plain address, amount or memo, and the native sender is never given payment IDs, study IDs, serials or receipts. Invitation codes, return keys, thread IDs and response IDs never reach Treasury or the wallet. The sandbox wallet is the exception: its simulated table stores a synthetic address, amount and memo so the demo inbox can show them.

The Treasury dashboard shares one wallet balance lookup between requests. If the wallet has not answered after 8 seconds, the ledger still loads and shows the balance as unknown.

For the optional exercise, Treasury derives a stable 16-hex-digit phrase from the payment ID using HMAC-SHA256 with a private key. It allows five incorrect attempts per receipt per minute and accepts the phrase only after confirmation. The sender can derive the phrase too. A match establishes knowledge of the phrase, with no proof of how someone learned it. The count of confirmations includes people who skip the exercise.

## Backups and restores

The Treasury database is the only record of which tickets were spent. Losing it, or restoring an older copy, would let a ticket that was already paid be claimed and paid again. To prevent that, Treasury compares itself with the wallet store at startup. If the wallet has recorded payments that the Treasury ledger lacks, the service refuses to start with the message “Restore the latest Treasury database before starting.” Starting a fresh Treasury against a wallet store that has already recorded payments is refused the same way.

Backups of `treasury.sqlite` are therefore mandatory, and they only help when taken together with the rest. Stop the service, then copy `treasury.sqlite`, `wallet.sqlite` and `research.sqlite` from the data directory, and in testnet the native wallet directory, as one set. Restore the latest set together. Restoring an older Treasury copy that already knows every payment the wallet recorded is accepted, because a ticket redeemed after that backup but never paid still pays only once.

Some losses cannot be detected. If the Treasury and wallet stores are lost or rolled back together, nothing remains locally to show which tickets were paid. On testnet the network still refuses to spend the same note twice, so the old note cannot be reused, but a paid ticket could be paid again from new funds.

Restoring an older Research store raises a similar problem on the other side, because invitations used after the backup look unused again and their holders could answer again. At startup Research therefore compares, for each study, the number of claims Treasury has received with the number of responses it has recorded. Only these per-study counts cross between the roles. If Treasury has more claims, the service refuses to start with the message “The Research database is older than the Treasury ledger. Restore the latest Research database before starting.” This check cannot see a response whose ticket has not been claimed yet. If a backup from before such a response is restored, that participant can answer again and both tickets can be paid, and the restore is only refused at a later start. Treasury's capacity check still caps the total number of payments for the study.

## Network modes, older stores and time

The Research, Treasury and wallet stores each record the network mode that first opened them, sandbox or testnet, and refuse to open in the other mode. Research stores written before this marker existed adopt the mode of whoever opens them first, except that a store containing the sandbox examples is refused in testnet. The server also keeps each mode's stores in their own subdirectory of the data directory.

Stores written by two earlier releases, commits `1b315ba` and `f962cc2`, were recreated from synthetic data by the real server code of those commits and are opened by the current server in [the migration test](../test/migration.test.mjs). Their studies, results and receipts read back unchanged, an old reply still replays, an old unredeemed ticket pays once, and an old unused invitation still enrolls. These are sandbox stores only; testnet wallet tables were not part of that test.

Enrollment is open while the server clock is before the deadline and closed from the deadline itself. Claim windows follow the same rule on the same clock. The server trusts its own clock. If the clock moves backwards past a deadline that has already passed, enrollment reopens until the clock catches up. Closing a study explicitly is stored and holds whatever the clock does.

Several studies can run at once. Their counts, threads, answers and payments stay separate, and every count shown in results and reports equals the underlying rows.

### Delayed payment totals

For sensitive studies, choose **Claim settings → Delay payment totals** before publishing. All participants have the same opening time, at the scheduled end of enrollment or later. During the claim period, Research still receives answers and messages. Its study lists, results, comparisons and reports return `stats: null` instead of live payment counts. A missing count must never be read as zero. Treasury can verify and pay tickets normally. Reload Research after tickets expire to see totals. Payments already in progress can settle later.

This is an optional disclosure rule for researchers. It reduces the clues someone could collect by refreshing Studio after each submission. It cannot hide timestamps from someone controlling both services, prevent a participant identifying themselves in free text or make a one-person cohort anonymous. Existing studies retain their original behaviour. [Test the deadline, replay and restart](../test/delayed-totals.test.mjs).

## Bounds and measured worst cases

| Bound | What happens at the limit |
| --- | --- |
| 500 studies per workspace | 409 `STUDY_LIMIT` |
| 200 participants per study, 200 invitations per batch | 409 `CAPACITY` when a batch would exceed the study |
| 15 questions per study, answers up to 3,000 characters, messages up to 2,000 characters | 400 `BAD_INPUT` |
| 25 messages from each side of a private thread | 409 `THREAD_FULL`. Sending the identical last message again does not add a duplicate. |
| 160 KiB per request body | 413 `TOO_LARGE` |
| 5 incorrect phrase attempts per receipt per minute | 409 `RATE_LIMIT` |
| 4 concurrent public address checks in testnet | 422 `UNAVAILABLE`, ticket still usable |
| 8 seconds for the Treasury balance lookup | Ledger loads with an unknown balance |

To see what these limits mean for memory and response size, one study was filled to its limits with 200 respondents, maximal answers and full threads, and one workspace was filled with 500 maximal studies. These figures come from a single measurement on one Windows laptop (Intel i7-1260P, Node 22) and are machine-specific.

| Measurement at the limits | Result |
| --- | --- |
| `results` for one maximal study | 40.3 MiB in 629 ms |
| `report` for one maximal study | 11.5 MiB |
| `studies` list with 500 maximal studies | 28.2 MiB |
| Research database for one maximal study | 79.6 MiB |
| Server process resident memory | 189 MiB |

There is no pagination, so operator exports grow to tens of mebibytes at the limits. Research verbs have no request-rate limit, which is why a public deployment needs a rate-limiting proxy, as the [phone guide](phone.md) describes. The total spent on payouts is bounded by each study's capacity times its reward, which Treasury enforces regardless of how many tickets exist.

## Privacy limits

Two different guarantees are involved, and neither implies the other. Blind tickets keep Research from linking a ticket serial to an invitation or to answers, and Treasury from learning which answers earned a ticket. Shielded payments hide the amount and recipient from the public chain, but the Treasury operator sees every destination, and the light wallet service sees network addresses, lookups and broadcast timing. Unpaired does not offer complete anonymity.

- Small groups are not protected. With one or two respondents, answers, response counts and payment counts can identify a person. No minimum group size is enforced.
- Timing can link the two sides. Research sees each study's claimed, submitted and confirmed counts change, so one operator watching both sides can match a submission to a claim in a small or quiet study. Shuffle invitations, avoid recording who took each one, keep titles neutral and consider opening all claims together after enrollment.
- Both origins run in one process under one operating system user, with three SQLite files in one directory. Separation is enforced by the API and the store layout, not by the operating system. A host administrator, malicious build, browser extension or compromised device can connect the two sides. The databases hold readable records and keys, and there is no automatic retention schedule, so protect backups and exports.
- A modified browser gains nothing beyond its own invitation. The server validates every field, so a malicious client can spend its own invitation once, choose any answers and fill its own thread up to 25 messages, but it cannot earn a second reward or read another participant's data.
- Operator credentials are bearer tokens set when the service starts. Logging out clears only the browser's copy, so a copied token stays valid until the operator restarts the service with a new token, at which point the old one stops working at once. The sandbox has no operator authentication by design, because it is a loopback demo with synthetic data.
- Passes travel in URL fragments. Browser code reads the required value and sends it in a same-origin POST. History, clipboard, downloads and screenshots can retain it. [HTTP policy](../server/http.mjs) accepts only loopback connections with the configured Host, checks the Origin of every API request, allows only the expected fields, caps body size, sets request and header timeouts and blocks framing. It cannot protect against an untrusted proxy.
- Error replies use fixed text, and the server prints only fixed startup lines, so neither echoes answers, tokens or addresses.

## How it is checked

One command runs every local check and prints a summary that keeps three kinds of evidence apart. After `npm ci`, run `node tools/verify/check.mjs`. By default it runs the unit tests, the role separation experiment and the offline check of the two evidence files. `--reliability` adds the concurrency and crash run, `--rust` adds the native wallet tests and `--all` runs everything. It exits with 0 when every selected suite passed, 1 when one failed, 2 when one could not run on this machine, 3 for a usage error and 130 when interrupted. On a clean clone on one Windows 10 laptop with Node 22.23.5 and 16 logical CPUs, `npm ci` followed by `check.mjs --all` passed every suite in about 229 seconds; that duration is machine-specific. The [verification guide](../tools/verify/README.md) describes every suite, option and limit.

The first kind of evidence is checked locally. The unit tests cover the server roles and HTTP boundary, blind tickets and their negative controls, publication and drafts, payments with stand-in signers, durability and migration. The [experiment](../tools/verify/experiment.mjs) runs one complete sandbox study over HTTP and checks that neither export nor stored file holds the other side's values. The reliability run gives 24 synthetic participants real blind tickets. In its first burst 32 requests arrive at once, 20 of them claims of the same ticket in seven variants, and exactly one wins with no duplicate escaping. All 24 tickets end with exactly 24 payments, and the committed budget equals what was paid. The server is killed with SIGKILL in the middle of a claim burst and again in the middle of duplicate approvals, then restarted and reconciled, and nothing is left stuck or paid twice. That run does not cover the testnet wallet, several server processes or a graceful SIGTERM on Windows, where Node stops a child immediately.

The second kind can be checked by anyone against a public light wallet server, but is not part of the one command because it contacts the network. `node tools/verify/chain.mjs --online` asks `testnet.fastz.cash:443` about the two recorded testnet transactions. On 2026-12-17 at 20:45 UTC it returned `VERIFIED` for both. Each transaction ID was listed in the compact block at its recorded height, 4,756,491 and 4,756,520, and was recomputed from the raw V6 bytes on the NU8 branch. Both transactions were fully shielded with two Ironwood actions, expired after the height where they were mined and stated a public fee of 2,000 zats. This trusts that one server and does not check headers, consensus rules or proofs. The [public record check](../tools/verify/chain.md) gives the details.

The third kind was observed only by the receiving wallet. The amounts, memo decryption and the application's acknowledgement of the [application trial](application-evidence.json) and the [earlier native trial](testnet-evidence.json) were seen by two disposable testnet profiles owned by the trial operator. They are historical records that no public check can confirm. The app loads these files at startup and exposes a subset through `/api/evidence`.

## Adding a question type

Start with [shared types](../shared/types.ts) and Research validation. Extend the [builder](../src/Builder.tsx), [participant form](../src/Participant.tsx) and [results](../src/Results.tsx). Add malformed input and successful retry tests. Leave the payout policy unchanged. A new question should never need to cross the Treasury boundary.

## What remains unverified

The local tests run the native sender offline and the application against stand-in signers, so the application has not been exercised against a live light wallet server since the two recorded trials. Real transaction expiry, mempool behaviour and chain reorganizations are untested, and a deployed operator binary may differ from the source in this repository. The checks show that known values do not cross between the two sides; they do not prove cryptographic unlinkability, and correlation through metadata, timing or free text is not ruled out. The public record check trusts one server. Several server processes on one database, sustained load and a human study have not been tested, and no independent security audit has been done.

## Accidental disclosure

The browser checks new written answers, replies, team messages and the study title for recognizable Zcash addresses and keys, sandbox destinations, private Unpaired links and the format of an acknowledgement phrase. It blocks sending detected text and offers an explicit edit for written responses and messages. No third-party service receives the text. The Research API separately refuses these patterns on new submissions and messages before storing them. A refused answer leaves its invitation usable. Exact replays of older accepted submissions retain their original recovery behavior.

This is a narrow format check. It can miss altered text, names, contact information and ordinary words that reveal a person. It cannot erase existing records, protect against a malicious client sending information to the host, detect every secret, or guarantee anonymity. Other fields such as task instructions and finding statements can contain arbitrary text. The study title is shared with Treasury and participants. Review drafts and reports before using them.

## How a decision stays tied to its evidence

The [decision editor](../src/Decision.tsx) shows answer counts beside optional wallet evidence. Each memo fraction uses confirmed payments in its own round. No ticket serials, participant IDs, addresses, memo contents or message text are needed to produce those fractions. Equal totals do not establish that two groups contain the same people.

An operator submits a finding revision, rationale, and group totals with the decision. The [Research service](../server/research.mjs) checks both groups against its current view before committing. It measures counted answers on the server and stores the baseline, later count and review together in the existing checked field. A stale revision or changed response, confirmation or acknowledgement count returns HTTP 409. The operator can refresh and reconsider. A retry of an already applied identical decision is idempotent.

The recorded assessment can be resolved, persistent or inconclusive. Inconclusive keeps the change in the addressed state until the team has more evidence. Later responses update the live comparison without rewriting the saved counts. Editing a reviewed finding invalidates its assessment. This is the latest assessment, not an append-only audit log. Older checks with no review remain readable. The private Research report includes the rationale. The counts-only projection excludes it. Participants receive only messages that the researcher sends separately.
