# Test Lab ledger

- Phase 1 main, version 1.0.0. Standalone scheduler, capability timeline, synthetic trials, reporting, startup companion interface and regression fixtures implemented. Simulations are separate from device evidence.
- Verify Android and iOS participation, native HTTP delivery, cleanup and real WebView overlap with paired testers. Check how PDA reports disabled and re-enabled scripts in future releases. Current retry control is a central campaign change.
- Leave production storage redesign and further production instrumentation out of scope.
- 1.0.1 on main from 6f4a08e. Interrupted cleanup previously discarded progress before the first delete. Persist each completed step, preserve the acknowledgment, bound retries and suppress repeated urgent blocked reports. Four regression cases reproduced on 1.0.0. All 14 tests passed with local Worker integration. Verify a settled interruption resumes on Android. Legacy markers with no proof of settlement remain blocked by design.
