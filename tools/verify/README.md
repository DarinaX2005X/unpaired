# Verification experiment

This script runs one complete study against the real Unpaired server and checks that the Research and Treasury sides stay apart. It uses synthetic data only and leaves the rest of the checkout alone.

## Run it

From the repository root, after `npm install`:

```
node tools/verify/experiment.mjs
```

It needs Node 22.15 or newer and no network access beyond loopback. A run takes about 20 seconds, most of it the server creating its signed sandbox examples on startup.

## What it does

The script creates a temporary data folder, starts `server/start.mjs` in sandbox mode on two free loopback ports (never 4321 or 4322, so a running copy of the app is not disturbed), and then talks to it only over HTTP with the same requests and headers the browser sends.

1. A researcher publishes a study with two invitations and a fixed reward. A third invitation is refused because the study is full.
2. Two participants answer. One is very negative, the other positive. Each browser blinds a reward ticket with the same RFC 9474 library the app uses (`shared/tickets.mjs`), gets it signed during submission and unblinds it locally. Each also keeps a separate random conversation pass.
3. Reusing an invitation is refused, both on entry and on a second submission with new answers or a new ticket request. An exact retry after a crash returns the same signature instead of a new one.
4. The researcher asks the negative participant a follow-up question, which that participant reads and answers with their conversation pass. The other participant sends an unprompted message. Neither can see the other's conversation, and the invitation code does not open a conversation.
5. Enrollment closes, and both tickets still inspect as valid.
6. The tickets are redeemed at the Treasury in reverse order of submission, each to a fresh sandbox wallet with a fresh receipt key. Redeeming a ticket a second time is refused.
7. The Treasury approves and confirms both payments. The script checks that there are exactly two payouts of the fixed amount and that the sandbox wallet balance dropped by exactly two rewards.
8. It audits the Research export (`report`) and the Treasury export (`finance`). Each must contain the expected fields and values, and none of the other side's values. The Research side is checked for ticket messages, signatures and serials, receipt keys, wallet destinations (full and masked), payment ids and transaction ids. The Treasury side is checked for answers, invitation codes and their hashes, conversation passes and their hashes, thread ids, follow-up messages, blinded requests and blind signatures. Field names are checked too, so a new `amount` field on a response or a `returnKey` field on a payment would fail.
9. To show the audit is not blind, it adds a leak to deep copies of both exports (an answer marker, a conversation pass field, a wallet destination inside feedback, a per-response amount) and requires the audit to reject every one. The real exports and the app are never changed.
10. Finally it scans the temporary database files the same way, so that the Research store holds nothing from the Treasury and the Treasury and wallet stores hold nothing from Research.

The script then stops only the server it started and deletes only its own temporary folder, also when a step fails.

## Expected output

Each step prints `PASS` or `FAIL` with its name and duration. The last line is a summary, and the exit code is 0 only when every step passes.

```
Unpaired verification experiment (sandbox, synthetic data)
PASS  start sandbox server on fresh loopback ports  (ports avoid 4321 and 4322)  17605 ms
PASS  two separate origins with separate roles  147 ms
...
PASS  auditor rejects tainted in-memory copies  (4 of 4 caught)  1 ms
PASS  stored files keep the roles apart  71 ms
PASSED  17 passed, 0 failed in 20.8 s
```

The output never shows invitation links, answers, tokens, wallet destinations or which payment belongs to which participant. Failure messages name the check and the HTTP status, and any secret value is replaced with `[redacted]`.

## Limits

This is a functional check of one run, not a proof.

- It cannot establish cryptographic unlinkability. It only shows that the values it knows about do not cross between the two sides in this run. The unlinkability itself rests on the blind signature scheme.
- It does not protect against correlation through metadata, timing or text. If a participant redeems right after submitting, writes something identifying in their feedback, or uses the same network address on both sides, the two records can still be matched by someone who sees both.
- It searches for exact values. A leak in a different encoding, or of information it does not know to look for, would not be caught.
- It runs the sandbox wallet only. It does not replace the real Zcash testnet evidence described in `docs/testnet.md`.

