# One study, two independent passes

Consider the participant who writes “I tried Settings first.” They want to come back tomorrow to answer a follow-up, but they also want to get paid today. The conversation pass authorizes reading and writing in one thread. A different credential tells Treasury that someone earned the study’s fixed reward. Either can be used first.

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

The [Studio](../src/Studio.tsx) generates invitation links locally and registers their SHA-256 hashes. If registration is interrupted, retrying with that same batch avoids reserving extra slots. Save or print confirmed links before reloading. The participant presents the original token upon entry. Research can match it to a study and eventually to a thread.

| Location | What it holds | What that means |
| --- | --- | --- |
| Participant browser | During submission, answers, invitation and blinding state. After success, both passes together in the original tab. Treasury keeps a pending claim until the receipt loads. | The device can link both sides. A person with the conversation link can impersonate the tester in that thread. An unspent ticket can be claimed by its holder. A receipt reveals payment details. |
| Research database | Study settings, signing and verification keys, hashed invitations and return keys, thread IDs, answers, messages, retry fingerprints and blind replies | Research can associate a submission with an invitation. If invitations were assigned by name, that could identify the respondent. The research report includes verbatim answers and aggregate payment counts. |
| Treasury database | Study terms and public key, hashed ticket serials and receipt keys, full destinations, payment records, acknowledgement status and memo generation key | Treasury sees the destination of each payout. Its JSON export masks addresses but retains payment IDs, transaction references and visible address fragments. |
| Wallet database and native profiles | In sandbox, simulated destinations, amounts and memos. In testnet, spend reservations and transaction references. Native profiles hold spending material and signed records. | Anyone controlling the test wallet can spend its funds. The sender knows the amount, destination and memo. A recipient can read their own payment. |

## What the signature proves

1. [Research](../server/research.mjs) creates a dedicated 3072-bit RSA key for each study. Treasury fixes its verification key, study ID, title, capacity, amount, claim window and memo setting. Clients cannot choose their own amount or verification key.
2. [The browser](../src/Participant.tsx) generates a 32-byte random serial and a separate 32-byte conversation key. [The ticket module](../shared/tickets.mjs) prepares a message with a randomized prefix, the domain `unpaired/reward/v1`, study ID and serial. Cloudflare’s implementation of [RFC 9474](https://www.rfc-editor.org/rfc/rfc9474.html) performs randomized SHA-384 RSA-PSS blinding, signing, finalization and verification.
3. Research validates the invitation and answer format, signs the blinded request, then rechecks eligibility under a SQLite write lock. The response record and blind reply commit together. A retry using the original request, return key and answers can recover the same reply. A competing submission loses access to a second signature, even if two signing operations ran concurrently.
4. The browser removes the blinding and verifies the signature. The ticket contains the study ID, prepared message and final signature. [Treasury](../server/treasury.mjs) verifies the expected study context, checks the claim window, validates the address and checks capacity again under a write lock. A unique constraint on study and hashed serial reserves one payment. An exact retry with the same receipt key and address returns that payment.

This proves possession of a ticket signed for the study. A participant may share a ticket, obtain a second invitation or submit an untruthful response. The issuer controls the signing key and must be trusted to issue tickets fairly. Closing enrollment preserves the original deadlines for earned tickets.

## What happens if a payment is interrupted

| State | Next safe action |
| --- | --- |
| `queued` | The claim has reserved a slot. Review the destination and approve once. |
| `processing` | A durable operation ID guards the wallet call. After a restart, uncertain work goes to review. Testnet preflight can return to failed only if the original marker matches and the wallet has no reservation. |
| `submitted` | Look up the transaction to check for a mined height. |
| `review` | The outcome is uncertain. Reconcile against saved wallet records. Do not issue a replacement. |
| `failed` | The adapter reported a definitive failure. Fix the cause before approving again. |
| `confirmed` | The adapter returned a positive height. Payment is complete for this prototype, regardless of any memo response. |

The [wallet adapter](../server/wallet.mjs) records a testnet spend reservation before calling the [native sender](../tools/taz/src/main.rs). It permits one chain of funding and change notes. The client validates a testnet revision 0 Unified Address with one Orchard receiver and constructs a shielded Ironwood spend on the supported testnet. Receiver type and transaction pool describe different parts of that process. See [operator recovery](testnet.md) for ambiguous results and funding limits.

For the optional exercise, Treasury derives a stable 16-hex-digit phrase from the payment ID using HMAC-SHA256 with a private key. It limits incorrect attempts per receipt and accepts the phrase only after confirmation. The sender can derive the phrase too. A match establishes knowledge of the phrase, with no proof of how someone learned it. The count of confirmations includes people who skip the exercise.

## Trust boundaries and residual risks

- **Shared host.** Separate origins, SQLite files and testnet bearer credentials constrain ordinary application access. A host administrator, malicious build, browser extension or compromised device can connect the two sides. The databases hold readable records and keys. The app restricts local directory access and has no automatic retention schedule. Protect backups and exports.
- **Timing and group size.** Both services know the study. A single participant makes matching trivial. Even larger groups can leak through changing counts, message content, link distribution and claim timing. Shuffle invitations, avoid recording which person took each one, keep titles neutral and consider opening all claims together after enrollment.
- **Links and network.** Passes travel in URL fragments. Browser code reads the required value and sends it in a same-origin POST. History, clipboard, downloads and screenshots can retain it. [HTTP policy](../server/http.mjs) checks host, origin, allowed fields and body size, blocks framing and limits browser connections. It cannot protect an untrusted proxy. The remote light wallet service can observe IP addresses, lookup requests and broadcast timing. Public transaction metadata remains observable.
- **Operational scope.** The loopback server takes an exclusive instance lock. Each database has its own transaction boundary. Power loss during study publication could leave unmatched policy metadata. Back up related files consistently. There is no distributed transaction, sustained load guarantee or automatic chain reorganization monitor.

## Verify and extend

The [application trial](application-evidence.json) records the exact application revision used to send 1,000,000 zats (0.01 TAZ) on testnet, with a 2,000-zat fee. The [earlier native trial](testnet-evidence.json) exercised two local wallet profiles outside the application. The app loads these records at startup and exposes a subset through `/api/evidence`. A reviewer can compare each transaction ID and mined height with a testnet node. The files report local observations of memo decryption and the application’s acknowledgement. They are static records, with no live chain lookup or independent proof of the private data.

Run `npm test` at the root. [Signature tests](../test/tickets.test.mjs) check an RFC vector and modified messages. [Research](../test/research.test.mjs) and [Treasury](../test/treasury.test.mjs) tests race submissions and claims. [Wallet tests](../test/wallet.test.mjs) inject lost responses. [HTTP tests](../test/http.test.mjs) exercise operator boundaries. [The joined service test](../test/journey.test.mjs) searches database files and reports for specific synthetic values. [Browser QA](../qa/README.md) checks traffic on a representative journey. These checks can catch regressions without proving general anonymity.

To add a question type, start with [shared types](../shared/types.ts) and Research validation. Extend the [builder](../src/Builder.tsx), [participant form](../src/Participant.tsx) and [results](../src/Results.tsx). Add malformed input and successful retry tests. Leave the payout policy unchanged. A new question should never need to cross the Treasury boundary.
