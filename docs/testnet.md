# Testnet operator guide

Use a disposable testnet profile for this supervised trial. Keep the data directory and native wallet outside the checkout, on private local storage readable only by the operator. Never supply personal keys, mainnet funds or a real participant's payment details. Only run a wallet executable you built and trust. Access to that executable and its directory gives control of the test funds.

## Prepare the trial

1. Follow the [native wallet instructions](../tools/taz/README.md) to build the Linux `taz` executable, create isolated profiles and obtain a confirmed, unspent Ironwood funding note. Use a dedicated sender for this service. On Windows place the executable and profiles together on a local drive accessible from WSL Ubuntu. The adapter uses Ubuntu's `/usr/bin/prlimit` to disable core dumps. On Linux disable core dumps in the launch shell with `ulimit -c 0`.
2. Keep the default receiver restriction for a trial between your own profiles. Accepting another participant's testnet address requires an intentional opt-in by the wallet operator. Create the file `allow-testnet-receivers` in the wallet directory only for that trial. Use a testnet revision 0 Unified Address with Orchard and optionally Sapling. The signer always selects Orchard. It rejects mainnet, transparent and unknown receivers, unsupported metadata and malformed addresses.
3. Set the following variables in the launching process. Use a secure local secret store for operator tokens. Do not put them in URLs, version control or command history.

| Variable | Value |
| --- | --- |
| `UNPAIRED_MODE` | `testnet` |
| `UNPAIRED_TAZ_DIR` | Absolute path of the directory containing `taz` and the profiles |
| `UNPAIRED_TAZ_FUNDING` | Initial funding transaction ID, 64 lowercase hex characters |
| `UNPAIRED_RESEARCH_TOKEN` | A new random 32-byte secret encoded as base64url without padding |
| `UNPAIRED_TREASURY_TOKEN` | An independently generated secret of the same format |
| `UNPAIRED_DATA_DIR` | Private persistent base directory for the application databases |

4. Start the built app with `npm start`. Research and Treasury default to loopback ports 4331 and 4332. Sign into each operator role separately. Check the network and balance before issuing invitations. The balance is a single note that must also cover fees and change. Each payment uses its reward plus a 2,000-zat fee and must leave at least 1 zat of change, so a cohort of N needs at least N × (reward + 2,000) + 1 zats. Study limits do not reserve funds on chain.
5. Publish a study, invite a tester and redeem an earned ticket at the Treasury origin. Check the destination and amount before approving. Approval can broadcast immediately. Reconcile after mining. One observed confirmation releases the change note for the next payment, so payments go out one at a time even across studies. Keep the original funding ID unchanged across restarts.

Operator tokens stay valid until you restart the service with new values. Logging out only clears the browser's copy, so rotate both tokens by restarting if one may have been copied.

## Back up the stores together

The Treasury database is the only record of which tickets were paid. Stop the service, then copy `treasury.sqlite`, `wallet.sqlite` and `research.sqlite` from the testnet data directory together with the whole native wallet directory, as one set. Restore only the latest set, and restore all of it. Never restore one of these files on its own.

If Treasury starts and finds payments in the wallet store that its own ledger lacks, it refuses to start with this message.

```text
The Treasury database is missing payments the wallet already recorded. Restore the latest Treasury database before starting.
```

This happens when `treasury.sqlite` was deleted or replaced with an older copy while the wallet store survived. Starting anyway would let tickets that were already paid be claimed and paid again. Restore the latest `treasury.sqlite` from the same backup set as the wallet store and start again. Never delete the wallet store or start a fresh Treasury against an existing wallet store to get past this check. If no Treasury backup is recent enough, keep the service stopped and settle the affected payments by hand from the wallet records.

The check cannot help if the Treasury and wallet stores are both lost or both rolled back to the same older point. The network still refuses to spend the same note twice, but a ticket that was already paid could then be paid again from new funds.

## Interrupted payments

