# Checking the two public testnet transactions

Unpaired records two Zcash testnet payments in `docs/testnet-evidence.json` (the standalone native wallet trial) and `docs/application-evidence.json` (the application trial). This tool lets you check them yourself against the public test network. You do not need a wallet, a profile, a key, a login, a faucet or the project's database, and you do not have to trust our screenshots. It only reads public data and never signs or sends anything.

The check has two layers. A Node script, `tools/verify/chain.mjs`, reads the two evidence files and checks them for consistency without any network access. With `--online` it hands the public identifiers to `taz verify-public`, a separate read-only command in the project's Rust client, which asks a public lightwalletd service about them and recomputes the transaction IDs with the official Zcash Rust libraries (`zcash_primitives` 0.32.1, `zcash_client_backend` 0.26).

## Quick start

From the repository root, with Node 22.15 or newer and no `npm install`:

```sh
node tools/verify/chain.mjs            # offline: check the evidence files only
node tools/verify/chain.mjs --online   # live: ask testnet.fastz.cash:443
```

The offline run needs nothing else. The live run needs the `taz` binary, built once as described below.

## Build the binary

`taz` is a Linux program. Use Linux, or WSL Ubuntu on Windows, with a current stable Rust toolchain (the project used rustc 1.100.1), a C compiler and a linker. From the repository:

```sh
cd tools/taz
cargo test --release --locked     # 13 offline tests, no network
cargo build --release --locked    # produces tools/taz/target/release/taz
```

The first build downloads the locked crates from crates.io. Nothing in the build or the tests contacts the testnet.

On Linux, `node tools/verify/chain.mjs --online` then finds the binary at its default path. Use `--taz PATH` (or the `TAZ_BIN` variable) if you built it elsewhere.

On Windows, build inside WSL Ubuntu as above and run the Node script from Windows. The script starts the Linux binary through `wsl.exe` and converts a `C:\...` path to `/mnt/c/...` for you. Name the distribution if Ubuntu is not your default WSL distribution:

```sh
node tools/verify/chain.mjs --online --distro Ubuntu
node tools/verify/chain.mjs --online --distro Ubuntu --taz /home/you/taz-target/release/taz
```

You can also run everything inside WSL if Node is installed there.

`verify-public` can run from inside the repository. The wallet commands (`sender`, `receiver`) refuse to run inside a git checkout because they keep keys in their working directory. `verify-public` is dispatched in `main` before any of that code, never reads or writes a file, never opens a profile, holds no key and has no code path that signs or broadcasts. Its source is the single file `tools/taz/src/public.rs`.

## Options

| Option | Effect |
| --- | --- |
| *(none)* | Check the evidence files offline. No process is started and nothing is sent anywhere. |
| `--online` | Also run `taz verify-public --online` against `testnet.fastz.cash:443`. |
| `--blocks-only` | With `--online`, ask only for the two blocks and skip fetching the raw transactions. The server then never receives the transaction IDs, but the IDs are not recomputed from bytes. |
| `--raw FILE` | Decode saved transaction bytes offline with `taz verify-public --offline`. `tools/taz/fixtures/public-transactions.json` holds the bytes we fetched. |
| `--save-raw FILE` | With `--online`, save the fetched public bytes in the same format after a verified run. |
| `--json` | Print the full result as JSON instead of text. |
| `--taz PATH`, `--distro NAME`, `--timeout-ms N` | Binary location, WSL distribution, and the overall limit for the verifier process (default 150 seconds). |
| `--testnet-evidence FILE`, `--application-evidence FILE` | Check other copies of the evidence files. |

The evidence files are only read, never modified.

## Results and exit codes