# Reliability run

This script checks that rewards are paid exactly once when many claims arrive at the same moment and when the server stops in the middle of work. It uses the same two-origin sandbox server, the same HTTP requests as the browser and genuine RFC 9474 blind tickets.

## Run it

```
node tools/verify/reliability.mjs
node tools/verify/reliability.mjs --cohort 40 --burst 30
```

The cohort defaults to 24 participants and can be set from 6 to 100. The burst defaults to 20 simultaneous claims of one ticket and can be set from 2 to 50. The limits keep the run on one machine. With the defaults a run takes one to two minutes, mostly server startup and blind signing. It is not part of `npm test`; `test/reliability.test.mjs` only covers the invariant functions.

The script refuses to run when `UNPAIRED_MODE` is set to anything other than `sandbox`, refuses options that name a host, URL, port, mode or wallet, and its HTTP client accepts only plain HTTP on a loopback address and refuses ports 4321 and 4322, which belong to a running demo. It only uses destinations issued by the sandbox wallet.

## What it does

1. It starts its own sandbox server in a temporary folder on two free loopback ports, publishes one study with a capacity equal to the cohort and a fixed reward, and invites the cohort. Each participant submits an answer, blinds a ticket, gets it signed and unblinds it locally.
2. In a first burst, 20 requests claim one ticket at the same time. They come from seven claim variants: exact retries, the same receipt key with a new destination, the same destination with a new receipt key, and unrelated claims. At the same moment, two other tickets race with one shared receipt key, and about half of the remaining tickets are claimed once each. Exactly one variant of the contested ticket must win, every reply for it must name the same payment, the other variants must be refused as used and must leave no usable receipt, and the shared receipt key must be admitted once.
3. A second burst repeats this for another contested ticket and the rest of the cohort. After a quarter of the replies arrive, the script kills the server with SIGKILL. It restarts the server on the same data folder and ports and retries every claim that got no reply with exactly the same body. Each claim must end with one outcome: the payment of its ticket or a refusal.
4. It approves one payment on its own, then sends two simultaneous approvals for each other payment and kills the server again after a quarter of the replies. After a restart it reconciles through the normal `approve` and `reconcile` operator calls until every payment confirms.
5. It stops the server with SIGTERM and writes two crash windows into the stopped ledger. A hard kill cannot reliably land on them, because the sandbox wallet answers within the same event loop turn. In the first, the wallet already recorded the transfer but the ledger update was lost. In the second, the ledger recorded the intent to pay but the wallet was never called. After a restart both payments must be held for review and cannot be approved. Reconciliation must confirm the first with its original transfer and mark the second as safe to retry, which then pays once.
6. After each stage it checks the ledger through the operator API, and at the end it reads the stopped database files directly.

The invariants are:

- every payment comes from one accepted claim, no ticket has two payments, and no payment is shared between tickets;
- the committed budget (capacity times reward) equals the paid, reserved and remaining amounts, and the fund counters match the ledger;
- the sandbox balance dropped by exactly the number of sent payments times the reward;
- in the stored files each ticket serial and each receipt appears once, every confirmed payment matches exactly one wallet transfer by amount, destination, transaction id and height, and no wallet transfer lacks a ledger payment;
- nothing is left in processing after a restart, and reconciling everything a second time changes nothing.

The exit code is 0 only when every invariant holds. Timings are printed for information and never decide pass or fail. The output never shows invitation codes, answers, tokens, receipt keys, destinations, payment ids or which payment belongs to which participant, and failure messages give counts instead of values. The script stops only the server it started and deletes only its own temporary folder, also when a step fails.

## Sample output

The timings below come from one Windows laptop running other work at the same time. They will differ on another machine and from run to run.

