# Sales Call Intelligence

A daily system that reads recorded Bangla sales calls and shows why shops bought, why they did not, and who to call next. It is ready before 7 AM, and covers more than 27,000 calls in every 15-day window.

I designed and built all of it for a Bangladeshi software company: the data pipeline, the rules engine, the web app, the AI layer and the tests. Inside the company it is called the SMI Sales Dashboard.

**[Read the full case study with video](https://amitavbiswas.github.io/work/sales-call-intelligence.html)**

![Overview page: calls by type, week over week, drop-off and sales per day](screenshots/overview.png)

## The problem

The company sells an app to small shop owners, mostly by phone. Every call was recorded, but nobody had time to listen. Decisions came from the few calls a manager happened to hear.

The team needed answers to four questions:

- Why did shops buy?
- Why did the others not buy?
- Which agent habits go with a sale?
- Which shops should be called first today?

## Architecture

![Five sources, one rules engine, a private dashboard, and a privacy gate before the AI layer and content feed](docs/architecture.svg)

| Part | Built with |
|---|---|
| Source queries | SQL in Metabase |
| Pipeline and rules engine | Google Apps Script (JavaScript) |
| Storage | Google Sheets |
| Web app, 11 pages | HTML, CSS, JavaScript |
| AI summaries | gpt-oss 120b, with 20b as a fallback |
| Tests | Node.js with a fake clock, and headless Chrome |

It uses tools the company already had, so there was no new server to run.

## The algorithm

1. **Build one story per shop.** Five sources are matched on shop ID and phone. Only calls up to the sale day count as reasons to buy.
2. **Tag what was said.** A hand-built Bangla word list finds 11 needs, 51 pain points and 11 agent gaps. Every tag keeps the words that caused it.
3. **Handle the missing voice.** WhatsApp recordings hold only the agent's side, so the customer's worry is inferred from the reply and marked as inferred.
4. **Judge the answer to each worry.** The next 360 characters are checked for 19 techniques. The result is countered, only acknowledged, or not answered.
5. **Score agent habits fairly.** Calls under 60 seconds are left out.
6. **Separate news from noise.** A change is called rising or falling only after a two-proportion z-test.
7. **Find new topics.** Smoothed log-odds finds phrases that became common and have no rule yet.

![Each worry, with how often it was countered, acknowledged or not answered](screenshots/worries.png)

The details are in [docs/algorithm.md](docs/algorithm.md).

## Checks on the AI

The model only writes sentences. Code decides what reaches the page:

- A number that is not in the evidence drops the line.
- A trend told backwards is corrected or dropped.
- A line that names an agent is left out.
- Names, phone numbers and emails are removed before anything is sent.

## Try the demo

The demo shows these ideas in plain Python, on one made-up call. It needs no extra packages.

```bash
python demo/run_demo.py
python -m unittest discover demo
```

It is a simplified version written for this repository. The real code is in [apps-script](apps-script/README.md). The word lists are short, in English and made up. The limits in it are example values, apart from the ones listed above.

## Every morning

| Time | Step |
|---|---|
| 03:30 to 04:45 | Pull calls, sales, sold and unsold transcripts, and chats |
| 05:15 | Rebuild the snapshot that every page reads |
| 05:20 | Export the content feed. A separate lane copies the raw data |
| 05:45 | Write and check the AI summaries |
| 06:50 | Check every step, and email the owner if one failed |
| 07:10 to 08:30 | Retry anything that failed |

## Testing the real system

651 automated checks: 420 on the content feed, 175 on the AI layer, and 56 in a real browser that compare the feed with the dashboard.

## More screens

**Why shops did not buy, and what agents missed**

![Worries heard in open shops, and gaps in the calls](screenshots/not-bought.png)

**The playbook for one worry**

![Playbook for the worry: busy, call later](screenshots/playbook.png)

**Which answers go with a sale**

![Answer techniques with the sold rate when used and not used](screenshots/answers.png)

**Pain points, this week against last week**

![Pain points marked rising, falling or steady](screenshots/pain-points.png)

A short screen recording is in [docs/walkthrough.mp4](docs/walkthrough.mp4).

## What is not proven yet

- Label accuracy on real calls has not been measured. The plan is a sample of 100 calls checked by a person.
- A technique that goes with more sales is a pattern, not proof that it caused them.
- The effect on overall sales is still being measured.

## More detail

| Document | What it covers |
|---|---|
| [Dashboard](docs/dashboard.md) | The 11 pages and the question each one answers |
| [Content feed](docs/content-feed.md) | The 38-tab file for the content team, and how it grows |
| [Tools](docs/tools.md) | Each tool and why it was chosen |
| [Architecture](docs/architecture.md) | Parts of the system and how data moves |
| [Algorithm](docs/algorithm.md) | Each step, with formulas |
| [Reliability](docs/reliability.md) | Retries, rescue, platform limits and bugs fixed |
| [Testing](docs/testing.md) | The test setup and what it covers |
| [Privacy](docs/privacy.md) | What is removed, and the risk that remains |

## Note on data

The screenshots and video come from the real tool and show totals only. This repository has no call recordings, transcripts or customer data. Logins and file IDs in the code are blank.

## Author

Amitav Biswas, Senior Data & BI Analyst. [Portfolio](https://amitavbiswas.github.io)
