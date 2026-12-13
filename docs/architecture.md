# Architecture

## Components

| Component | Technology | Responsibility |
|---|---|---|
| Source queries | SQL saved questions in Metabase over the production database | Calls, sales, pipeline rows, transcripts for the last 15 days |
| Chat import | Drive folders + OCR import script | WhatsApp chat screenshots to text, per shop |
| Conductor | Apps Script time trigger (`chainTick`, every 10 min) | Starts each step when its predecessor finished OK today and its earliest time has passed |
| Rules engine | JavaScript (V8) | Join, tag, score, rank, mine topics |
| Snapshot store | Google Sheets | One snapshot per day + append-only history + run logs |
| Dashboard | Apps Script web app, HTML/CSS/vanilla JS | 11 pages, global search, evidence modals, CSV export |
| AI layer | Groq-hosted gpt-oss 120b (20b fallback) | Page summaries and emerging patterns, verified by code |
| Content Feed | Separate spreadsheet, 38 tabs | The only shared door: scrubbed insight and conversation data |
| Readiness | `Dash_Ready` sheet + MailApp | Daily READY / NOT READY, email naming the failed step |

## Data flow

```mermaid
sequenceDiagram
  autonumber
  participant T as chainTick (every 10 min)
  participant DB as Metabase SQL
  participant E as Rules engine
  participant S as Snapshot (Sheets)
  participant AI as LLM (Groq)
  participant F as Content Feed
  participant M as Mail
  T->>DB: 03:30-04:45 pull 5 datasets in batches
  T->>E: 05:15 refresh
  E->>S: write snapshot + history
  T->>F: 05:20-05:30 export insight tabs, then inner tabs
  T->>AI: 05:45 evidence packs (scrubbed)
  AI-->>S: summaries (verified, stored)
  T->>F: 05:55 AI tabs
  T->>M: 06:50 readiness (email on failure)
  T->>F: 07:10-08:30 rescue retries
```

## Design principles

1. **Run where the company already works.** Sheets, Apps Script and Metabase need no new server, licence or vendor approval.
2. **Rules first, AI second.** The engine counts and explains; the AI only adds what rules cannot see, and code checks it.
3. **Private core, shared edge.** The raw-data sheet is never shared. The Feed is the only door out.
4. **Snapshot, then serve.** One stored snapshot per day: pages load fast and every page agrees.
5. **Two lanes.** Bulky raw copies run on their own trigger so the important output, the insight, never waits for them.
