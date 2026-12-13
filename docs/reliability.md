# Reliability engineering

## One conductor, not many triggers
The first design had one time trigger per step: steps overlapped, ran out of order and left partial data. It was replaced by a single conductor, `chainTick`, that wakes every 10 minutes, reads each step's log and starts a step only when the previous step **finished OK today** and the step's earliest time has passed.

- **Mutex** in script properties: never two steps at once.
- **Retries**: not sooner than 8 minutes, at most 6, never after 06:50.
- **Continue on failure** (optional): after two failures a pull may be skipped so later steps run, and the day is marked NOT READY.
- **Second lane** for raw copies.
- **Self-heal**: a missing trigger is recreated on the next refresh.

## Readiness and rescue
`Dash_Ready` keeps one row per day with each step's status and finish time and an overall READY / NOT READY. At 06:50 a failure sends an email naming the step. From 07:10 to 08:30 a rescue routine retries feed and AI steps and, once everything passes, writes READY and sends one "READY (late)" email.

## Platform limits
| Limit | Design answer |
|---|---|
| 6 min per Apps Script execution | One step per execution; the inner export has a 150 s budget, writes what it has and resumes |
| 10M cells per spreadsheet | Size guard above 9M removes the oldest day of the largest tab, never the newest, and logs it |
| LLM rate limits | Pacing per key/model, daily limit map, fallback model |
| Trigger jitter up to 15 min | Step times are floors, not exact starts |

## Bugs found and fixed
| Bug | Root cause | Fix |
|---|---|---|
| Page reloaded forever | Sheets converted the text stamp "2026-11-24 13:16" into a date, so the data version never matched | Write stamps as text; read through one helper; reload became a user-controlled "newer data" bar |
| Part of an ordinary word was hidden | A short agent name matched inside it | Names match whole words only |
| AI wrote a fall as a rise | Model ignored number order | Pair extraction, order fix, contradicting lines dropped |
| Transcript pull lost rows | Batch fetch truncation | Dedicated audit, batched reads |
| Feed failure delayed the AI | Single chain | Feed steps deferred and retried only when nothing else waits |
| Feed kept only today | Overwrite model | Append by day (idempotent), add-only event keys, size guard |
