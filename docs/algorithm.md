# Algorithm

## 1. One story per shop

Five sources with different keys are matched on **shop ID** and **phone**.

- **Sold** (defined once): the shop appears in sales data, or the pipeline marks it sold with a non-negative gap. A pipeline row sold before it was projected is an existing customer and is excluded from the open pipeline.
- **Window**: rolling 15 days on the *activity day* (sale day for sold shops, projection day for pipeline shops, last call otherwise). Sold shops keep their full call history because early calls explain the purchase.
- **Cut-off**: only calls on or before the sale day count as "why they bought".
- **Industry**: the modal value in the sheets, else inferred from shop name and transcript and flagged as a guess.

## 2. Bangla lexicon tagging

Hand-built patterns per layer, applied after Unicode normalisation, with spelling variants and joined or split words.

| Layer | Count |
|---|---|
| Customer needs | 11 |
| Pain points (each with fear, hook line, proof, formats) | 51 |
| Agent gaps | 11 |
| Key behaviours | 7 |
| Answer techniques | 19 |
| Topics, selling steps, chat tags | several |

Every tag keeps the matched line, so every number in the UI opens into its evidence.

## 3. Missing customer voice

WhatsApp recordings contain only the agent. Agent replies are read as evidence of what the customer raised (for example, explaining backups implies a data-safety worry). These tags are marked *inferred* and the call carries a "WhatsApp, agent voice only" chip.

## 4. Adoption score

```
scored(call)   = duration >= 60 s AND transcript length >= threshold
adoption(agent)= (1/7) * Σ_b  |{scored calls showing behaviour b}| / |{scored calls}|
```
Each of the 11 gaps links to the exact call that shows it.

## 5. Emerging topics (smoothed log-odds)

Each phrase of 1 to 3 words is compared between the last 7 days and the earlier period:

```
score = log-odds(phrase, last 7 days) - log-odds(phrase, earlier period)
```

Counts are smoothed, so a phrase that was never heard before does not break the sum. High scores appear as emerging topics, and one click turns a phrase into a tracked pain point. See `new_topics` in [`demo/engine.py`](../demo/engine.py).

## 6. Week-on-week signals

Share of shops raising a pain this week vs last week, two-proportion z-test:
```
p = (x1+x2)/(n1+n2)
z = (p1−p2) / sqrt(p(1−p)(1/n1+1/n2))
```
Only a clear difference is labelled Rising or Falling; everything else is Steady. Sold-rate comparisons require **at least 5 shops with and 5 without** before any difference is displayed.

## 7. Objection handling

```
for each objection o in a transcript:
    window = text after o, up to 360 characters, cut at the next objection
    techniques = tag(window, 19 technique patterns)
    outcome = COUNTERED          if any real technique
              ONLY_ACKNOWLEDGED  if only soft moves (acknowledge, send details, fix callback)
              NOT_ANSWERED       otherwise (flagged if the call ended right after o)
```
Excluded worries (agent cannot counter): wrong number, bad line, owner not on the call, no business yet.
Per technique the page shows sold rate when used vs not used, the difference and a confidence label. This is an **association**, stated in the product. See `judge_answers` in [`demo/engine.py`](../demo/engine.py).

## 8. Pipeline ranking

Open shops are grouped as Hot, Warm or Cold. Each shop shows why it ranks there, such as number of calls, talk time, price already discussed, demo seen and the worry raised, plus a suggested next step.
