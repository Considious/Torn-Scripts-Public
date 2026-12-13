# SLINK PDA Test Lab

**Opt-in storage stress test for Torn PDA.** The test deliberately tries to find limits. It can slow your phone, cause PDA storage warnings, and affect other scripts through shared database contention. Participate only if you accept that risk and automatic diagnostic uploads.

[Open the installable userscript](https://raw.githubusercontent.com/Considious/Torn-Scripts-Public/main/SLINK_PDA_Test_Lab.user.js)

1. Import the raw link into Torn PDA as a **new, separate userscript**. Keep your usual SLINK installation separate. No API key or quota adjustment is needed.
2. Open a Torn page with a working network connection. Leave it visible and unlocked for the first few minutes. Avoid switching tabs or navigating during this time.
3. Continue playing normally. There is no dashboard, progress meter or completion notice. When enabled centrally, the first tests try approximately 12 MiB in small pieces and then as a single value. A quota warning at the default 10 MiB is expected. Smaller checks run periodically afterward.
4. If SLINK startup fails, expand its error panel. With the companion active, **Send diagnostics** requests an early upload of selected diagnostic fields and recent test history. Copy report and recovery actions remain separate. An unconfirmed upload may be retried automatically.

Disable or uninstall the companion and reload open tabs to stop new tests. An already dispatched native operation may still complete. Keep the page open and online after testing so results can upload and temporary data can be cleaned up. If a request never settles or the app closes during a write, testing can stay paused with synthetic records still present. Do not clear shared app data or SLINK settings.

## What leaves the phone

SLINK receives random installation, session, document and batch IDs, coarse platform and version data, timings, test sizes, capability flags, outcome codes, and a limited numeric summary of startup errors. No Torn player ID, API key, settings, chat, raw exception text, URLs or test values are included in reports. Network infrastructure processes a connection like any other request. Reports stay in Cloudflare until the owner deletes them. Uninstalling does not erase earlier submissions.

The script keeps a small browser-side queue independent of native storage. It removes acknowledged reports and cleans up settled large test values after acknowledgment. Local installation and safety markers remain. Browser data loss can reset the installation ID and one-time markers. Never clear it to retry a stalled write.

[Testing method and limitations](METHODOLOGY.md)

### Updating to 1.0.2

Update your existing Test Lab script in Torn PDA. New cleanups can resume after page changes between completed operations. If version 1.0.0 already lost the record of an unfinished cleanup, the update leaves testing paused on that installation. Diagnostic reporting continues.

Version 1.0.2 can check whether a final cleanup delete from 1.0.1 took effect after a page change. Keep Torn open and online for a few minutes after updating. If the temporary record is gone and PDA confirms zero usage, the separate single-record experiment can proceed. A quota warning may appear. If the result is uncertain, testing stays paused. Never clear shared storage to resume testing.