Before validating a payment, Treasury saves an approval marker tied to the wallet database and this attempt. The adapter then checks the address, amount and memo against the signer's rules: a well-formed UTF-8 memo of at most 512 bytes with no trailing NUL, or no memo, which is sent as the empty marker. Invalid details fail as safe to retry, before anything is stored. If the approval is withdrawn after the reservation is written but before the signer is called, the adapter releases that exact reservation, because the signer never ran. On restart, an interrupted preflight returns to failed status only if the marker still matches and the wallet has no reservation for the payment. An operator must approve again.

Once the signer has been called, the reservation stays. The native sender has up to 240 seconds to sign and broadcast, and validation, balance and lookup calls have 60 seconds each. A timeout or crash during signing or broadcast leaves the payment in review, never in a state that invites a second attempt. A crash after the reservation but before a signed record exists can require manual review indefinitely. A broadcast the service acknowledged but that is not mined yet stays `submitted` and is never sent again, even if a lookup fails. If a lookup reports failure for a payment whose transaction ID was already recorded, the payment stays in review with that ID. Ambiguous outcomes are never retried automatically. Use Reconcile to check the recorded transaction. If the app lost its transaction ID, the wallet must match the recipient, amount and memo against the signed record before the service can accept a mined result.

A missing record, conflicting details or unavailable chain data can leave review unresolved. Stop approvals and inspect the isolated native wallet and chain with the operator. Never clear the reservation, restore an older database alone, or spend the same funding note through a second process to bypass review. There is no automated replacement or rebroadcast.

Participants redeeming tickets also cause wallet work, because each new destination is validated by the native executable. At most four of these checks run at once. A participant who arrives while four are running gets a temporary “Could not check this destination” reply and can try again with the same ticket. Approvals and reconciliations are not limited this way.

## A stalled broadcast blocks the note chain

The adapter cannot prove offline that a broadcast transaction has expired, and the native sender refuses to sign again from a source note once it has a saved spend. A payment that was acknowledged but never mined therefore holds the single funding chain, and later payments cannot proceed.

Wait long enough before declaring a payment stalled. The app does not show a transaction's expiry height. The two recorded trial transactions expired 119 and 114 blocks after the heights where they were mined, which suggests an expiry about 120 blocks after the tip at the time of signing. Blocks arrived about every 20 to 25 seconds during those trials, but that rate is not guaranteed. A transaction that has not expired can still be mined, so treat these steps as safe only once the chain has moved well beyond that window.

1. When a payment has stayed `submitted` for more than an hour, run `./taz sender tip` from the wallet directory and write down the tip. The payment was signed before this moment, so its expiry is at most about 120 blocks past this tip.
2. Keep the app running but approve nothing else. Wait until `./taz sender tip` reports at least 150 blocks more than the tip you wrote down, then stop the app.
3. From the wallet directory, run `./taz sender lookup` with the payment transaction ID as `{"txid":"..."}` on standard input. A failure means the transaction was not found as mined, which can also mean the light wallet service is unreachable, so repeat it if in doubt.
4. Run `./taz sender balance` with the source transaction ID, meaning the funding or change transaction that payment spent. Expect `"spent":false` at a `tip` at least 150 blocks past the tip you wrote down. If the note shows as spent, the payment was mined, so reconcile instead of continuing.
5. Archive the whole wallet directory and the wallet database together.
6. Fund a fresh note, then restart with a new `UNPAIRED_TAZ_DIR`, a new `UNPAIRED_TAZ_FUNDING` and a new wallet database.

The stalled payment stays in review or submitted, and the participant is paid by hand. A future fix would show the expiry height in the reconcile output and release the reservation only when the note is provably unspent past that height.

## The two recorded trials

Two payments were sent on the Zcash public testnet with disposable profiles owned by the trial operator. The [standalone native wallet trial](testnet-evidence.json) was mined at block 4,756,491, and the [application trial](application-evidence.json), sent through Unpaired itself, was mined at block 4,756,520. Each sent 1,000,000 zats (0.01 TAZ) with a 2,000-zat fee.

