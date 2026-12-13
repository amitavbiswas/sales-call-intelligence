# Privacy

| Data | Treatment |
|---|---|
| Customer and agent names | Replaced in text: agents become AG01 in columns and "(agent)" in text; shop names become "(shop)" |
| Phones and long digit runs | Any run of 6+ digits replaced |
| Emails | Removed |
| Money in chats | Replaced with a placeholder; never sent to the AI |
| Per-shop sold amounts | No grand total anywhere; never in AI input or insight tabs |
| Shop ID, call ID | Kept on purpose for traceability |
| API keys | Script properties only |

Layers: **scrub at the source** (one function before anything is stored in the Feed or sent to the AI, see `scrub` in [`demo/engine.py`](../demo/engine.py)); **scan before write** (the test suite fails if a phone-like number, an email or a known name appears in any Feed tab); **minimum quotes** (a theme needs at least two calls, at most five quotes per item); **separate door** (the content team gets the Feed, never the dashboard sheet).

**Residual risk, stated openly:** a name spoken inside a call that is on no list can slip through, so a person reads every quote before it is used in an ad.
