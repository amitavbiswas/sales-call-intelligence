# From insight to content

The content team never opens the dashboard. It gets its own file of 38 tabs, with names and phone numbers removed.

| Tabs | Examples | Purpose |
|---|---|---|
| Insight | Pains, reasons bought, objections, winning habits | The same numbers as the dashboard, one row per item, with the date |
| Detail | Shops, calls, replies, chats | What was said, traceable by call and shop ID |
| Explanation | Needs, pain details, answer techniques | What each code means, and how to talk about it |
| Raw | Call text, sales and pipeline rows | Cleaned source data for deeper analysis |

## How the file grows without breaking

- **Days are added:** Running the same day twice first removes that day's rows, so nothing is duplicated.
- **Calls are stored once:** Only new keys are added, so the 15-day window is not copied again every morning.
- **A size guard:** Above 9 million cells it removes the oldest day of the largest tab, never the newest, and logs it. Google's limit is 10 million.
- **Stable IDs:** Each pain has a fixed ID, joined to the app feature that solves it and its link. One row is enough for a content brief.
