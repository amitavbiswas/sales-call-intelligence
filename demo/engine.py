"""A small demo of the ideas behind the sales call engine.

This is not the production code. The real system runs in Google Apps Script
with a private Bangla word list. Here the word lists are short, in English and
made up, so anyone can read and run the logic.
"""

import math
import re
from collections import Counter

# short made-up word lists: label -> words that trigger it
NEEDS = {
    "stock tracking": r"how much stock|stock is left|out of stock",
    "dues recovery": r"who owes me|collect (my )?dues|customers owe",
    "data safety": r"lose (my )?data|phone is lost|backup",
}
WORRIES = {
    "price is too high": r"costs too much|too expensive|price is high",
    "busy, call later": r"busy now|call (me )?later",
    "data safety worry": r"is my data safe|lose my data",
}
REAL_ANSWERS = {
    "reframes the price": r"\d+ taka a day|pay once",
    "offers an installment": r"installment|pay in parts",
    "builds trust": r"backup every day|our office is",
    "offers a demo": r"show you the app|share my screen",
}
SOFT_MOVES = {
    "acknowledges the worry": r"i understand|no problem",
    "sends details": r"send (you )?(the )?details",
}
HABITS = {
    "introduces self": r"my name is",
    "asks about the business": r"what do you sell|how do you keep accounts",
    "asks for the decision": r"shall we start|which package",
}

REPLY_WINDOW = 360       # characters read after a worry
MIN_SECONDS = 60         # shorter calls are not scored
MIN_SHOPS = 5            # needed on both sides before a difference is shown


def scrub(text, names=()):
    """Remove emails, long digit runs and known names (whole words only)."""
    text = re.sub(r"\S+@\S+\.\w+", "(email)", text)
    text = re.sub(r"\d(?:[ -]?\d){5,}", "(number)", text)
    for name in names:
        text = re.sub(rf"\b{re.escape(name)}\b", "(name)", text, flags=re.I)
    return text.strip()


def find_tags(text, rules):
    """Return each label with the exact words that triggered it."""
    found = {}
    for label, pattern in rules.items():
        match = re.search(pattern, text, flags=re.I)
        if match:
            found[label] = match.group(0)
    return found


def judge_answers(text):
    """For every worry: was it countered, only acknowledged, or not answered?"""
    worries = sorted(
        (match.start(), match.end(), label)
        for label, pattern in WORRIES.items()
        for match in re.finditer(pattern, text, flags=re.I)
    )
    results = []
    for i, (_, end, label) in enumerate(worries):
        next_worry = worries[i + 1][0] if i + 1 < len(worries) else len(text)
        reply = text[end:min(end + REPLY_WINDOW, next_worry)]
        real = list(find_tags(reply, REAL_ANSWERS))
        soft = list(find_tags(reply, SOFT_MOVES))
        outcome = "countered" if real else "only acknowledged" if soft else "not answered"
        results.append({"worry": label, "outcome": outcome, "techniques": real + soft})
    return results


def adoption_score(calls):
    """Average share of scored calls (0 to 100) that show each habit."""
    scored = [c for c in calls if c["seconds"] >= MIN_SECONDS and len(c["text"]) >= 40]
    if not scored:
        return None
    shares = [
        sum(bool(re.search(pattern, c["text"], re.I)) for c in scored) / len(scored)
        for pattern in HABITS.values()
    ]
    return round(100 * sum(shares) / len(shares), 1)


def sold_rate_difference(shops, technique):
    """Sold rate with and without a technique. None if there are too few shops."""
    used = [s["sold"] for s in shops if technique in s["techniques"]]
    other = [s["sold"] for s in shops if technique not in s["techniques"]]
    if len(used) < MIN_SHOPS or len(other) < MIN_SHOPS:
        return None
    return round(100 * (sum(used) / len(used) - sum(other) / len(other)), 1)


def trend(now_hits, now_total, before_hits, before_total, limit=1.96):
    """Two-proportion z-test: rising, falling or steady."""
    pooled = (now_hits + before_hits) / (now_total + before_total)
    error = math.sqrt(pooled * (1 - pooled) * (1 / now_total + 1 / before_total))
    z = 0 if error == 0 else (now_hits / now_total - before_hits / before_total) / error
    return "rising" if z >= limit else "falling" if z <= -limit else "steady"


def phrases(texts):
    """Count in how many calls each phrase of one to three words appears."""
    counts = Counter()
    for text in texts:
        words = re.findall(r"[a-z']+", text.lower())
        counts.update({
            " ".join(words[i:i + n]) for n in (1, 2, 3) for i in range(len(words) - n + 1)
        })
    return counts


def new_topics(recent, earlier, top=3, min_calls=3):
    """Phrases that became more common, ranked by smoothed log-odds."""
    now, before = phrases(recent), phrases(earlier)

    def log_odds(count, total):
        return math.log((count + 0.5) / (total - count + 0.5))

    scores = {
        p: log_odds(c, len(recent)) - log_odds(before[p], len(earlier))
        for p, c in now.items() if c >= min_calls
    }
    # for equal scores, prefer the longer phrase
    ranked = sorted(scores, key=lambda p: (-scores[p], -len(p.split()), p))
    return [p for p in ranked if scores[p] > 0][:top]


def check_ai_line(line, evidence, agent_names=()):
    """Accept an AI sentence only if code can confirm it.

    evidence = {"this_week": number, "last_week": number}
    """
    for name in agent_names:
        if re.search(rf"\b{re.escape(name)}\b", line, re.I):
            return False, "names an agent"
    allowed = {float(v) for v in evidence.values()}
    for number in re.findall(r"\d+(?:\.\d+)?", line):
        if float(number) not in allowed:
            return False, f"{number} is not in the evidence"
    change = evidence["this_week"] - evidence["last_week"]
    if re.search(r"\b(rose|rising|up)\b", line, re.I) and change <= 0:
        return False, "says it rose, but it did not"
    if re.search(r"\b(fell|falling|down)\b", line, re.I) and change >= 0:
        return False, "says it fell, but it did not"
    return True, "ok"
