# Browser regression test

Run from the project root using Node 22.15+ and Python 3.10+ in a virtual environment.

    npm ci
    npm run build
    python -m pip install -r qa/requirements.txt
    python -m playwright install chromium
    python qa/journey.py

The test launches its own sandbox on two unused loopback ports with temporary databases. It exercises two desktop operators and one touch-enabled phone viewport in isolated Chromium contexts. It checks synthetic values in API traffic and downloaded reports for unexpected disclosure. The participant's own tab intentionally holds both links for recovery. These checks cover this journey only and cannot establish unlinkability or assess visual quality.

For a visual review, set `QA_SCREENSHOTS` to a new empty directory outside the repository. The test saves selected 1360×850 desktop and 390×844 mobile views and skips existing image names. Use a fresh directory for each revision.
