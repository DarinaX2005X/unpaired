# TAZ · supervised Zcash testnet payments

This Linux CLI spends one recent Ironwood note at a time. It accepts a testnet revision 0 Unified Address with one Orchard receiver and optionally one Sapling receiver. Ironwood uses that receiver for a version 3 note. A transparent receiver, a missing Orchard receiver, mainnet, unrecognized metadata or an unsupported address fails validation. The default destination is the locally initialized receiver. See the [operator guide](../../docs/testnet.md) for application integration and the [standalone evidence](../../docs/testnet-evidence.json) for the first payment.

## Build and initialize

Use Linux or WSL Ubuntu with a current Rust stable toolchain, Cargo, a C compiler, a linker and ordinary build utilities. The trial used rustc 1.100.1. Build from this directory. The offline tests construct and sign a synthetic Ironwood payment, decrypt it with a second key and check the change without persisting a profile or contacting the network. The first build fetches the locked crates including the bundled proving parameters. No running node or personal wallet is needed.

```sh
cargo test --locked --release
cargo build --locked --release
umask 077
ulimit -c 0
wallet_dir=$(mktemp -d)
install -m 700 target/release/taz "$wallet_dir/taz"
cd "$wallet_dir"
./taz sender init
./taz receiver init
./taz sender tip
```

The temporary directory works for a short Linux trial. For an application restart test, substitute a new private, persistent directory outside any repository. On Windows use a local folder accessible to both Windows and WSL Ubuntu. Restrict its NTFS ACL to the current operator **before** initialization. Linux permissions alone may have no effect on mounted Windows drives. Keep both profiles and their records intact throughout the trial. Each spending key is randomly generated locally and stored **unencrypted**. Never import real funds or reuse these profiles. Treat the shared host, its administrator and the operator as trusted.

## Bring a receiver address to local Treasury

This optional step works on the participant’s own computer with an existing TAZ receiver. Use a trusted copy of `./taz` in a private wallet directory. Pairing needs neither a sender profile nor a network connection. It reads the local address once with `./taz receiver address`. It cannot create a wallet, sign a payment or check a balance. Keep wallet files out of the repository.

In a private terminal without logging, use Node 22.15 or later. On Linux or inside Ubuntu on WSL, run from the directory containing `taz` and `receiver/`.

```sh
cd /path/to/private-wallet
node /path/to/unpaired/tools/taz/connect.mjs
```

Alternatively, run Windows Node from the web repository root. The helper runs the same single read through `wsl.exe` in the Ubuntu distribution. Supply the absolute Linux directory of the wallet. Without `--wsl-dir` it uses the current directory, which must then be the trusted wallet directory.

```powershell
node tools/taz/connect.mjs --wsl-dir /home/me/private-wallet
```

1. In the same computer’s browser, open the reward in local testnet Treasury at `http://127.0.0.1:4332`. For a testnet Treasury configured with `UNPAIRED_TREASURY_LOCALHOST=1`, append `--origin http://localhost:4332` instead. For a sandbox address check only, append `--origin http://127.0.0.1:4322` to the command and use that origin. Sandbox claims still use simulated destinations.
2. Enter the eight digits from the terminal in Treasury. Always compare the **entire** returned address with the terminal before using it. Stop if anything differs. The same receiver profile returns the same address each time, so reusing it can link claims in Treasury.
3. The helper stops after one successful response, five code attempts or three minutes. Press Ctrl+C to stop sooner. After an interruption, run the command again to get a new code. If the browser cannot reach loopback in WSL, use Windows Node as above or copy the address manually.

The listener binds only to `127.0.0.1:4387`. It accepts a JSON POST to `/receive` from the single selected Treasury origin and returns only the public testnet address. It refuses cookies and authorization headers. Never forward the port or use this on a shared host. Browser origin checks do not authenticate local programs. A compromised computer or Treasury page could see or substitute an address. Keep the code private and clear terminal scrollback when done. A successful handoff says nothing about funding, operator policy or payment confirmation.

## Fund one note

