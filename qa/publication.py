"""Lose real publication replies, reload the editor and verify the saved work."""
import re

from playwright.sync_api import expect, sync_playwright

from journey import button, sandbox
from recovery import page_for


def check_publication(browser, research, *, edit_after_loss):
    editor = page_for(browser, research)
    title = "Workshop after lunch" if edit_after_loss else "Workshop before lunch"
    newer = title + " revised"
    task = "Describe the part of the workshop that took the most time."
    attempts = []
    replies = []
    drop = True

    def publish(route):
        # Every request runs on the actual server. Only the way back is interrupted.
        attempts.append(route.request.post_data_json)
        response = route.fetch(timeout=60000)
        replies.append((response.status, response.json().get("id")))
        if drop:
            route.abort()
        else:
            route.fulfill(response=response)

    editor.route(research + "/api/publish", publish)
    editor.goto(research + "/#new")
    button(editor, "Workshop").click()
    editor.get_by_label("Study title").fill(title)
    editor.get_by_label("Participant task").fill(task)
    editor.locator("#ub-participants").click()
    editor.locator("#ub-capacity").fill("7")
    button(editor, "Review reward").click()
    expect(button(editor, "Publish study")).to_be_enabled()
    assert not attempts, "Navigating to reward review published the study"
    button(editor, "Publish study").click()
    expect(editor.get_by_role("alert")).to_be_visible(timeout=75000)
    assert replies and replies[0][0] == 200 and replies[0][1]
    study_id = replies[0][1]
    assert re.fullmatch(r"[A-Za-z0-9_-]{43}", attempts[0]["requestId"])
    before_reload = len(attempts)
    if edit_after_loss:
        editor.locator("#ub-step-1").click()
        editor.get_by_label("Study title").fill(newer)

    drop = False
    with editor.expect_response(research + "/api/publish") as resumed:
        editor.reload()
    assert resumed.value.ok and resumed.value.json()["id"] == study_id
    assert len(attempts) == before_reload + 1
    assert all(body == attempts[0] for body in attempts)
    assert all(reply == (200, study_id) for reply in replies)

    if edit_after_loss:
        # The earlier study exists, but the later draft must stay editable.
        expect(editor.get_by_role("alert")).to_contain_text("earlier publish")
        expect(editor.get_by_label("Study title")).to_have_value(newer)
        expect(editor.get_by_label("Participant task")).to_have_value(task)
    else:
        expect(editor).to_have_url(research + "/#study/" + study_id + "/invite")
        expect(button(editor, "Create invitation")).to_be_visible()

    with editor.expect_response(research + "/api/studies") as listing:
        editor.goto(research + "/#studio")
    own = [s for s in listing.value.json() if not s["example"]]
    assert [s["id"] for s in own if s["title"] in (title, newer)] == [study_id]
    created = next(s for s in own if s["id"] == study_id)
    assert (created["title"], created["task"], created["capacity"]) == (title, task, 7)
    assert created["questions"] == attempts[0]["setup"]["questions"]
    expect(editor.get_by_role("link", name=title, exact=True)).to_have_count(1)
    button(editor, "New study").click()
    expect(editor.get_by_label("Study title")).to_have_value(newer if edit_after_loss else "")
    assert len(attempts) == before_reload + 1
    editor.close()
    print("PASS later edits survive recovery" if edit_after_loss
          else "PASS reload opens the original study once after publication replies are lost")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions must be enabled")
    with sandbox() as (research, _), sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            check_publication(browser, research, edit_after_loss=False)
            check_publication(browser, research, edit_after_loss=True)
        finally:
            browser.close()
