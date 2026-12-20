"""Exercise the built client and actual Noir SDK with a stand-in provider.

Every HTTP request is intercepted. No extension installation, wallet, key,
real API or network access is used. This cannot validate a Zcash address.
"""
import base64
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "dist"
ORIGIN = "http://localhost:4332"
ENV = dict(mode="testnet", role="treasury", admin=False, treasuryUrl=ORIGIN,
           researchUrl="http://127.0.0.1:4331")
TICKET = dict(policy="sample", ticket=dict(message="sample", signature="sample"))
TEST_ADDRESS = "utest1" + "a" * 104


def run(browser):
    page = browser.new_page()
    seen = []

    def intercept(route):
        request = route.request
        path = urlsplit(request.url).path
        if not request.url.startswith(ORIGIN + "/"):
            seen.append("off-origin")
            return route.abort()
        if path == "/":
            return route.fulfill(path=DIST / "index.html")
        if re.fullmatch(r"/assets/[a-zA-Z0-9_.-]+", path):
            return route.fulfill(path=DIST / path[1:])
        if path == "/favicon.svg":
            return route.fulfill(status=204)
        seen.append(path)
        if path == "/api/env":
            return route.fulfill(json=ENV)
        if path == "/api/inspect":
            return route.fulfill(json=dict(title="Address check", reward=1000000,
                                            claimOpens=0, claimExpires=4102444800000,
                                            memoTest=False, example=False))
        return route.abort()

    page.route("**/*", intercept)
    page.add_init_script("""
      window.calls = []
      window.noirwallet = {isNoirWallet:true, zcash:{
        request: async request => {
          window.calls.push(request)
          if (request.method === "zcash_disconnect") return
          if (!window.destination) throw new Error("Denied")
          return {transparent:"never-use-this", shielded:window.destination}
        }
      }}
    """)
    encoded = base64.urlsafe_b64encode(json.dumps(TICKET).encode()).decode().rstrip("=")
    page.goto(ORIGIN + "/#claim/" + encoded)
    connect = page.get_by_role("button", name="Connect Noir Wallet")
    field = page.get_by_role("textbox", name="Shielded testnet address", exact=True)
    expect(connect).to_be_visible()
    assert not page.evaluate("window.calls")
    connect.click()
    expect(page.get_by_text("No account was connected.", exact=False)).to_be_visible()
    expect(field).to_have_value("")
    page.evaluate("window.destination='u1'+'a'.repeat(104)")
    connect.click()
    expect(page.get_by_text("did not return a testnet address", exact=False)).to_be_visible()
    expect(field).to_have_value("")
    page.evaluate("a=>{window.destination=a}", TEST_ADDRESS)
    connect.click()
    expect(page.locator(".wc-address")).to_have_text(TEST_ADDRESS)
    expect(field).to_have_value("")
    page.get_by_role("button", name="Use this address").click()
    expect(field).to_have_value(TEST_ADDRESS)
    page.get_by_role("button", name="Review claim").click()
    expect(page.locator(".up-address")).to_have_text(TEST_ADDRESS)
    assert page.evaluate("window.calls") == [{"method": method} for method in [
        "zcash_requestAccounts", "zcash_requestAccounts", "zcash_disconnect",
        "zcash_requestAccounts", "zcash_disconnect"]]
    assert seen == ["/api/env", "/api/inspect"]
    assert not page.evaluate("localStorage.length || sessionStorage.length")
    print("PASS Noir SDK with stand-in provider, denial, network guard, disconnect and explicit review")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions must be enabled")
    with sync_playwright() as pw:
        with pw.chromium.launch() as browser:
            run(browser)