```
Unpaired reliability run (sandbox wallet, synthetic cohort of 24, burst of 20)
PASS  start sandbox server on fresh loopback ports  (sandbox mode on 127.0.0.1, ports avoid 4321 and 4322)  20686 ms
PASS  researcher publishes a study for 24 participants  446 ms
PASS  cohort submits and unblinds 24 real tickets  (blind signatures issued by the server, unblinded locally)  49647 ms
PASS  burst: 20 simultaneous claims of one ticket alongside the other claims  (contested ticket: 1 of 7 claim variants accepted with 3 identical replies, 17 refused as used; shared receipt key admitted once; other tickets reserved once each: 10)  330 ms
PASS  ledger after the first burst: no escaped duplicates, nothing paid yet  (13 reservations, 3250000 reserved, 2750000 remaining)  13 ms
PASS  hard kill during a second burst of claims  (SIGKILL after 7 of 30 replies; requests without a reply: 22)  163 ms
PASS  restart on the same data store  (same ports)  763 ms
PASS  lost claims retried exactly; every claim resolves to one outcome  (committed before the kill without a reply: 0; retried 22, of which 11 accepted and 11 refused as used)  260 ms
PASS  ledger after restart: one reservation per ticket, nothing paid  (24 of 24 tickets reserved exactly once)  9 ms
PASS  duplicate concurrent approvals with a hard kill midway  (SIGKILL after 11 of 44 approval replies; approvals without a reply: 33)  176 ms
PASS  restart and reconcile through the API until every approved payment confirms  (same ports; after restart 6 submitted and 16 queued; submitted without a reply: 0; 22 confirmed)  1685 ms
PASS  stop with SIGTERM and write two crash windows into the stopped ledger  (wallet sent but ledger not updated; intent recorded but wallet never called)  38 ms
PASS  restart puts both in review; reconciliation pays each exactly once  (same ports; sent one confirmed with its original transfer, unsent one failed safely and paid on retry)  1149 ms
PASS  budget conserved; sandbox balance moved exactly paid count times reward  (24 × 250000 = 6000000 paid of 6000000 committed)  18 ms
PASS  stored ledger and wallet agree row for row  (24 serials, 24 receipts, 24 wallet transfers, none orphaned)  28 ms
PASSED  15 passed, 0 failed in 75.4 s

Invariants
  tickets earned 24, payments 24, escaped duplicates 0
  contested claims 40 across 2 tickets, 1 accepted claim per ticket
  budget 6000000 committed = 6000000 paid + 0 reserved + 0 remaining
  sandbox balance drop 6000000 = 24 × 250000
  restarts 3 (hard kill during claims, hard kill during approvals, SIGTERM); on Windows Node delivers SIGTERM to a child as immediate termination

Timings on this machine (informational, never part of pass or fail)
  first start, including signed sandbox examples  20686 ms
  ticket issuance, mean per participant at 6 in parallel  2068 ms
  first claim burst, 32 concurrent requests  206 ms
  restart after hard kill during claims  763 ms
  restart after hard kill during approvals  882 ms
  reconciliation of 22 payments, 2 API rounds  784 ms
  restart after SIGTERM  928 ms
```

## Limits

- It uses the simulated sandbox wallet, not the native testnet wallet. The testnet signer, its preflight marker and chain lookups are covered by unit tests and by the evidence in `docs/testnet.md`, not by this run.
- It runs on one machine against one server process. SQLite serialises writes inside that process, so the run shows that the application logic holds under concurrent requests and restarts. It says nothing about several server processes sharing one database, which the server refuses with its instance lock.
- The number of requests that are in flight at a kill depends on timing. In practice the kill lands between requests rather than inside a payment, which is why the two crash windows inside a payment are written into the stopped ledger instead of hoping a kill hits them.
- On Windows, Node terminates a child immediately for SIGTERM, so there every stop is a hard stop. On Linux and macOS the SIGTERM stop runs the server's normal shutdown.
- It is a check of a modest cohort, not a load test, and its timings are not a performance claim.

Public transaction check: see chain.md
