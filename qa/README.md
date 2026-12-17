# Browser regression test

Run from the project root using Node 22.15+ and Python 3.10+ in a virtual environment.

    npm ci
    npm run build
    python -m pip install -r qa/requirements.txt
    python -m playwright install chromium
    python qa/journey.py
    python qa/recovery.py
    python qa/publication.py

The test launches its own sandbox on two unused loopback ports with temporary databases. It exercises two desktop operators and one touch-enabled phone viewport in isolated Chromium contexts. It checks synthetic values in API traffic and downloaded reports for unexpected disclosure. The participant's own tab intentionally holds both links for recovery. These checks cover this journey only and cannot establish unlinkability or assess visual quality.

The recovery test uses its own sandbox. It drops both replies after the server registers the last invitation batch, then retries. It checks file recovery in fresh browser contexts, rejection of reused links and incorrect memo phrases, and comparison with a duplicated study.

The publication test drops replies after the server creates a study. It reloads the editor and verifies that the same request opens the original study exactly once. A second case checks that edits made after the interruption remain available as a separate local draft.

For a visual review, set `QA_SCREENSHOTS` to a new empty directory outside the repository. The tests save selected 1360×850 desktop and 390×844 mobile views and skip existing image names. Use a fresh directory for each revision.
