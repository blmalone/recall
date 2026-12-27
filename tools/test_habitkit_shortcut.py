"""Check the generic download without an Apple account or real backup files."""

import plistlib
import subprocess
import sys
import unittest
from pathlib import Path

generator = Path(__file__).with_name("habitkit-shortcut.py")
origin = "https://dashboard.example.org"


class ShortcutTest(unittest.TestCase):
    def test_only_the_installing_user_supplies_a_folder_and_code(self):
        binary = subprocess.check_output([sys.executable, generator, origin])
        workflow = plistlib.loads(binary)
        actions = workflow["WFWorkflowActions"]
        questions = workflow["WFWorkflowImportQuestions"]
        folder, code = [
            actions[item["ActionIndex"]]["WFWorkflowActionParameters"]
            for item in questions
        ]
        self.assertEqual(
            [q["ParameterKey"] for q in questions], ["WFFolder", "WFTextActionText"]
        )
        self.assertNotIn("WFFolder", folder)
        self.assertFalse(folder["Recursive"])
        self.assertEqual(code["WFTextActionText"], "")

        requests = []
        for i, action in enumerate(actions):
            if (
                action["WFWorkflowActionIdentifier"]
                != "is.workflow.actions.downloadurl"
            ):
                continue
            params = action["WFWorkflowActionParameters"]
            self.assertEqual(params["WFURL"], origin + "/api/habitkit/sync")
            headers = params["WFHTTPHeaders"]["Value"]["WFDictionaryFieldValueItems"]
            fields = {
                h["WFKey"]["Value"]["string"]: h["WFValue"]["Value"] for h in headers
            }
            self.assertEqual(set(fields), {"Authorization", "X-Baseline-Backup"})
            auth = fields["Authorization"]
            self.assertEqual(auth["string"], "Bearer \ufffc")
            self.assertEqual(
                auth["attachmentsByRange"]["{7, 1}"]["OutputUUID"], code["UUID"]
            )
            requests.append(params["WFHTTPMethod"])
            if params["WFHTTPMethod"] == "GET":
                self.assertNotIn("WFRequestVariable", params)
            else:
                previous = actions[i - 1]["WFWorkflowActionParameters"]
                self.assertEqual(previous["WFConditionalActionString"], "upload")
                self.assertEqual(params["WFHTTPBodyType"], "File")
                self.assertEqual(
                    params["WFRequestVariable"]["Value"]["VariableName"],
                    "Latest backup",
                )
        self.assertEqual(requests, ["GET", "POST"])

    def test_no_insecure_or_personalized_endpoint(self):
        for url in ("http://insecure.example", origin + "/path", origin + "?secret=x"):
            result = subprocess.run(
                [sys.executable, generator, url], capture_output=True, check=False
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(result.stdout)


if __name__ == "__main__":
    unittest.main()
