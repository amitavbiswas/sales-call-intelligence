# Testing

Apps Script has no local runtime, so I built one.

- **Node VM harness**: the `.gs` files are loaded into a `vm` context with mock `SpreadsheetApp`, `PropertiesService`, `ScriptApp` (triggers), `CacheService`, `LockService`, `UrlFetchApp` and `MailApp`, plus a **fake clock**. A whole morning, including failures injected at chosen steps, runs in seconds.
- **Headless Chrome** (DevTools protocol): loads the real dashboard page and fails if any number differs from the Feed's on the same snapshot. This cross-check between two independent outputs catches the quiet bugs unit tests miss.

| Suite | Checks | Covers |
|---|---|---|
| Content Feed | 420 | Tab layout, append model, no duplicates, size guard, raw copy, Need ID migration, Directory matching, privacy scan |
| AI layer | 175 | Key handling, rate limits, direction fix, proof mapping, open and closed access |
| Headless Chrome | 56 | Dashboard numbers equal Feed numbers |
| **Total** | **651** | |
