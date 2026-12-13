"""Run: python -m unittest discover demo"""

import unittest

from engine import (NEEDS, adoption_score, check_ai_line, find_tags, judge_answers,
                    new_topics, scrub, sold_rate_difference, trend)


class EngineTest(unittest.TestCase):
    def test_scrub_removes_private_data(self):
        text = scrub("Rian called 01000-000000 or a.b@example.com", names=["Rian"])
        self.assertEqual(text, "(name) called (number) or (email)")

    def test_names_match_whole_words_only(self):
        self.assertEqual(scrub("size variants", names=["Rian"]), "size variants")

    def test_tag_keeps_the_trigger_words(self):
        self.assertEqual(find_tags("How much stock do I have?", NEEDS),
                         {"stock tracking": "How much stock"})

    def outcomes(self, text):
        return [r["outcome"] for r in judge_answers(text)]

    def test_three_outcomes(self):
        self.assertEqual(self.outcomes("It is too expensive. You can pay in parts."), ["countered"])
        self.assertEqual(self.outcomes("It is too expensive. I understand."), ["only acknowledged"])
        self.assertEqual(self.outcomes("It is too expensive. Okay, bye."), ["not answered"])

    def test_reply_stops_at_the_next_worry(self):
        text = "It is too expensive. I am busy now. I can show you the app."
        self.assertEqual(self.outcomes(text), ["not answered", "countered"])

    def test_reply_window_has_a_limit(self):
        self.assertEqual(self.outcomes("too expensive" + " x" * 200 + " pay in parts"), ["not answered"])

    def test_short_calls_are_not_scored(self):
        self.assertIsNone(adoption_score([{"seconds": 59, "text": "my name is " + "x" * 60}]))

    def test_small_samples_give_no_difference(self):
        shops = [{"sold": 1, "techniques": ["demo"]}] * 4 + [{"sold": 0, "techniques": []}] * 20
        self.assertIsNone(sold_rate_difference(shops, "demo"))
        self.assertEqual(sold_rate_difference(shops + shops[:1], "demo"), 100.0)

    def test_trend(self):
        self.assertEqual(trend(90, 1000, 60, 1000), "rising")
        self.assertEqual(trend(60, 1000, 90, 1000), "falling")
        self.assertEqual(trend(62, 1000, 60, 1000), "steady")
        self.assertEqual(trend(0, 1000, 0, 1000), "steady")

    def test_new_topic_is_found(self):
        recent = ["barcode label please", "a barcode label", "need barcode label"]
        self.assertEqual(new_topics(recent, ["add stock", "need receipt", "print memo"], top=1),
                         ["barcode label"])

    def test_ai_lines_are_checked(self):
        week = {"this_week": 40.8, "last_week": 41.0}
        self.assertTrue(check_ai_line("It fell from 41 to 40.8", week)[0])
        self.assertFalse(check_ai_line("41 to 40.8, rising", week)[0])
        self.assertFalse(check_ai_line("It fell to 35", week)[0])
        self.assertFalse(check_ai_line("Rian fell to 40.8", week, agent_names=["Rian"])[0])


if __name__ == "__main__":
    unittest.main()
