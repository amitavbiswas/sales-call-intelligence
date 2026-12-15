# Apps Script source

The code of the SMI sales dashboard: 14 script files and one web page. It is the real code. The logins, addresses and file IDs are blank on purpose, and one shop ID in a comment was replaced.

No login, key or file ID is stored in this repository. The [setup](#setup) below shows where each value goes.

## How the files fit together

```mermaid
flowchart LR
    F[4 SMI Fetch files<br/>calls, sales, sold, unsold] --> S[(Google Sheet)]
    C[ChatImport] --> S
    P[Pipeline] --> S
    S --> E[Dash 2 Engine<br/>reads and tags calls]
    E --> B[Dash 4 Build<br/>builds the snapshot]
    B --> M[Dash 5 Mine<br/>new topics]
    B --> N[Dash 6 Pain<br/>pain points]
    B --> H[Dash 7 Handle<br/>answers to worries]
    B --> A[Dash 8 AI<br/>checked summaries]
    I[Index.html<br/>web page] --> W[Dash 3 Web<br/>login and data]
    W --> E
```

`Dash 1 Core` holds small shared functions that the other `Dash` files use. The diagram shows the main links, not every call.

## Setup

You need a Google account and a Metabase account with saved questions for calls and sales.

### 1. Create the project

1. Open a new Google Sheet, then **Extensions > Apps Script**.
2. Add each `.gs` file from this folder as a script file, and `Index.html` as an HTML file named `Index`.
3. In **Project Settings**, set the time zone to (GMT+06:00) Dhaka.

### 2. Fill in the blank values

| File | Value | What to enter |
|---|---|---|
| SMI Transcript, Sales, Sold and Unsold Fetch | `metabaseUrl` | Your Metabase address, without a slash at the end |
| The same four files | `username` | Your Metabase email |
| SMI Sales L15D Fetch | `password` | Your Metabase password. This file reads it only from here |
| SMI Transcript and Sales Fetch | `cardId` | The number of your saved Metabase question |
| SMI Sold and Unsold Fetch | `databaseFromCardId` | A saved question that uses your call database |
| Dash 2 Engine | `DB_SHEET_ID` | The ID of your Google Sheet |
| ChatImport | `SHEET_ID` | The same Sheet ID |
| ChatImport | `ROOT_FOLDER_ID` | The Drive folder that holds the chat screenshots |
| Pipeline | `SOURCE_SPREADSHEET_ID` | The Sheet that holds the sales pipeline |

A Google file ID is the long part of its link: `docs.google.com/spreadsheets/d/<ID>/edit`.

Leave `USER`, `SALT` and `HASH` in `Dash 3 Web.gs` blank. Step 3 sets the dashboard login.

### 3. Add the secrets in Script Properties

Open **Project Settings > Script Properties** and add:

| Property | Used for |
|---|---|
| `L15D_MB_PASSWORD` | Metabase password for the transcript pull |
| `SOLD15D_MB_PASSWORD` | Metabase password for the sold shops pull |
| `UNSOLD_MB_PASSWORD` | Metabase password for the unsold shops pull |
| `DASH_NEW_USER` | The user name you want for the dashboard |
| `DASH_NEW_PASSWORD` | The dashboard password, 10 characters or more |
| `GROQ_API_KEY` | Groq key for the AI summaries. Without it, the rest still works |

Then run `dashSetPassword` once. It saves a salted hash of the dashboard password and deletes the plain one.

### 4. Run it the first time

Run these in order, and allow access when Google asks:

1. `L15D_diagnose`, to test the Metabase connection. It does not change the Sheet.
2. `L15D_fetchNow` (calls), then `L15DS_fetchNow` (sales).
3. `updatePipelineData` (pipeline rows).
4. `SOLD15D_fetchNow`, then `UNSOLD_fetchNow`. They need the sales and pipeline tabs first.
5. `runChatImport` (chat screenshots). It also sets its own daily run.
6. `runDashboardSetup`. It builds the dashboard data and sets the daily refresh.

### 5. Open the dashboard

Choose **Deploy > New deployment > Web app**. Run it as yourself, and give access only to your company accounts. Open the link and sign in with the login from step 3.

### 6. Turn on the daily runs

Run `L15D_setupTrigger`, `L15DS_setupTrigger`, `SOLD15D_setupTrigger` and `UNSOLD_setupTrigger` once each. For `updatePipelineData`, add a daily trigger by hand on the **Triggers** page, before 09:30.

| Time (Dhaka) | Run |
|---|---|
| 06:00 to 07:00 | Chat screenshots |
| 08:30 | Calls |
| 08:50 | Sales |
| 09:30 | Sold shops |
| 10:15 | Unsold shops |
| 10:45 | Dashboard refresh |
| 11:15 | AI summaries |

Google can start a run some minutes before or after its time.

### Keep it safe

Never commit a filled-in copy of these files. Use a Metabase account that can only read.

## Files

| File | What it does |
|---|---|
| ChatImport.gs | Reads chat screenshots from Google Drive |
| Pipeline.gs | Brings in the pipeline rows |
| SMI ... Fetch.gs (4 files) | Pull calls, sales, and sold and unsold transcripts |
| Dash 1 Core.gs | Settings and the Bangla rules |
| Dash 2 Engine.gs | Joins the sources and tags every call |
| Dash 3 Web.gs | Serves the web app |
| Dash 4 Build.gs | Builds the daily snapshot |
| Dash 5 Mine.gs | Finds patterns and new topics |
| Dash 6 Pain.gs | The pain point library |
| Dash 7 Handle.gs | Judges the reply to each worry |
| Dash 8 AI.gs | Writes and checks the AI summaries |
| Index.html | The dashboard page |
