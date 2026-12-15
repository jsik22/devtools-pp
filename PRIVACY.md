# Privacy Policy — DevTools++

Last updated: December 2026

## Summary

DevTools++ does not collect, transmit, or share any user data. All processing happens locally on your device.

## Data Collection

DevTools++ collects no data whatsoever.

- No analytics
- No telemetry
- No crash reporting
- No usage statistics
- No personal information

## How DevTools++ Works

DevTools++ operates entirely within your browser:

- **Capture**: Reads HTTP requests and responses of the inspected tab through Chrome's DevTools API (`chrome.devtools.network`). This data is shown in the DevTools++ panel and never leaves your device.
- **Findings**: All pattern analysis runs locally in the extension. No request or response content is sent externally.
- **Crawl, Intercept, Replay**: Run only when you start them, and only on the tab you are inspecting, using Chrome's debugger API. Chrome shows its "started debugging this browser" bar while they run. Requests they make go to the site under test, as the page itself would send them — never to any other server.
- **Import / Export**: Captured data is saved to, and read from, files on your local disk only.
- **Settings and notes**: Scope, language, verdicts, your own rules, remembered crawl answers and the notepad are kept in the browser's local extension storage (`chrome.storage.local`).

## Permissions

DevTools++ requests the following Chrome permissions:

- `debugger`: Required for Crawl (clicking through the inspected page and holding write requests), Intercept (pausing and editing requests and responses) and Replay of headers a page script cannot set. Attached only to the inspected tab, only while one of these is running.
- `storage`: Required to keep settings, verdicts, rules and notes locally.

DevTools++ requests no host permissions. No data accessed through these permissions is transmitted externally.

## Third-party Services

DevTools++ does not use any third-party services, APIs, SDKs or libraries.

## Data Sharing

DevTools++ does not sell, share, or transfer any user data to third parties — under any circumstances.

## Contact

If you have any questions about this privacy policy, please open an issue on the GitHub repository.
