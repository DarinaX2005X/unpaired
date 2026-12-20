"""Recover a lost batch and separate bearer files in an isolated sandbox."""
import json

from playwright.sync_api import expect, sync_playwright

from journey import CHAT, REWARD, button, download, evidence, report_values, sandbox


def page_for(browser, origin):
    """Each actor starts with empty storage and access to one origin."""
    page = browser.new_page(viewport={"width": 1360, "height": 850}, service_workers="block")
    page.set_default_timeout(20000)
    page.context.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/")
                       else r.abort())
    return page


def recover_batch(studio, research):
    studio.goto(research + "/#new")
    button(studio, "Wallet test").click()
    studio.get_by_label("Study title").fill("Wallet navigation")
    studio.locator("#ub-participants").click()
    studio.locator("#ub-capacity").fill("2")
    studio.locator("#ub-step-2").click()
    studio.get_by_text("Claim settings", exact=True).click()
    studio.get_by_role("switch", name="Offer an optional wallet memo test").check()
    button(studio, "Publish study").click()
    studio.get_by_label("How many links?", exact=False).fill("2")
    attempts = []

    def interrupt(route):
        # Commit each request on the server before losing both initial responses.
        attempts.append(route.request.post_data_json)
        response = route.fetch()
        assert response.ok and response.json()["invited"] == 2
        if len(attempts) <= 2:
            route.abort()
        else:
            route.fulfill(response=response)

    studio.route("**/api/invite", interrupt)
    button(studio, "Create invitations").click()
    button(studio, "Retry registration").click()
    links = download(studio, "Save links")["links"]
    assert len(attempts) == 3 and attempts[0] == attempts[1] == attempts[2]
    assert len(set(links)) == 2 and all(link.startswith(research + "/#join/") for link in links)
    assert all(link.split("#join/")[1] not in json.dumps(attempts) for link in links)
    button(studio, "Clear links").click()
    button(studio, "Clear from this page").click()
    expect(button(studio, "Save links")).to_have_count(0)
    print("PASS last invitation batch recovers after two lost replies")
    return attempts[0]["id"], links[0]


def save_passes(browser, research, invite):
    tester = page_for(browser, research)
    tester.goto(invite)
    button(tester, "Start study").click()
    tester.get_by_role("radio", name="No", exact=True).click()
    button(tester, "Continue").click()
    tester.get_by_role("radio", name="1", exact=True).click()
    button(tester, "Continue").click()
    tester.get_by_role("textbox").fill("   ")
    button(tester, "Submit feedback").click()
    tester.get_by_text("Separate backups", exact=True).click()
    files = {}
    for title, key in [("Conversation pass", "pass"), ("Reward ticket", "claim")]:
        slip = tester.locator("section").filter(has=tester.get_by_role("heading", name=title))
        with tester.expect_download() as saved:
            button(slip, "Save file").click()
        files[key] = json.loads(saved.value.path().read_bytes())
        assert set(files[key]) == {key}
    # No opt-in yet. The only recovery copy should be scoped to this tab.
    tester.goto(research + "/#inbox")
    expect(tester.get_by_text("No saved items here.", exact=False)).to_be_visible()
    tester.goto(invite)
    button(tester, "Save to private inbox").click()
    expect(tester.get_by_role("heading", name="Saved on this device")).to_be_visible()
    button(tester, "Shared device? Exit").click()
    button(tester, "Forget both links").click()
    expect(tester.get_by_role("heading", name="Open your conversation pass")).to_be_visible()
    tester.goto(research + "/#inbox")
    expect(tester.get_by_role("heading", name="Private inbox")).to_be_visible()
    for name in [CHAT, REWARD]:
        expect(tester.get_by_role("link", name=name)).to_have_count(0)
    tester.goto(invite)
    expect(tester.get_by_text("This invitation has already been used.", exact=False)).to_be_visible()
    tester.close()
    return files


def upload(page, data):
    page.locator('input[type="file"]').set_input_files({
        "name": "saved.json", "mimeType": "application/json", "buffer": json.dumps(data).encode()
    })


