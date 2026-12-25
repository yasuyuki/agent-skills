import shutil
import subprocess
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
TEST_FILE = REPO / "tests" / "statechart_out.test.mts"


class StatechartOutTests(unittest.TestCase):
    def test_statechart_out_cases(self):
        node = shutil.which("node")
        self.assertIsNotNone(node, "node is required to run statechart_out.test.ts")
        result = subprocess.run(
            [node, "--disable-warning=ExperimentalWarning", "--test", str(TEST_FILE)],
            cwd=REPO,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            0,
            result.returncode,
            f"statechart_out.test.ts failed (exit {result.returncode}):\n{result.stdout}\n{result.stderr}",
        )


if __name__ == "__main__":
    unittest.main()
