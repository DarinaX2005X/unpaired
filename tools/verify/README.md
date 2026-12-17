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
