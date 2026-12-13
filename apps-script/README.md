# Apps Script source

The code of the SMI sales dashboard: 14 script files and one web page. Nothing was changed except the values below, which are blank on purpose.

| File | Fill in |
|---|---|
| SMI Transcript, Sales, Sold and Unsold fetch files | `metabaseUrl`, `username` and `password`. It is safer to keep the password in Script Properties |
| ChatImport.gs | `ROOT_FOLDER_ID`, `SHEET_ID` |
| Pipeline.gs | `SOURCE_SPREADSHEET_ID` |
| Dash 2 Engine.gs | `DB_SHEET_ID` |
| Dash 3 Web.gs | `USER`, `SALT` and `HASH` of the dashboard login |

The AI key is read from Script Properties, so it was never in the code.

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
