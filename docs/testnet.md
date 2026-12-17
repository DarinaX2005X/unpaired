# Testnet operator guide

Use a disposable testnet profile for this supervised trial. Keep the data directory and native wallet outside the checkout, on private local storage readable only by the operator. Never supply personal keys, mainnet funds or a real participant's payment details. Only run a wallet executable you built and trust. Access to that executable and its directory gives control of the test funds.

## Prepare the trial

1. Follow the [native wallet instructions](../tools/taz/README.md) to build the Linux `taz` executable, create isolated profiles and obtain a confirmed, unspent Ironwood funding note. Use a dedicated sender for this service. On Windows place the executable and profiles together on a local drive accessible from WSL Ubuntu. The adapter uses Ubuntu's `/usr/bin/prlimit` to disable core dumps. On Linux disable core dumps in the launch shell with `ulimit -c 0`.
2. Keep the default receiver restriction for a trial between your own profiles. Accepting another participant's testnet address requires an intentional opt-in by the wallet operator. Create the file `allow-testnet-receivers` in the wallet directory only for that trial. The supported address is a testnet revision 0 Unified Address with a single Orchard receiver. Validation decodes the complete address. Mainnet, transparent, mixed and unsupported destinations are rejected.
3. Set the following variables in the launching process. Use a secure local secret store for operator tokens. Do not put them in URLs, version control or command history.

| Variable | Value |
| --- | --- |
| `UNPAIRED_MODE` | `testnet` |
| `UNPAIRED_TAZ_DIR` | Absolute path of the directory containing `taz` and the profiles |
| `UNPAIRED_TAZ_FUNDING` | Initial funding transaction ID, 64 lowercase hex characters |
| `UNPAIRED_RESEARCH_TOKEN` | A new random 32-byte secret encoded as base64url without padding |
| `UNPAIRED_TREASURY_TOKEN` | An independently generated secret of the same format |
| `UNPAIRED_DATA_DIR` | Private persistent base directory for the application databases |

4. Start the built app with `npm start`. Research and Treasury default to loopback ports 4331 and 4332. Sign into each operator role separately. Check the network and balance before issuing invitations. The balance represents a single note, including funds needed for fees and change. Plan for the whole cohort and outstanding claims. Study limits do not reserve funds on chain.
5. Publish a study, invite a tester and redeem an earned ticket at the Treasury origin. Check the destination and amount before approving. Approval can broadcast immediately. Reconcile after mining. One observed confirmation releases the change note for the next payment. Keep the original funding ID unchanged across restarts.

## Interrupted payments

Before validating a payment, Treasury saves an approval marker tied to the wallet database and this attempt. The adapter then checks the address, amount and memo against the signer's rules: a well-formed UTF-8 memo of at most 512 bytes with no trailing NUL, or no memo, which is sent as the empty marker. Invalid details fail as safe to retry, before anything is stored. If the approval is withdrawn after the reservation is written but before the signer is called, the adapter releases that exact reservation, because the signer never ran. On restart, an interrupted preflight returns to failed status only if the marker still matches and the wallet has no reservation for the payment. An operator must approve again.

Once the signer has been called, the reservation stays. A crash after reservation but before a signed record exists can require manual review indefinitely. A timeout during signing or broadcast leaves a payment under review. A broadcast the service acknowledged but that is not mined yet stays `submitted` and is never sent again, even if a lookup fails. Ambiguous outcomes are never retried automatically. Keep the app databases and native sender records together. Use Reconcile to check the recorded transaction. If the app lost its transaction ID, the wallet must match the recipient, amount and memo against the signed record before the service can accept a mined result.

A missing record, conflicting details or unavailable chain data can leave review unresolved. Stop approvals and inspect the isolated native wallet and chain with the operator. Never clear the reservation, restore an older database alone, or spend the same funding note through a second process to bypass review. There is no automated replacement or rebroadcast.

## A stalled broadcast blocks the note chain

The adapter cannot prove offline that a broadcast transaction has expired, and the native sender refuses to sign again from a source note once it has a saved spend. A payment that was acknowledged but never mined therefore holds the single funding chain, and later payments cannot proceed. Treat a payment as stalled if it has stayed `submitted` for more than about 40 blocks, roughly 50 minutes. Then:

1. Stop the app.
2. From the wallet directory, run `./taz sender lookup` with the payment transaction ID as `{"txid":"..."}` on standard input. A failure means the transaction was not mined.
3. Run `./taz sender balance` with the source transaction ID, meaning the funding or change transaction that payment spent. Expect `"spent":false` at a `tip` well past the attempt height plus 40 blocks. If the note shows as spent, the payment was mined, so reconcile instead of continuing.
4. Archive the whole wallet directory and the wallet database together.
5. Fund a fresh note, then restart with a new `UNPAIRED_TAZ_DIR`, a new `UNPAIRED_TAZ_FUNDING` and a new wallet database.

The stalled payment stays in review or submitted, and the participant is paid by hand. A future fix would show the expiry height in the reconcile output and release the reservation only when the note is provably unspent past that height.

## Limits of this test

This is a single-note chain with one outstanding spend at a time. The native client checks the testnet chain and the note's witness against a remote lightwallet service. Availability and chain observations depend on that service. The service can observe network metadata, requested transactions and broadcast timing. The app records a mined height and does not continuously recheck subsequent reorganizations. A shielded payment cannot prevent timing correlation or identification through participant-provided text.

Run `node --test test/wallet.test.mjs test/boundary.test.mjs` to check sandbox isolation, replay, memo gating, the memo and amount rules, released reservations and mocked testnet interruption handling. These tests perform no network payments. Sandbox receipts start with `sim-` and use local sequence numbers for simulated heights.
