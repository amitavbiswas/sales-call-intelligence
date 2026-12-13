"""Walk one made-up call through the engine. Run: python demo/run_demo.py"""

from engine import (NEEDS, adoption_score, check_ai_line, find_tags,
                    judge_answers, new_topics, scrub, trend)

CALL = (
    "Hello, my name is Rafi. What do you sell? "
    "I sell shoes. I never know how much stock is left. My number is 01000 000000. "
    "But it costs too much. "
    "It is only 5 taka a day, and you can pay in parts. "
    "I am busy now. "
    "No problem, I will send you the details."
)

print("1. Scrubbed text\n  ", scrub(CALL, names=["Rafi"]))
print("\n2. Needs, with the words that triggered them\n  ", find_tags(CALL, NEEDS))
print("\n3. How each worry was answered")
for row in judge_answers(CALL):
    print("  ", row["worry"], "->", row["outcome"], row["techniques"])
print("\n4. Habit score:", adoption_score([
    {"seconds": 240, "text": CALL},
    {"seconds": 20, "text": "Hello? Hello? I cannot hear you, the line is bad, bye."},
]), "(the 20-second call is left out)")
print("\n5. Is a pain point moving?")
print("   90 of 1,000 shops, was 60 of 1,000:", trend(90, 1000, 60, 1000))
print("   62 of 1,000 shops, was 60 of 1,000:", trend(62, 1000, 60, 1000))
print("\n6. New topics:", new_topics(
    ["can it print a barcode label", "i need a barcode label", "barcode label please"],
    ["how do i add stock", "i need a receipt", "can it print a memo"], top=1))
print("\n7. Checking AI sentences against the evidence (41.0 last week, 40.8 this week)")
for line in ["Countered worries fell from 41 to 40.8",
             "Countered worries are rising, 41 to 40.8",
             "Countered worries fell to 35"]:
    print("  ", line, "->", check_ai_line(line, {"this_week": 40.8, "last_week": 41.0})[1])
