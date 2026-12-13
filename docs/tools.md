# Tools, and why each one

It runs on what the company already had: no new server, licence or vendor.

| Part | Tool | Why |
|---|---|---|
| Source data | SQL in Metabase | The queries already had an owner and a home |
| Scheduling | Google Apps Script | Runs in the cloud, next to the data |
| Storage | Google Sheets | Everyone can open it, and there is nothing to host |
| Rules engine | JavaScript, Bangla text patterns | Every label can be explained and fixed by a person |
| AI | gpt-oss 120b, with 20b as backup | Fast and low cost, and code checks the output |
| Web app | HTML, CSS, JavaScript | The COO opens one link |
| Chat import | Google Drive and text recognition | Chats hold the customer's own words |
| Testing | Node.js and headless Chrome | Apps Script has no local runtime |
| Build assistant | Claude | Helped with code, tests and documents. Every change was tested before use |
