"""One reproducible release decision, using only isolated sandbox services."""
import json
import re
from playwright.sync_api import expect, sync_playwright
from journey import sandbox, button, download, evidence

NOTE = "Keep the explanation. Test whether lock screen notifications show the note."


def open_comparison(page, research):
    page.goto(research + "/#studio")
    project = page.get_by_role("article").filter(
        has=page.get_by_role("heading", name="Payment preview", exact=True))
    project.get_by_role("link", name="Compare rounds").click()
    expect(page.locator(".rr-moment .rr-big")).to_have_text(["3 of 5", "1 of 6"])
    expect(page.locator(".rr-answer")).to_contain_text("lock next to the note")
    wallet = page.get_by_role("region", name="Wallet memo results")
    expect(wallet.locator(".memo-count b")).to_have_text(["3 of 4", "2 of 3"])
    expect(wallet).not_to_contain_text("lock next to the note")
    return page.url


def run(browser, research):
    studio = browser.new_page(viewport={"width": 1360, "height": 860}, reduced_motion="reduce")
    compare = open_comparison(studio, research)
    evidence(studio, "payment-review")
    studio.get_by_role("link", name="Read thread").first.click()
    expect(studio.get_by_text(re.compile("lock screen notification")).first).to_be_visible()
    studio.goto(compare)
    button(studio, "Record decision").click()
    dialog = studio.get_by_role("dialog")
    evidence(studio, "decision-editor")
    expect(button(dialog, "Save decision")).to_be_disabled()
    button(dialog, "Still happening").click()
    dialog.get_by_label("Why did you decide this?").fill(NOTE)

    # The participant only sees the second task, and cannot read the team's private notes.
    fresh = browser.new_page(viewport={"width": 390, "height": 844}, has_touch=True)
    fresh.goto(research + "/#try")
    expect(fresh.get_by_text("Only you and the recipient can read this note.")).to_be_visible()
    expect(fresh.get_by_text(re.compile("Revised|Round 1|lock next to the note"))).to_have_count(0)
    button(fresh, "Start study").tap()
    fresh.get_by_role("radio", name="I’m not sure").tap()
    button(fresh, "Continue").tap()
    fresh.get_by_role("radio", name="3", exact=True).tap()
    button(fresh, "Continue").tap()
    fresh.get_by_role("textbox").fill("I could not tell who sees the notification.")
    button(fresh, "Submit feedback").tap()
    expect(fresh.get_by_role("heading", name="Feedback sent")).to_be_visible(timeout=30000)

    with studio.expect_response("**/api/checkFinding") as rejected:
        button(dialog, "Save decision").click()
    assert rejected.value.status == 409 and rejected.value.json()["code"] == "REVIEW_CHANGED"
    expect(dialog.get_by_label("Why did you decide this?")).to_have_value(NOTE)
    button(dialog, "Refresh comparison").click()
    expect(studio.locator(".rr-moment .rr-big")).to_have_text(["3 of 5", "2 of 7"])
    button(studio, "Record decision").click()
    expect(dialog.get_by_label("Why did you decide this?")).to_have_value(NOTE)
    button(dialog, "Need more data").click()
    with studio.expect_response("**/api/checkFinding") as saved:
        button(dialog, "Save decision").click()
    result = saved.value.json()
    assert result["status"] == "addressed" and result["check"]["outcome"] == "inconclusive"
    review = result["check"]["review"]
    assert review["baseline"] == {"count":3,"total":5}
    assert review["current"] == {"responses":7,"memo":{"acknowledged":2,"confirmed":3}}
    assert review["reason"] == NOTE
    studio.reload()
    expect(studio.get_by_text(NOTE, exact=True)).to_be_visible()
    studio.get_by_text("Evidence when saved", exact=False).click()
    expect(studio.get_by_role("table", name="Evidence for the decision")).to_contain_text("2 of 7")
    studio.get_by_role("link", name=re.compile("Round 1 · Closed")).click()
    private = download(studio, "Export report")
    assert private["findings"][0]["check"]["review"] == review
    button(studio, "Summary").click()
    summary = download(studio, "Download counts")
    assert NOTE not in json.dumps(summary)
    assert "memo" not in json.dumps(summary)
    print("PASS linked cohorts, original clarification, independent memo counts, stale review, private decision and summary")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions must be enabled")
    with sandbox() as (research, _), sync_playwright() as pw, pw.chromium.launch() as browser:
        run(browser, research)
