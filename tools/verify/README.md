# Local verification

## One command

From the repository root, after `npm ci`:

```
node tools/verify/check.mjs
```

This runs the project's existing checks one after another and prints what they establish. It needs Node 22.15 or newer and the installed dependencies, and nothing else: no wallet, no credentials, no external service, no real funds and no network access beyond loopback. The default run takes about a minute on a laptop.

Every suite ends with one of four statuses and a one-line reason. `PASS` means the child process exited cleanly and printed the summary it should, with no failed test or step. `FAIL` means a test, step or check failed, the child printed no readable summary, or it did not finish in time. `UNAVAILABLE` means the suite could not run on this machine, for example because `npm ci` has not been run or no Rust toolchain was found; the reason says what is missing. `SKIPPED` means the suite was not selected. Nothing is reported as passing without a completed run.

| Suite | Runs | Default |
| --- | --- | --- |
| `unit` | `node --test test/*.test.mjs` (the same files as `npm test`); the TAP counters decide the status | yes |
| `experiment` | `node tools/verify/experiment.mjs`, described below | yes |
| `chain-offline` | `node tools/verify/chain.mjs`, the offline check of the two evidence files (see [chain.md](chain.md)) | yes |
| `reliability` | `node tools/verify/reliability.mjs`, described below (one to two minutes) | no |
| `rust` | `cargo test --release --offline --locked` in `tools/taz` | no |

| Option | Effect |
| --- | --- |
| `--reliability` | Also run the reliability suite. |
| `--cohort N` | Run the reliability suite with a cohort of N participants (6 to 100). |
| `--rust` | Also run the Rust tests. |
| `--all` | Run every suite. |
| `--only a,b` | Run only the named suites, for example `--only unit,chain-offline`. |
| `--wsl-distro NAME` | On Windows, the WSL distribution for the Rust tests. Without it WSL's default distribution is used. |
| `--rust-env FILE` | A POSIX shell file sourced before `cargo`, for example to set `PATH`, `CARGO_HOME`, `RUSTUP_HOME`, `CARGO_TARGET_DIR` or `CC`. |
| `--help` | Show the options. |

| Exit code | Meaning |
| --- | --- |
| 0 | Every selected suite passed. |
| 1 | At least one selected suite failed. |
| 2 | No suite failed, but at least one selected suite was `UNAVAILABLE` (or did not run). |
| 3 | Usage error; nothing was run. |
| 130 | Interrupted with Ctrl+C. |

The live chain check is not part of this command, because it contacts a public server. The summary prints it as a separate command: `node tools/verify/chain.mjs --online`.

### Historical sample output