| Exit code | Result | Meaning |
| --- | --- | --- |
| 0 | `VERIFIED` | Live: every check passed for both transactions. |
| 0 | `OFFLINE`, `DECODED` | No live check was asked for. The evidence files are consistent, and with `--raw` the saved bytes decode and hash to the recorded IDs. Nothing about the chain was checked. |
| 1 | `MISMATCH` | Something the network said contradicts the evidence: wrong network, a block that does not list the transaction, a different mined height, bytes that hash to another ID, or an unexpected transaction shape. |
| 2 | `UNAVAILABLE` | The server could not be reached, did not answer within the time limits, has not reached the recorded height, or returned no block or no transaction. The records are neither verified nor contradicted. |
| 3 | `INVALID` | Nothing was checked: the evidence files are missing, malformed or inconsistent (including a network other than the testnet, a branch other than NU8, or an endpoint other than the one the verifier uses), the options are wrong, or the verifier binary is missing or gave a report that does not answer the request. |

`taz verify-public` itself uses the same codes 0 to 3. The Node script accepts a report only when its outcome agrees with the binary's exit code and it echoes exactly the requested transaction IDs, heights and endpoint, so a broken verifier is never read as success.

Time limits are bounded throughout. The Rust client allows 10 seconds to connect and 20 seconds for each request, and the Node script kills the verifier after 150 seconds.

## What each check means

The Node script checks the evidence files first. Both must name the network `Zcash public testnet`. The standalone file must name consensus branch `42e13092` (NU8) and the service `testnet.fastz.cash:443`. Each record needs a scope label, a 64-character lowercase transaction ID and a positive block height, and the two IDs must differ. These are the only fields it reads. Amounts, memo digests, acknowledgements and other claims in the files are not read or passed on.

The live check then asks the server for its network info, and for each record:

| Check | What it shows |
| --- | --- |
| network | The server says it serves the Zcash test network (`chain_name` is `test`). On any other network nothing else is queried and the result is a mismatch. |
| server-branch | The server's current consensus branch. If the network has moved past NU8 this is reported as information, because each transaction's own branch is checked separately. |
| tip | The server's chain has reached the recorded height. |
| block | The compact block at the recorded height lists the recorded transaction ID. If the block was replaced or the height is wrong, this fails. |
| height | `GetTransaction` reports the transaction mined in the main chain at exactly the recorded height, not in the mempool and not on a fork. |
| decode | The returned bytes parse as a Zcash transaction. |
| txid | The transaction ID recomputed from those bytes (ZIP 244 digest) equals the recorded ID. This ties the decoded contents to the public ID. |
| branch | The transaction itself commits to consensus branch `42e13092` (NU8). |
| shape | The transaction is fully shielded: it has Ironwood or Orchard actions and no transparent inputs or outputs, no Sapling and no Sprout parts. The action counts are reported. |
| expiry | The transaction's expiry height is not before the height where it was mined. |
| fee | The public fee, computed from the shielded value balances. It is reported, not compared with the evidence. |
| compact-actions | The compact block and the raw bytes agree on the number of Ironwood actions. |

Offline decoding with `--raw` runs the decode, txid, branch, shape and expiry checks on saved bytes. It says nothing about blocks or mined heights.

## What the server learns

The live check asks for two compact blocks by height and, unless you pass `--blocks-only`, for each transaction by its ID. The second kind of request tells the server which transaction IDs you are interested in. Both IDs are already published in our documentation, so this reveals nothing new about the trials, but the server does see your IP address, the time of the request and which records you looked up.

## Observed live run

I ran `node tools/verify/chain.mjs --online --distro Ubuntu` on 2026-12-17 at 20:45 UTC against `testnet.fastz.cash:443` (Ztreamer 0.4.4, tip 4756684). The result was `VERIFIED`, exit code 0. Both transactions were listed in their blocks, mined at the recorded heights, decoded as fully shielded version 6 transactions with two Ironwood actions each and hashed to the recorded IDs.