Use the [testnet faucet](https://faucet.testnet.valargroup.dev/) once with the address printed by `./taz sender address`. Follow its limits and wait for a mined transaction. The [testnet service guide](https://zakura.com/bonsai-testnet/) describes the queue and network. A claim ID differs from the 64-character transaction ID. Enter the mined ID at the prompt.

```sh
read -r funding_id
printf '{"txid":"%s"}\n' "$funding_id" | ./taz sender balance
```

Expect one unspent note. The first trial received 12,500,000 testnet zats. On NU8 the two-action spend costs 2,000 zats and must leave at least one zat as change. The sender permits 1 through 100,000,000 zats subject to coverage. After each payment, the newly mined change transaction becomes the next source. The application tracks this automatically. Keep its original configured funding ID stable.

## Exercise the memo

For the supervised study, use the [application payment flow](../../docs/testnet.md) and provide the address from `./taz receiver address`. To check a confirmed payment in the second profile, supply the **payment** transaction ID, distinct from the funding ID. The second command prints the decrypted note, including any memo. Use a private terminal without session logging.

```sh
read -r payment_id
printf '{"txid":"%s"}\n' "$payment_id" | ./taz receiver lookup
```

For a standalone trial instead, use a separate pair of profiles and a fresh funding note. Request a single transfer by piping a JSON object to `./taz sender send`. Include the funding ID as `txid`, the receiver's address as `address`, an integer `zats` and a synthetic UTF-8 `memo` of up to 512 bytes. Use fresh randomness for the memo. An empty string encodes the no-memo marker. Keep payment details out of command arguments, logs and source control. Never operate the CLI manually to spend a note the app also controls.

## Command contract

Run `./taz PROFILE COMMAND` with the wallet directory as the working directory. Commands accepting input read one JSON object from standard input until EOF, up to 8192 bytes. A successful operation prints a single JSON object. Treat any nonzero exit or malformed response as failure. An interrupted send requires reconciliation even if no result was received.

| Command | JSON input fields | Result |
| --- | --- | --- |
| `init`, `address` | None | Public `address` for this profile. Init refuses to overwrite a profile. |
| `tip` | None | Testnet `tip` after checking server network, consensus branch and tip time. |
| `sender validate` | `address` | Boolean `valid`. The optional file `allow-testnet-receivers` beside the executable permits external supported testnet receivers. |
| `balance` | `txid` | Single-note `zats`, `spent`, `tip`, `confirmations`, `txid`. |
| `lookup` | `txid` | Mined `height`, `confirmations`, `txid`, decrypted `notes` containing `pool`, `zats` and text `memo` or null. |
| `sender send` | `txid`, `address`, `zats`, `memo` | New `txid`, `matches` and `status`. Only `submitted` indicates broadcast acknowledgement. |
| `sender reconcile` | Same as send | Recover the signed payment details locally. Check `matches` before using the payment ID. |

`./taz verify-public --online` (or `--offline` with supplied bytes) is a separate read-only command that needs no profile and may run anywhere, including inside the repository. It checks already public transaction IDs and heights against the public service and never reads or writes files, signs or broadcasts. See the [public record check](../verify/chain.md).

Send saves the signed transaction with exclusive creation before attempting broadcast. A second process cannot broadcast another spend using the same record. Reconcile reads the saved transaction and compares the recovered external output with the requested address, value and memo. An `unknown` result may already have reached the network. An `absent` result indicates a missing local record. Neither result authorizes an automatic retry. Retain the databases and wallet records together. Confirm with lookup and stop for operator review on any disagreement.

## Limits

The client trusts one TLS lightwallet service for chain data. It checks NU8 branch 42e13092, a six-hour tip-time tolerance, the requested transaction ID and compact-block inclusion on lookup. To spend, it reconstructs a witness from the previous frontier, scans for the nullifier, checks block continuity and verifies the final tree root against the same service. This is a limited light client. It does not independently validate consensus or monitor later reorganizations. The server can observe requested IDs, timing and the submitting connection. Inputs older than 10,000 confirmations require a different workflow. The private sender can recover the memo too. A public observer can check the transaction and its inclusion, while private amounts, addresses and memo verification depend on local evidence.


## Noir Wallet compatibility

[Noir Wallet 2.3.0](https://github.com/NoirWallet/noir-wallet/blob/v2.3.0/packages/extension/src/core/zcash/account-addresses.ts) uses the unified address as its shielded account address. That address can include both Orchard and Sapling. The [ZIP 316 receiver priority](https://zips.z.cash/zip-0316) selects Orchard in this case. TAZ checks the optional Sapling encoding with sapling-crypto, never sends to it and never falls back to a transparent receiver. Approval and the operator’s external-address restriction still apply.

Run `cargo test --release --locked` in this directory. The public fixture in `noir_wallet_v2_3_selects_orchard` was generated with the [published wallet module](https://github.com/NoirWallet/noir-wallet/tree/v2.3.0/packages/extension/src/lib/wasm-pkg) at tag v2.3.0, using the public BIP39 all-zero 256-bit English test vector, an empty passphrase, test network and account index zero. Its `mnemonic_to_addresses` result has a 182-character unified address and a 110-character Orchard-only address. Both decode to the same Orchard destination. Never fund this public fixture.

The offline payment test uses freshly generated synthetic data, selects Orchard from a two-receiver address and checks the decrypted memo, amount, change and an unrelated viewer. This tests address interoperability and offline transaction construction. It does not establish extension authorization, network inclusion or display in a funded wallet.
