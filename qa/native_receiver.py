"""Queue one testnet-mode claim with disposable native profiles, without spending."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import tempfile
import time
from urllib.request import Request, ProxyHandler, build_opener

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
RESEARCH = "http://127.0.0.1:4331"
TREASURY = "http://localhost:4332"


def initialize(directory, binary):
    if os.name == "nt":
        sid = re.search(r"S-1-[\d-]+", subprocess.check_output(
            ["whoami.exe", "/user", "/fo", "csv", "/nh"], text=True)).group()
        subprocess.run(["icacls.exe", directory, "/inheritance:r", "/grant:r",
                        "*" + sid + ":(OI)(CI)F"], check=True, stdout=subprocess.DEVNULL)
    wallet = directory / "wallet"
    wallet.mkdir(mode=0o700)
    shutil.copyfile(binary, wallet / "taz")
    (wallet / "taz").chmod(0o700)
    prefix = ["wsl.exe", "-d", "Ubuntu", "--exec"] if os.name == "nt" else []
    for profile in ("sender", "receiver"):
        subprocess.run([*prefix, "prlimit", "--core=0", "--", "./taz", profile, "init"],
                       cwd=wallet, stdout=subprocess.DEVNULL, check=True, timeout=40)
    return wallet


def exercise(directory, wallet, noir=False):
    key = secrets.token_urlsafe(32)
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("UNPAIRED_")}
    env.update(UNPAIRED_MODE="testnet", UNPAIRED_RESEARCH_TOKEN=key,
               UNPAIRED_TREASURY_TOKEN=secrets.token_urlsafe(32), UNPAIRED_TREASURY_LOCALHOST="1",
               UNPAIRED_DATA_DIR=str(directory / "stores"), UNPAIRED_TAZ_DIR=str(wallet),
               UNPAIRED_TAZ_FUNDING="0" * 64)  # Unfunded. Never request a balance or approval.

    def call(verb, data):
        request = Request(RESEARCH + "/api/" + verb, json.dumps(data).encode(),
                          headers={"Content-Type": "application/json", "Origin": RESEARCH,
                                   "Authorization": "Bearer " + key})
        with build_opener(ProxyHandler({})).open(request, timeout=30) as result:
            return json.load(result)

    service = subprocess.Popen(["node", "server/start.mjs"], cwd=ROOT, env=env,
                               stdout=subprocess.PIPE, text=True)
    helper = None
    try:
        if not any(TREASURY in line for line in service.stdout):
            raise RuntimeError("Test server unavailable")
        now = int(time.time() * 1000)
        study = call("publish", {"setup": dict(
            title="Test transfer screen", intro="An offline check.", task="Read the example.",
            questions=[dict(id="note", type="text", prompt="What did you see?", required=True)],
            reward=1000000, memoTest=False, capacity=1, closes=now + 86400000,
            claimOpens=0, claimExpires=now + 172800000)})
        invite = secrets.token_urlsafe(32)
        digest = base64.urlsafe_b64encode(hashlib.sha256(invite.encode()).digest()).decode().rstrip("=")
        call("invite", dict(id=study["id"], hashes=[digest]))
        with sync_playwright() as pw, pw.chromium.launch() as browser:
            tab = browser.new_page()
            tab.goto(RESEARCH + "/#join/" + invite)
            tab.get_by_role("button", name="Start study").click()
            tab.get_by_role("textbox").fill("A preview")
            tab.get_by_role("button", name="Submit feedback").click()
            with tab.expect_popup() as popup:
                tab.get_by_role("link", name="Collect my reward").click()
            claim = popup.value
            claim.get_by_role("button", name="Connect Noir Wallet").wait_for()
            if noir:
                # Public, deliberately unfunded Noir 2.3.0 interoperability vector.
                # Only the browser provider is simulated. Both HTTP services,
                # the SDK and the native signer use their normal implementations.
                address = "utest1dumh7z6x5xf4ay3wnkvc60uru4hu54y55u0t3xm78v2cqs5nk0zhsqspa4dqcpcj82hmtt049f30kx5z58yzxg3d7y3lpy69pg9vsdy7hdh2qfw8jj2u6vd46ztw7tzf88lydf8p3w7nre6zenfqeayq4e4njagajwvrmelywq76akhk"
                claim.evaluate("""address => {
                    window.noirwallet = {isNoirWallet: true, zcash: {
                        request: async ({method}) => {
                            if (method === "zcash_requestAccounts") return {shielded: address}
                            if (method !== "zcash_disconnect") throw Error("Unexpected request")
                        }
                    }}
                }""", address)
                claim.get_by_role("button", name="Connect Noir Wallet").click()
            else:
                claim.get_by_text("Use a local TAZ receiver").click()
                helper = subprocess.Popen(["node", ROOT / "tools/taz/connect.mjs", "--origin", TREASURY],
                                          cwd=wallet, stdout=subprocess.PIPE, text=True)
                assert helper.stdout.readline().startswith("Use only")
                address = helper.stdout.readline().strip().split(": ")[1]
                code = helper.stdout.readline().strip().split(": ")[1]
                claim.get_by_label("Pairing code").fill(code)
                claim.get_by_role("button", name="Connect", exact=True).click()
            claim.get_by_role("button", name="Use this address").click()
            claim.get_by_role("button", name="Review claim").click()
            assert claim.locator(".up-address").inner_text() == address
            if noir:
                with claim.expect_response("**/api/redeem") as denied:
                    claim.get_by_role("button", name="Claim 0.01 TAZ").click()
                assert denied.value.json()["code"] == "INVALID_ADDRESS"
                assert call("report", {"id": study["id"]})["study"]["stats"]["claimed"] == 0
                # Opt in only on the fresh, unfunded scratch signer.
                (wallet / "allow-testnet-receivers").touch(exist_ok=False)
                claim.get_by_role("button", name="Review claim").click()
                assert claim.locator(".up-address").inner_text() == address
            with claim.expect_response("**/api/redeem") as response:
                claim.get_by_role("button", name="Claim 0.01 TAZ").click()
            assert response.value.status == 200
            expect(claim.get_by_text("Awaiting approval", exact=True)).to_be_visible()
            report = call("report", {"id": study["id"]})
            assert report["study"]["stats"]["claimed"] == 1
            assert address not in json.dumps(report)
            if helper:
                assert helper.wait(timeout=5) == 0
            label = "Noir public vector via stand-in provider" if noir else "local TAZ receiver pairing"
            print("PASS", label, "with native validation, one queued claim and no transfer.")
    finally:
        for child in (helper, service):
            if child is not None and child.poll() is None:
                child.terminate()
                child.wait(timeout=10)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path, help="Trusted Linux taz executable built from this repository")
    parser.add_argument("--noir-vector", action="store_true",
                        help="Use the public dual-receiver fixture through a stand-in provider")
    args = parser.parse_args()
    if not __debug__ or not args.binary.is_file() or not (ROOT / "dist/index.html").exists():
        parser.error("Build the app, enable assertions and supply the taz executable.")
    with tempfile.TemporaryDirectory(prefix="unpaired-receiver-") as tmp:
        try:
            folder = Path(tmp)
            exercise(folder, initialize(folder, args.binary), noir=args.noir_vector)
        except Exception as error:
            # Browser exceptions can contain full capability URLs.
            raise SystemExit("Receiver check failed (" + type(error).__name__ + "). Check the build and free ports.") from None