This Windows run predates the two-round experiment. The current steps and assertions are described [below](#verification-experiment). Durations and counts change across revisions.

```
Unpaired local verification (no wallet, credentials, external service or real funds)
Suites: unit, experiment, chain-offline   (also available: reliability, rust; see --help)

RUN          unit           node --test test/*.test.mjs
PASS         unit           103 of 103 tests passed  30.3 s
RUN          experiment     node tools/verify/experiment.mjs
PASS         experiment     17 of 17 steps passed  32.4 s
RUN          chain-offline  node tools/verify/chain.mjs
PASS         chain-offline  the two evidence files are consistent (8 of 8 checks); the chain was not queried  0.2 s

Result
  PASS         unit           103 of 103 tests passed  30.3 s
  PASS         experiment     17 of 17 steps passed  32.4 s
  PASS         chain-offline  the two evidence files are consistent (8 of 8 checks); the chain was not queried  0.2 s
  SKIPPED      reliability    not selected; add --reliability or --cohort N
  SKIPPED      rust           not selected; add --rust

1. Checked here on this machine (local behaviour)
  - The Node test suite (18 files in test/) passed: 103 of 103 tests passed. It covers the server roles and HTTP boundary, blind tickets, publication and drafts, payments and the wallet adapter with stand-in signers, durability and migration, and the evidence-file checker with a stand-in verifier.
  - One complete sandbox study over HTTP (17 of 17 steps passed): Research and Treasury stay on separate origins, reused invitations and tickets are refused, exactly two rewards are paid, and neither export nor stored file holds the other side's values.
  - The two evidence files are consistent with each other and with the verifier (network, NU8 branch, endpoint, transaction ID format, heights). This reads files only; it says nothing about the chain.
  Machine-specific: Windows_NT 10.0.19045 x64, Node 22.23.5, 16 logical CPUs (12th Gen Intel(R) Core(TM) i7-1260P), 32 GB memory. Durations: unit 30.3 s, experiment 32.4 s, chain-offline 0.2 s; total 62.9 s. They vary between machines and runs and are never part of pass or fail.

2. Checkable against a public node (opt-in, not run by this command)
  Command: node tools/verify/chain.mjs --online   (on Windows add --distro NAME; it needs the taz binary, see tools/verify/chain.md)
  It asks the public lightwalletd service testnet.fastz.cash:443 whether each recorded block lists the recorded transaction, at the recorded height,
  and recomputes both transaction IDs from the public bytes (NU8 branch, fully shielded shape, expiry, public fee). It trusts that one server.
  Last recorded live result in tools/verify/chain.md: VERIFIED (exit code 0) on 2026-12-17 at 20:45 UTC against testnet.fastz.cash:443. That is a record of an earlier run; this command did not repeat it.

3. Observed only by the controlled receiver (cannot be checked publicly)
  These are historical observations from two disposable testnet profiles owned by the trial operator, quoted from the evidence files.
  Shielded amounts, memo decryption and acknowledgement are not public, so neither this command nor the live check can confirm them.
  Standalone native wallet trial, independent of the study application (docs/testnet-evidence.json):
    recorded payment 1000000 zats, receiver memo matched: yes, memo digest recorded: yes
  Application trial (docs/application-evidence.json):
    recorded payment 1000000 zats, receiver memo matched: yes, acknowledged in the app: yes

Not verified by any of the above
  - cryptographic unlinkability (it rests on the RFC 9474 blind signature scheme; the checks only show that known values do not cross sides)
  - correlation through metadata, timing or free text
  - a dishonest or compromised lightwalletd server
  - consensus rules, proof-of-work, zero-knowledge proofs and signatures
  - real wallet expiry and mempool behaviour beyond the two recorded payments
  - a study with real participants, and an independent security audit

Exit code 0: every selected suite passed (3 passed, 0 failed, 0 unavailable, 0 not run).
```

When a suite fails, the runner prints a short excerpt of that suite's output under its status line. The excerpt is masked: long token-like values, query and fragment values and shielded addresses are replaced with `[redacted]`. Output of passing suites is never echoed.

### Reading the summary

The summary separates three kinds of evidence, because they rest on different things.

1. **Checked here on this machine.** Only suites that passed in this run are listed, each with what it establishes about local behaviour. The operating system, Node version, CPU and memory are printed with the durations, because timings depend on the machine and are never part of pass or fail.
2. **Checkable against a public node.** The two testnet transactions can be checked by anyone with `node tools/verify/chain.mjs --online`. The runner does not run it; it prints the command, what it checks and the last live result recorded in [chain.md](chain.md), with its date, as a record of an earlier run.
3. **Observed only by the controlled receiver.** Shielded amounts, memo decryption and the acknowledgement in the app were seen by two disposable testnet profiles owned by the trial operator. They are read from `docs/testnet-evidence.json` and `docs/application-evidence.json` and shown as historical observations. Neither this command nor the live check can confirm them.

A last block lists what none of these establish: cryptographic unlinkability, correlation through metadata, timing or text, a dishonest lightwalletd server, consensus and proofs, real wallet expiry and mempool behaviour, a study with real participants and an independent audit.

### Rust tests

`taz` is a Linux program. On Linux or macOS the runner looks for `cargo` on `PATH` and in `~/.cargo/bin`. On Windows it runs `cargo` inside WSL and converts the checkout path to `/mnt/c/...`. If it finds no `cargo`, or the locked crates or a C compiler are missing, the suite is `UNAVAILABLE` with the reason, never `PASS` and never `FAIL`. A build error or a failing test is `FAIL`.

The tests run with `--offline --locked`, so the crates must already be in the cargo cache. Fetch them once with network access by running `cargo fetch --locked` in `tools/taz`. When the toolchain is not on the default `PATH`, describe it in a small shell file and pass it with `--rust-env`:

```sh
# rust-env.sh, sourced inside Linux or WSL before cargo runs
export RUSTUP_HOME=/path/to/rustup CARGO_HOME=/path/to/cargo
export PATH=$CARGO_HOME/bin:$PATH
export CARGO_TARGET_DIR=$HOME/taz-target    # keeps build output out of the checkout
```

```
node tools/verify/check.mjs --only rust --wsl-distro Ubuntu --rust-env C:\path\to\rust-env.sh
```

Without `CARGO_TARGET_DIR`, cargo writes to `tools/taz/target`, which Git ignores.

### What the runner touches

Each child process gets a fresh temporary folder through `TEMP`, `TMP` and `TMPDIR`, and the runner removes that folder at the end. Variables starting with `UNPAIRED_` are not passed on, so the sandbox scripts cannot be pointed at another mode. The runner itself writes nothing to `data/`, `dist/` or `node_modules/`, and it never contacts the ports 4321 and 4322 of a running demo. On Ctrl+C it gives the running suite up to 15 seconds to stop its own server and remove its own folder, then stops it; a second Ctrl+C stops it at once. `test/check.test.mjs` covers the option parsing, output parsing, status aggregation and exit codes without starting a process.

## Verification experiment

This script runs two linked rounds against the real Unpaired server and checks which information crosses between Research and Treasury. All participants and funds are synthetic.

The sandbox grants local operator access. Run `node --test test/roles.test.mjs` to check authorization separately. That suite exercises the testnet HTTP access controls on loopback with a stand-in wallet. It checks each operator endpoint with the correct credential, the other role’s credential and missing or malformed credentials.

### Run it

From the repository root, after `npm ci`:

```
node tools/verify/experiment.mjs
```

It needs Node 22.15 or newer and no network access beyond loopback. A run takes about half a minute, most of it the server creating its signed sandbox examples on startup.

### What it does

The script creates a temporary data folder, starts `server/start.mjs` in sandbox mode on two free loopback ports (never 4321 or 4322, so a running copy of the app is not disturbed), and then talks to it only over HTTP with the same requests and headers the browser sends.

1. A researcher publishes a study with two invitations and a fixed reward. A third invitation is refused because the study is full.
2. Two participants answer. One is very negative, the other positive. Each browser blinds a reward ticket with the same RFC 9474 library the app uses (`shared/tickets.mjs`), gets it signed during submission and unblinds it locally. Each also keeps a separate random conversation pass.
3. Reusing an invitation is refused, both on entry and on a second submission with new answers or a new ticket request. An exact retry after a crash returns the same signature instead of a new one.
4. The researcher asks the negative participant a follow-up question, which that participant reads and answers with their conversation pass. The other participant sends an unprompted message. Neither can see the other's conversation, and the invitation code does not open a conversation.
5. The researcher saves a finding with a quote from the original answer and a count of participants who chose an incorrect option. The Research workspace retains the source thread. The export includes the quoted words without the thread ID.
6. The team sends a change and an optional question. The participant sees the original answer alongside the clarification and change, declines the question and retries the decline. Enrollment closes and both tickets remain valid.
7. Both participants redeem tickets in reverse order of submission, each with a fresh sandbox destination and receipt key. Repeated claims fail while exact retries return the original payment. The Treasury approves and confirms exactly two payments, and the wallet balance drops by two rewards. A conversation pass cannot access a receipt or stand in for a reward ticket. A receipt key cannot read the conversation.
8. A second round tests the revised wording. The server refuses to check a counted finding with no later answers. A fresh participant submits and keeps a valid ticket unclaimed. The researcher records a judgment and checks the comparison. One of two selected the incorrect option in round one and zero of one did in round two. These are different groups, with no evidence of individual learning.
9. The script checks both rounds’ `report` and `finance` exports against exact expected objects, including nested metrics, the later check, study terms, aggregates, masked addresses and payments. It scans for misplaced values in both exports, operator views, comparison data and receipts. Sensitive values include answers, invitation codes, thread identifiers, messages, finding text, round notes, blind requests and replies, ticket serials, receipt keys, destinations, transaction IDs and hashes.
10. It plants 16 deliberate mistakes in deep copies, including extra fields on the metric, measure, check, saved decision evidence and round, a source thread ID in a quote, a destination in a finding and an optional question in a payment. Each must trip the intended detector. The original exports must still pass.
11. It checks the temporary SQLite files for the same misplaced values.

The script then stops only the server it started and deletes only its own temporary folder, also when a step fails.

### Expected output

Each step prints `PASS` or `FAIL` with its name and duration. The last line is a summary, and the exit code is 0 only when every step passes.

```
Unpaired verification experiment (sandbox, synthetic data)
PASS  start sandbox server on fresh loopback ports  (ports avoid 4321 and 4322)  25078 ms
PASS  two separate origins with separate roles  115 ms
...
PASS  auditor rejects tainted in-memory copies  (16 of 16 caught)  5 ms
PASS  stored files keep the roles apart  100 ms
PASSED  22 passed, 0 failed in 34.0 s
```

The output never shows invitation links, answers, tokens, wallet destinations or which payment belongs to which participant. Failure messages name the check and the HTTP status, and any secret value is replaced with `[redacted]`.

### Limits

This is a functional check of one run, not a proof.

- It cannot establish cryptographic unlinkability. It only shows that the values it knows about do not cross between the two sides in this run. The unlinkability itself rests on the blind signature scheme.
- It does not protect against correlation through metadata, timing or text. If a participant redeems right after submitting, writes something identifying in their feedback, or uses the same network address on both sides, the two records can still be matched by someone who sees both.
- It searches for exact values. A leak in a different encoding, or of information it does not know to look for, would not be caught.
- It runs the sandbox wallet only. It does not replace the real Zcash testnet evidence described in `docs/testnet.md`.

## Reliability run

This script checks that rewards are paid exactly once when many claims arrive at the same moment and when the server stops in the middle of work. It uses the same two-origin sandbox server, the same HTTP requests as the browser and genuine RFC 9474 blind tickets. `node tools/verify/check.mjs --reliability` runs it as part of the one command above.

### Run it

```
node tools/verify/reliability.mjs
node tools/verify/reliability.mjs --cohort 40 --burst 30
```

The cohort defaults to 24 participants and can be set from 6 to 100. The burst defaults to 20 simultaneous claims of one ticket and can be set from 2 to 50. The limits keep the run on one machine. With the defaults a run takes one to two minutes, mostly server startup and blind signing. It is not part of `npm test`; `test/reliability.test.mjs` only covers the invariant functions.

The script refuses to run when `UNPAIRED_MODE` is set to anything other than `sandbox`, refuses options that name a host, URL, port, mode or wallet, and its HTTP client accepts only plain HTTP on a loopback address and refuses ports 4321 and 4322, which belong to a running demo. It only uses destinations issued by the sandbox wallet.

### What it does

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

### Sample output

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

### Limits

- It uses the simulated sandbox wallet, not the native testnet wallet. The testnet signer, its preflight marker and chain lookups are covered by unit tests and by the evidence in `docs/testnet.md`, not by this run.
- It runs on one machine against one server process. SQLite serialises writes inside that process, so the run shows that the application logic holds under concurrent requests and restarts. It says nothing about several server processes sharing one database, which the server refuses with its instance lock.
- The number of requests that are in flight at a kill depends on timing. In practice the kill lands between requests rather than inside a payment, which is why the two crash windows inside a payment are written into the stopped ledger instead of hoping a kill hits them.
- On Windows, Node terminates a child immediately for SIGTERM, so there every stop is a hard stop. On Linux and macOS the SIGTERM stop runs the server's normal shutdown.
- It is a check of a modest cohort, not a load test, and its timings are not a performance claim.

## Public transaction check

The offline and live checks of the two public testnet transactions are described in [chain.md](chain.md).
