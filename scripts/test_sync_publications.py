import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import sync_publications as sync


class PublicationTests(unittest.TestCase):
    @patch("sync_publications.subprocess.run")
    @patch("sync_publications.refresh")
    def test_only_deadlines(self, refresh, run):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/"out"
            with patch.dict(os.environ, GITHUB_REPOSITORY="QiuzhenCourse/middle101-26fall",
                            GITHUB_REF="refs/heads/main", GITHUB_OUTPUT=str(path)):
                refresh.return_value = False
                sync.main()
                run.assert_not_called()
                refresh.return_value = True
                sync.main()
                run.assert_called_once_with(["git", "add", "--", "coursework/inbox-deadlines.json"], check=True)
                self.assertEqual(path.read_text(), "changed=false\nchanged=true\n")
                for repo, branch in [("archive/middle101-26fall","main"),("QiuzhenCourse/middle101-26fall","draft")]:
                    os.environ.update(GITHUB_REPOSITORY=repo, GITHUB_REF="refs/heads/"+branch)
                    with self.assertRaises(ValueError):
                        sync.main()
                self.assertEqual(refresh.call_count, 2)