```
Live check against testnet.fastz.cash:443 (server Ztreamer 0.4.4, tip 4756684)
  PASS  The server reports the Zcash test network.
  PASS  The server's current consensus branch is 42e13092 (NU8).

  Standalone native wallet trial: VERIFIED
    PASS  Block 4756491 lists this transaction ID.
    PASS  The server reports the transaction mined at height 4756491.
    PASS  9166 bytes decode as a V6 transaction.
    PASS  The transaction ID recomputed from the bytes equals the recorded ID.
    PASS  The transaction commits to consensus branch 42e13092 (NU8).
    PASS  Fully shielded: 2 Ironwood and 0 Orchard actions, no transparent inputs or outputs, no Sapling or Sprout parts.
    PASS  Expiry height 4756610 is not before the recorded height 4756491.
    INFO  The transaction states a public fee of 2000 zats.
    PASS  The compact block shows the same number of Ironwood actions as the raw bytes.
    Public facts: V6 transaction, 2 Ironwood actions, 0 transparent inputs and 0 outputs, public fee 2000 zats, expiry height 4756610, 194 confirmations, block time 2026-12-17T19:25:19.000Z.
    Block hash as reported by the server: 00001052e642339ef325f5dbf802de647fe653ab540574c60edbf25c7343b171

  Application trial: VERIFIED
    PASS  Block 4756520 lists this transaction ID.
    PASS  The server reports the transaction mined at height 4756520.
    PASS  9166 bytes decode as a V6 transaction.
    PASS  The transaction ID recomputed from the bytes equals the recorded ID.
    PASS  The transaction commits to consensus branch 42e13092 (NU8).
    PASS  Fully shielded: 2 Ironwood and 0 Orchard actions, no transparent inputs or outputs, no Sapling or Sprout parts.
    PASS  Expiry height 4756634 is not before the recorded height 4756520.
    INFO  The transaction states a public fee of 2000 zats.
    PASS  The compact block shows the same number of Ironwood actions as the raw bytes.
    Public facts: V6 transaction, 2 Ironwood actions, 0 transparent inputs and 0 outputs, public fee 2000 zats, expiry height 4756634, 165 confirmations, block time 2026-12-17T19:34:48.000Z.
    Block hash as reported by the server: 0000034820369100f0df3c1eb27690be35444db0e35666f3e44fce3e11266c9c

Result: VERIFIED. The server is on the Zcash test network, each block at the recorded height lists the recorded transaction ID, and the checks above passed. This trusts that one server: it does not validate consensus or proof-of-work.
```

The evidence section above it printed eight `PASS` lines, and the confirmation counts grow with every new block. If you run it later and the server is down, the honest answer is `UNAVAILABLE`, and the offline checks and tests still work.

## Limits

This check trusts one lightwalletd server for chain data. It is a consistency check, not a trustless proof. A dishonest or compromised server can lie about which transactions a block contains and at which height, can omit data, and can serve a fork that is not the real test network. The tool does not download block headers, does not validate consensus rules or proof-of-work, and does not check that the block hash it prints belongs to the longest valid chain. To remove that trust, compare the printed block hashes and transaction IDs with your own Zcash testnet node or a second independent service.

The transaction ID commits to what a transaction does (ZIP 244), not to its zero-knowledge proofs and signatures. The tool does not verify those proofs or signatures; the network's nodes did that when the transaction was mined, and that is again something you take from the server.

Shielded amounts, recipients and memo contents are encrypted and are not public. The tool cannot and does not claim to verify them, nor who took part or which application built a transaction. The amounts, memo matches and acknowledgements in the evidence files come from the wallets that took part and remain our own observations. The public fee and the fully shielded shape are the only value-related facts the public bytes show.

## Tests

`npm test` includes `test/chain.test.mjs`, which runs the script against a stand-in binary (`test/fixtures/chain-fake-taz.mjs`) without any network. It covers a synthetic success, a changed transaction ID, a changed height, the wrong network in the files and on the server, missing or inconsistent evidence, an outage, a timeout, and broken or dishonest verifier reports. It also checks that the evidence files are left unchanged and that only labels, transaction IDs and heights are passed to the verifier.

`cargo test --release --locked` in `tools/taz` runs the six wallet tests and seven tests of `verify-public`. Those decode the real public bytes in `tools/taz/fixtures/public-transactions.json`, recompute both IDs, show that one changed byte breaks the match, and run the online logic against a simulated server that is honest, reports the wrong network, lists a different transaction, moves the transaction to another height or a fork, has not reached the height, returns no block, or stalls past the time limit.
