"""Exercise the built app against a fresh sandbox. Never use operator credentials."""
import base64
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
from time import monotonic, sleep
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, build_opener

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TITLE = "Receive screen study"
ANSWER = "I got stuck on the account switcher."
ASK = "Which control did you expect to see?"
REPLY = "A button beside the balance."


@contextmanager
def sandbox():
    if not (ROOT / "dist/index.html").exists():
        raise RuntimeError("Run npm run build first")
    with socket.socket() as r, socket.socket() as t:
        for sock in (r, t):
            sock.bind(("127.0.0.1", 0))
        ports = [sock.getsockname()[1] for sock in (r, t)]
    origins = [f"http://127.0.0.1:{port}" for port in ports]
    with tempfile.TemporaryDirectory() as directory:
        env = {k: v for k, v in os.environ.items() if not k.upper().startswith("UNPAIRED_")}
        env.update(UNPAIRED_MODE="sandbox", UNPAIRED_DATA_DIR=directory,
                   UNPAIRED_RESEARCH_PORT=str(ports[0]), UNPAIRED_TREASURY_PORT=str(ports[1]))
        server = subprocess.Popen(["node", "server/start.mjs"], cwd=ROOT, env=env)
        try:
            deadline = monotonic() + 90
            local = build_opener(ProxyHandler({}))
            for origin in origins:
                while True:
                    if server.poll() is not None:
                        raise RuntimeError("Sandbox exited during startup")
                    try:
                        with local.open(origin, timeout=1):
                            break
                    except OSError:
                        if monotonic() >= deadline:
                            raise
                        sleep(.1)
            yield origins
        finally:
            server.terminate()
            server.wait(timeout=10)


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)


def check_rating_center(page):
    labels = page.locator(".up-rating label")
    expect(labels).to_have_count(5)
    page.evaluate("document.fonts.ready")
    for index, label in enumerate(labels.all(), start=1):
        numeral = label.locator(":scope > span")
        expect(numeral).to_have_text(str(index))
        box, glyph = label.bounding_box(), numeral.bounding_box()
        assert box is not None and glyph is not None
        for origin, length in (("x", "width"), ("y", "height")):
            delta = abs((box[origin] + box[length] / 2) -
                        (glyph[origin] + glyph[length] / 2))
            assert delta <= 1.0, f"Rating {index} displaced by {delta:.2f}px on {origin}"


def report_values(page, label):
    header = page.get_by_role("rowheader", name=label, exact=True)
    return page.get_by_role("row").filter(has=header).get_by_role("cell")


def evidence(page, name):
    if (directory := os.getenv("QA_SCREENSHOTS")) and not (Path(directory) / f"{name}.png").exists():
        page.evaluate("document.fonts.ready")
        page.screenshot(path=Path(directory) / f"{name}.png", animations="disabled")


def download(page, name):
    with page.expect_download() as event:
        button(page, name).click()
    return json.loads(event.value.path().read_bytes())


def open_pass(page, name, prefix):
    link = page.get_by_role("link", name=name, exact=True)
    expect(link).to_be_visible()
    url = link.get_attribute("href")
    assert url.startswith(prefix)
    with page.context.expect_page() as event:
        link.click()
    tab = event.value
    tab.wait_for_load_state()
    assert tab.evaluate("!window.opener && !document.referrer")
    return tab, url[len(prefix):]