def redeem(browser, research, treasury, files):
    chat = page_for(browser, research)
    chat.goto(research + "/#pass")
    upload(chat, files["pass"])
    expect(chat.get_by_role("heading", name="Private replies")).to_be_visible()
    chat.close()
    # Drop the first response *after* committing a real sandbox redemption.
    # Close the tab, recover from Treasury alone and replay the identical request.
    device = browser.new_context(service_workers="block")
    device.set_default_timeout(20000)
    attempts = []

    def interrupt(route):
        if not route.request.url.startswith(treasury + "/"):
            route.abort()
        elif route.request.url == treasury + "/api/redeem":
            attempts.append(route.request.post_data_json)
            response = route.fetch()
            assert response.ok
            if len(attempts) == 1:
                route.abort()
            else:
                route.fulfill(response=response)
        else:
            route.continue_()

    device.route("**/*", interrupt)
    claim = device.new_page()
    claim.goto(treasury + "/#claim")
    upload(claim, files["pass"])
    expect(claim.get_by_role("alert")).to_contain_text("Use a reward ticket from this site.")
    upload(claim, files["claim"])
    button(claim, "Use a simulated wallet").click()
    button(claim, "Review claim").click()
    claim.get_by_label("Remember this claim on my device").check()
    button(claim, "Claim 0.01 TAZ").click()
    expect(claim.get_by_role("alert")).to_be_visible()
    claim.close()
    claim = device.new_page()
    claim.goto(treasury + "/#inbox")
    claim.get_by_role("link", name="Resume claim").click()
    button(claim, "Resume claim").click()
    expect(claim.get_by_text("Awaiting approval", exact=True)).to_be_visible()
    assert len(attempts) == 2 and attempts[0] == attempts[1]
    receipt = download(claim, "Save file")
    assert receipt == {"receipt": treasury + "/#receipt/" + attempts[0]["receiptKey"]}
    claim.goto(treasury + "/#inbox")
    entry = claim.get_by_role("link", name="Open receipt")
    expect(entry).to_be_visible()
    expect(claim.get_by_role("link", name="Resume claim")).to_have_count(0)
    entry.click()
    expect(claim.get_by_role("heading", name="Awaiting approval")).to_be_visible()
    claim.once("dialog", lambda dialog: dialog.accept())
    button(claim, "Shared device? Exit").click()
    expect(claim.get_by_role("heading", name="Open your receipt")).to_be_visible()
    claim.goto(treasury + "/#inbox")
    expect(claim.get_by_text("No saved items here.", exact=False)).to_be_visible()
    device.close()
    duplicate = page_for(browser, treasury)
    duplicate.goto(files["claim"]["claim"])
    expect(duplicate.get_by_text("This ticket was already redeemed.", exact=False)).to_be_visible()
    duplicate.close()
    print("PASS shared exit, separate backups, lost claim recovery and replay rejection")
    return receipt


def confirm(browser, treasury, study, receipt):
    operator = page_for(browser, treasury)
    operator.goto(treasury + "/#treasury")
    operator.get_by_label("Filter by study").select_option(study)
    button(operator, "Review").click()
    button(operator, "Approve simulation").click()
    button(operator, "Check confirmation").click()
    button(operator, "Done").click()
    result = page_for(browser, treasury)
    result.goto(treasury + "/#receipt")
    upload(result, receipt)
    result.get_by_label("Memo phrase").fill("intentionally incorrect")
    button(result, "Confirm phrase").click()
    expect(result.get_by_text("The phrase did not match.", exact=False)).to_be_visible()
    ledger = download(operator, "Finance JSON")
    assert len(ledger["payments"]) == 1
    payment = ledger["payments"][0]
    assert payment["state"] == "confirmed" and not payment["acknowledged"]
    print("PASS wrong phrase cannot undo the transfer or register an acknowledgement")


def compare(studio, study):
    button(studio, "Duplicate").click()
    expect(studio.get_by_label("Study title")).to_have_value("Wallet navigation (copy)")
    studio.locator("#ub-step-2").click()
    studio.get_by_text("Claim settings", exact=True).click()
    expect(studio.get_by_role("switch", name="Offer an optional wallet memo test")).not_to_be_checked()
    button(studio, "Publish study").click()
    studio.get_by_role("link", name="Results", exact=True).click()
    button(studio, "Compare studies").click()
    # The fresh copy is first, followed by the paid study with the incorrect memo.
    expect(report_values(studio, "Payments confirmed")).to_have_text(["0", "1"])
    expect(report_values(studio, "Memo phrases returned")).to_have_text(["Off", "0 / 1 (0%)"])
    reports = download(studio, "Export reports")
    assert len(reports) == 2
    old, new = sorted(reports, key=lambda r: r["study"]["id"] != study)
    assert old["study"]["id"] == study and new["study"]["id"] != study
    assert old["study"]["invited"] == 2 and len(old["answers"]) == 1
    assert old["study"]["stats"] == dict(claimed=1, submitted=1, confirmed=1, acknowledged=0)
    assert new["study"]["invited"] == 0 and not new["answers"]
    assert not any(new["study"]["stats"].values())
    print("PASS duplication creates a fresh cohort and preserves the earlier results")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions must be enabled")
    with sandbox() as (research, treasury), sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            studio = page_for(browser, research)
            studio.goto(research)
            button(studio, "View testnet evidence").click()
            expect(studio.get_by_role("heading", name="Standalone wallet test")).to_be_visible()
            evidence(studio, "proof")
            button(studio, "Close").click()
            study, invite = recover_batch(studio, research)
            files = save_passes(browser, research, invite)
            receipt = redeem(browser, research, treasury, files)
            confirm(browser, treasury, study, receipt)
            compare(studio, study)
        finally:
            browser.close()
