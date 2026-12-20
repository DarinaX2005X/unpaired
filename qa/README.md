# Browser regression test

Run from the project root using Node 22.15+ and Python 3.10+ in a virtual environment.

    npm ci
    npm run build
    python -m pip install -r qa/requirements.txt
    python -m playwright install chromium
    python qa/journey.py
    python qa/recovery.py
    python qa/publication.py
    python qa/decision.py
    python qa/wallet.py

The first four browser scripts each launch its own local sandbox on two unused loopback ports with temporary databases and isolated Chromium contexts. Only synthetic data and simulated payments are used. Sandbox operators have open access on their own origin. For the separate checks of both operator credentials against both roles, run `node --test test/roles.test.mjs`.

The journey starts with a published study. A participant submits, opts into the private inbox, closes the tab, returns to a question from the original evidence, replies and declines another question after a decision. They collect a reward independently in Treasury. The test checks synthetic values in API traffic and private exports for unexpected disclosure, checks the exact counts-only download, and compares a finding with a fresh second group. It also checks that a detected address stays out of requests, that the warning can be resolved by editing the text, and that a cohort without confirmed payments is distinguished from one with a returned phrase. Both groups have one response. This checks the calculation and absence of an automatic verdict. It is too small to draw conclusions about the change.

The recovery test drops two replies after the server registers an invitation batch. It checks shared-device clearing, separate file recovery, and rejection of a conversation pass as a reward. After losing a successful redemption response it closes the tab, resumes from Treasury’s saved items and verifies an identical retry and one ledger payment. It also checks reused links, incorrect memo phrases and comparison with an empty duplicate study.

The publication test drops replies after the server creates a study. It reloads the editor and verifies that the same request opens the original study exactly once. A second case checks that edits made after the interruption remain available as a separate local draft.

The decision test follows the memo wording change through the original tester’s private clarification and an independent second group. It submits a seventh response while the team is deciding. The API must reject a stale save. After a refresh the rationale draft remains, the displayed count changes from 1 of 6 to 2 of 7 and the optional memo count stays 2 of 3. It checks persistence after reload and exclusion of the decision from the counts download.

The wallet test loads the built client with the real Noir SDK and intercepts every request. A stand-in provider checks denial, mainnet rejection, explicit testnet address selection and disconnection. No live key, authorized extension account or transfer is involved.

For a visual review, set `QA_SCREENSHOTS` to a new empty directory outside the repository. The tests save selected 1360×850 desktop and 390×844 mobile views, plus the second group's 360×740 rating, and skip existing image names. Use a fresh directory for each revision. The scale checks measure layout boxes before and after a tap. Inspect the rendered digits separately. These tests cannot establish visual quality, unlinkability or behaviour on physical devices.

### Optional native receiver check

Build the [TAZ binary](../tools/taz/README.md) from this checkout. Supply only the trusted Linux executable, never a wallet directory. With the web build and Chromium installed, run the following from the repository root.

    python qa/native_receiver.py tools/taz/target/release/taz

Linux requires prlimit. Windows requires Ubuntu on WSL and a local NTFS copy of the binary accessible to Ubuntu. Leave ports 4331, 4332 and 4387 free. The test creates isolated sender and receiver profiles, random operator credentials and an unfunded testnet-mode service. It publishes a study, submits through Chromium, connects a local receiver, checks the address, and stops at **Awaiting approval**. It verifies one claim in Research and removes its own temporary files. No funding, signing of a payment, node query, broadcast or browser extension is involved.

To test the Noir address format with the same local services, run the following variant.

    python qa/native_receiver.py tools/taz/target/release/taz --noir-vector

The installed SDK reads the [public Noir Wallet 2.3.0 fixture](../tools/taz/README.md#noir-wallet-compatibility) from a stand-in browser provider. The test requires the native signer to refuse it first, then enables external receivers only in a disposable, unfunded directory. The same reward can be claimed once after that change. The check verifies the destination stays out of the Research report. It does not authorize an extension account, fund an address or send a transaction.