def journey(browser, research, treasury):
    # Keep synthetic traffic in memory. Block any unexpected browser destination.
    traffic = {research: [], treasury: []}
    faults = []

    def intercept(route):
        req = route.request
        url = urlsplit(req.url)
        origin = f"{url.scheme}://{url.netloc}"
        if origin not in traffic or url.query or url.fragment or req.headers.get("referer"):
            faults.append("unexpected destination, query, fragment or referrer")
            route.abort()
            return
        traffic[origin].extend([url.path, json.dumps(req.headers), req.post_data or ""])
        route.continue_()

    def capture(response):
        if "/api/" in response.url:
            traffic[response.url.split("/api/")[0]].append(response.text())

    def context(phone=False):
        options = (dict(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True)
                   if phone else dict(viewport=dict(width=1360, height=850)))
        ctx = browser.new_context(service_workers="block", **options)
        ctx.set_default_timeout(20000)
        ctx.route("**/*", intercept)
        ctx.on("response", capture)
        ctx.on("weberror", lambda _: faults.append("uncaught browser error"))
        return ctx

    studio = context().new_page()
    studio.goto(research)
    expect(studio.get_by_role("heading", level=1)).to_be_visible()
    evidence(studio, "entrance")
    studio.get_by_role("link", name="Open Research Studio", exact=True).first.press("Enter")
    expect(button(studio, "New study")).to_be_visible()
    evidence(studio, "studio")
    button(studio, "New study").press("Enter")
    button(studio, "Wallet test").click()
    studio.get_by_label("Study title").fill(TITLE)
    studio.locator("#ub-step-1").click()
    evidence(studio, "builder")
    studio.locator("#ub-step-2").click()
    studio.get_by_role("switch", name="Offer an optional wallet memo test").check()
    button(studio, "Publish study").click()
    button(studio, "Create invitation").click()
    invite = studio.get_by_role("link", name="Open study", exact=True).get_attribute("href")
    assert invite.startswith(research + "/#join/")
    policy = studio.url.split("#study/")[1].split("/")[0]

    participant = context(phone=True).new_page()
    participant.goto(invite)
    button(participant, "Start study").tap()
    participant.get_by_role("radio", name="No", exact=True).tap()
    button(participant, "Continue").tap()
    check_rating_center(participant)
    participant.get_by_role("radio", name="1", exact=True).tap()
    check_rating_center(participant)
    button(participant, "Continue").tap()
    participant.get_by_role("textbox").fill(ANSWER)
    button(participant, "Submit feedback").tap()
    expect(participant.get_by_role("link", name="Open conversation")).to_be_visible()
    participant.reload()
    expect(participant.get_by_role("heading", name="Your passes", exact=True)).to_be_visible()
    expect(participant.get_by_role("link", name="Open conversation")).to_be_visible()
    evidence(participant, "passes")
    studio.reload()
    studio.get_by_role("link", name="Responses").click()
    expect(studio.get_by_text(ANSWER, exact=True).first).to_be_visible()
    studio.get_by_label("Follow-up message").fill(ASK)
    button(studio, "Send message").click()
    expect(studio.get_by_text(ASK, exact=True).first).to_be_visible()

    chat, key = open_pass(participant, "Open conversation", research + "/#pass/")
    expect(chat.get_by_text(ASK, exact=True)).to_be_visible()
    chat.get_by_label("Message", exact=True).fill(REPLY)
    button(chat, "Send message").tap()
    expect(chat.get_by_text(REPLY, exact=True)).to_be_visible()
    studio.reload()
    expect(studio.get_by_text(REPLY, exact=True).first).to_be_visible()
    assert not traffic[treasury], "Unexpected contact with Treasury before opening the ticket"
    print("PASS invitation, negative response, tab recovery and private replies")

    receipt, encoded = open_pass(participant, "Open in Treasury", treasury + "/#claim/")
    ticket = json.loads(base64.urlsafe_b64decode(encoded + "==="))["ticket"]
    button(receipt, "Use a simulated wallet").tap()
    button(receipt, "Review claim").tap()
    button(receipt, "Claim 0.01 TAZ").tap()
    expect(receipt.get_by_text("Awaiting approval", exact=True)).to_be_visible()
    receipt_key = receipt.url.split("#receipt/")[1]

    operator = context().new_page()
    operator.goto(treasury + "/#treasury")
    operator.get_by_label("Filter by study").select_option(policy)
    expect(button(operator, "Review")).to_be_visible()
    evidence(operator, "treasury")
    button(operator, "Review").click()
    with operator.expect_response("**/api/approve") as approved:
        button(operator, "Approve simulation").click()
    assert approved.value.json()["state"] == "submitted"
    with operator.expect_response("**/api/reconcile") as reconciled:
        button(operator, "Check confirmation").click()
    payment = reconciled.value.json()
    assert payment["state"] == "confirmed" and payment["height"] > 0
    assert not payment["acknowledged"] and payment["amount"] == 1000000
    button(operator, "Done").press("Enter")
    print("PASS ticket redemption and simulated payment before memo acknowledgement")

    button(receipt, "Refresh status").tap()
    button(receipt, "Open simulated wallet inbox").tap()
    pattern = re.compile(r"[A-F0-9]{4}(?:-[A-F0-9]{4}){3}")
    phrase = pattern.search(receipt.get_by_text(pattern).inner_text()).group()
    receipt.get_by_label("Memo phrase").fill(phrase)
    button(receipt, "Confirm phrase").tap()
    expect(receipt.get_by_text("Phrase confirmed.", exact=False)).to_be_visible()

    studio.reload()
    studio.get_by_role("link", name="Results", exact=True).click()
    expect(studio.get_by_role("heading", name=re.compile("Did you find a shielded address"))).to_be_visible()
    expect(studio.get_by_text(ANSWER, exact=True)).to_be_visible()
    expect(report_values(studio, "Payments confirmed")).to_have_text(["1"])
    expect(report_values(studio, "Memo phrases returned")).to_have_text(["1 / 1 (100%)"])
    evidence(studio, "results")
    report = download(studio, "Export report")
    assert report["study"]["id"] == policy
    assert report["study"]["stats"] == dict(claimed=1, submitted=1, confirmed=1, acknowledged=1)
    assert len(report["answers"]) == 1 and set(report["answers"][0].values()) == {"No", "1", ANSWER}
    finance = download(operator, "Finance JSON")
    assert finance["fund"]["id"] == policy and len(finance["payments"]) == 1
    assert finance["payments"][0]["acknowledged"]
    private = [invite.split("#join/")[1], key, ASK, REPLY]
    payout = [receipt_key, payment["address"], payment["txid"], phrase, encoded, *ticket.values()]
    assert not any(value in json.dumps(report) for value in private + payout)
    assert not any(value in json.dumps(finance) for value in private + [ANSWER, payment["address"], receipt_key, phrase])
    assert not any(value in "\n".join(traffic[research]) for value in payout)
    assert not any(value in "\n".join(traffic[treasury]) for value in private + [ANSWER])
    assert not faults, faults[0]
    print("PASS memo acknowledgement, JSON exports and cross-role traffic checks")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions must be enabled")
    with sandbox() as origins, sync_playwright() as playwright:
        chromium = playwright.chromium.launch()
        try:
            journey(chromium, *origins)
        finally:
            chromium.close()
