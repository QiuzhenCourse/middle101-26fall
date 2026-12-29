import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import inbox_deadlines as inbox

LINK = "https://send2me.cn/abc/xyz"
DETAILS = "https://workspace.jianguoyun.com/inbox/collect/" + "1"*32 + "/submit"


class Deadlines(unittest.TestCase):
    def test_public_metadata_only(self):
        data = {"duedate": "2026-12-28 11:30:00", "teacher_email": "ignored"}
        with patch.object(inbox, "get", side_effect=[DETAILS, json.dumps({"status":"ok","data":data})]):
            self.assertEqual(inbox.deadline(LINK), "2026-12-28T11:30:00Z")

    def test_dont_follow_external_redirect(self):
        with patch.object(inbox, "get", return_value="https://unrelated.invalid/") as get:
            with self.assertRaises(ValueError):
                inbox.deadline(LINK)
            get.assert_called_once_with(LINK, redirect=True)

    def test_new_extensions_and_outages(self):
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            page = folder/"upload.html"
            page.write_text('<script type="application/json" id="inbox-deadlines"></script>'
                            '<div data-live-inbox="quiz-03"></div>')
            (folder/"catalog.json").write_text('{"homework":[],"exams":[]}')
            original, extended = "2026-12-28T11:30:00Z", "2026-12-29T11:30:00Z"
            with patch.object(inbox, "get", return_value=json.dumps({"uploadUrl": LINK})), \
                 patch.object(inbox, "deadline", side_effect=[original, original, extended, ValueError()]):
                self.assertTrue(inbox.refresh(folder))
                self.assertFalse(inbox.refresh(folder))
                self.assertTrue(inbox.refresh(folder))
                self.assertFalse(inbox.refresh(folder))
            inbox.stage_page(folder)
            self.assertIn(extended, page.read_text())
            self.assertNotIn(original, page.read_text())