Anyone can check the public part with `node tools/verify/chain.mjs --online`, as described in the [public record check](../tools/verify/chain.md). On 2026-12-17 at 20:45 UTC it returned `VERIFIED` for both transactions against `testnet.fastz.cash:443`. Each transaction ID was listed in the compact block at its recorded height and was recomputed from the raw V6 bytes on the NU8 branch, both transactions were fully shielded with two Ironwood actions, both expired after the height where they were mined, and both stated a public fee of 2,000 zats. That check trusts one server and does not verify block headers, consensus rules or proofs.

The amounts, the memo decryption and the application's acknowledgement were observed only by the receiving profile at the time. They are historical records that the public check cannot confirm, because shielded amounts and memos are not public.

## Limits of this test

This is a single-note chain with one outstanding spend at a time. The native client checks the testnet chain and the note's witness against a remote light wallet service. Availability and chain observations depend on that service. The service can observe network metadata, requested transactions and broadcast timing. The app accepts a mined height after one block and does not recheck it, so a chain reorganization would go unnoticed. A shielded payment cannot prevent timing correlation or identification through participant-provided text.

`node tools/verify/check.mjs` runs the local tests, including sandbox isolation, replay, memo rules, amount and fee bounds, released reservations, the restored-ledger refusal, the address check cap and mocked testnet interruptions. These tests perform no network payments. Sandbox receipts start with `sim-` and use local sequence numbers for simulated heights.

## What remains unverified

Since the two recorded trials, the application has been tested only against stand-in signers and an offline copy of the native sender. Real transaction expiry, mempool behaviour, chain reorganizations and a long-running cohort on testnet are untested. The stalled-broadcast thresholds above come from two public transactions, not from a guarantee in the code. A deployed operator binary may differ from the source in this repository.

## Choosing a receiving wallet

A study needs no wallet login. Only Treasury requests a destination, after submission. Use one of the following configurations **before issuing invitations**. The hostname is part of every claim and receipt link. Changing it later can also strand saved browser data.

| Setup | What to do |
| --- | --- |
| Local browser extension | Set `UNPAIRED_TREASURY_LOCALHOST=1` alongside the testnet settings above. Research stays on `127.0.0.1`. Treasury uses `http://localhost:4332` by default. Its server still binds to IPv4 loopback and rejects other Host and Origin values. Do not combine this flag with custom HTTPS origins. |
| Private HTTPS | Use the normal two-origin configuration and allow the extension on the Treasury site only. |
| Local native TAZ | Use numeric loopback defaults or add `--origin http://localhost:4332` to the connector command for extension-enabled Treasury. Open **Use a local TAZ receiver** in Treasury and run the [one-use connector](../tools/taz/README.md#bring-a-receiver-address-to-local-treasury) on the participant's own computer. |
| Other wallets | Paste an eligible shielded testnet receiving address in Treasury. Pasting an address does not connect the wallet or prove ownership. |

For **Noir Wallet V2**, use [the provider guide](https://docs.zknoir.com/noir-sdk-integration/). Select Testnet Mode in Developer Settings, unlock a disposable Zcash account and click **Connect Noir Wallet**. Choose one account. The SDK can return multiple addresses. The client uses the primary shielded address, asks the extension to revoke access immediately and warns if revocation fails. Check the full address in the wallet before using it. No balance query, transaction signature or private key is requested. An installed extension with site access can still observe that site's pages. Use a trusted browser profile. Reusing a receiving address links claims within Treasury.

A prefix check alone does not establish eligibility. The native signer validates the complete address, network, receiver and operator policy at claim time. The operator must explicitly permit external receivers as explained above. Use a testnet revision 0 Unified Address with Orchard alone or Orchard and Sapling together. The [Noir compatibility test](../tools/taz/README.md#noir-wallet-compatibility) checks the receiver selection. Test coins have no monetary value.

**Sandbox** · The default `127.0.0.1:4322` Treasury can request a local receiver check. The separate extension check at `http://localhost:4322/wallet` serves static assets only, with no API access and no claim credential. Noir Wallet 2.3.0 injected on that top-level hostname in Chromium, but did not inject on numeric loopback. An unconfigured extension reached the account selection request. This does not establish a successful authorized extension payout. The historical transfer used the native receiver.
