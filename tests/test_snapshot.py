import subprocess
import tempfile
import unittest
from pathlib import Path

import check_skills


class Snapshot(unittest.TestCase):
    def test_ignored_files_stay_out_and_uncommitted_sources_are_checked(self):
        with tempfile.TemporaryDirectory() as temp:
            repo = Path(temp) / "repo"
            for rel, text in ((".gitignore", "node_modules/\n"), ("skills/a/SKILL.md", "committed\n"),
                              ("skills/a/gone.md", "deleted\n"), ("bundles/b/UPSTREAM", "pin\n"), ("README.md", "x\n")):
                (repo / rel).parent.mkdir(parents=True, exist_ok=True)
                (repo / rel).write_text(text, encoding="utf-8")
            subprocess.run(["git", "init", "-q", str(repo)], check=True)
            subprocess.run(["git", "-C", str(repo), "add", "."], check=True, capture_output=True)
            (repo / "skills/a/SKILL.md").write_text("edited\n", encoding="utf-8")
            (repo / "skills/a/gone.md").unlink()
            (repo / "skills/a/日本.md").write_text("new\n", encoding="utf-8")
            (repo / "skills/a/scripts/node_modules/dep").mkdir(parents=True)
            (repo / "skills/a/scripts/node_modules/dep/index.d.ts").write_text("ignored\n", encoding="utf-8")
            copy = check_skills.snapshot(repo, Path(temp) / "copy")
            self.assertEqual(sorted(check_skills.files(copy)), ["bundles/b/UPSTREAM", "skills/a/SKILL.md", "skills/a/日本.md"])
            self.assertEqual((copy / "skills/a/SKILL.md").read_text(encoding="utf-8"), "edited\n")


if __name__ == "__main__":
    unittest.main()
