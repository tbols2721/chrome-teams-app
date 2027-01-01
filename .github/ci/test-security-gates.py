"""Offline fixtures; do not call model providers or use credentials."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest

GATES = runpy.run_path(str(Path(__file__).with_name("security-gates.py")))
CHECK = GATES["validate_patch"]
SARIF = GATES["sarif"]


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


class Gates(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name)
        self.artifact = self.folder / "artifact"
        self.artifact.mkdir()

    def report(self, severity="6.9", results=True):
        return {"version": "2.1.0", "runs": [{"tool": {"driver": {"name": "CodeQL"}, "extensions": [
            {"rules": [{"id": "sample/rule", "properties": {"security-severity": severity}}]}]},
            "results": [{"ruleId": "sample/rule", "level": "warning"}] if results else []}]}

    def scan(self, doc):
        (self.folder / "result.sarif").write_text(json.dumps(doc))
        SARIF(self.folder)

    def test_sarif_empty_results(self):
        self.scan(self.report(results=False))

    def test_sarif_nonblocking_finding(self):
        self.scan(self.report())

    def test_sarif_high_warning(self):
        with self.assertRaises(ValueError):
            self.scan(self.report("7.0"))

    def test_sarif_no_report(self):
        with self.assertRaises(ValueError):
            SARIF(self.folder)

    def test_sarif_malformed(self):
        with self.assertRaises(ValueError):
            self.scan({"version": "2.1.0", "runs": []})

    def test_sarif_missing_rule(self):
        doc = self.report()
        doc["runs"][0]["results"][0]["ruleId"] = "not-analyzed"
        with self.assertRaises(ValueError):
            self.scan(doc)

    def test_sarif_failing_invocation(self):
        doc = self.report()
        doc["runs"][0]["invocations"] = [{"executionSuccessful": False}]
        with self.assertRaises(ValueError):
            self.scan(doc)

    def patch(self, fault=None):
        repo = self.folder / "repo"
        repo.mkdir()
        cwd = Path.cwd()
        os.chdir(repo)
        self.addCleanup(os.chdir, cwd)
        git("init", "--quiet")
        model = {"updatedAt": "2026-01-01", "source": "openai models endpoint",
                 "openai": [{"name": "Example", "id": "example"}],
                 "anthropic": [{"name": "Example", "id": "example"}]}
        def write(ver, data):
            for name in ("src/manifest.json", "manifest.json", "dist/manifest.json", "package.json",
                         "package-lock.json", "src/core/models.json", "README.md"):
                p = Path(name)
                p.parent.mkdir(exist_ok=True, parents=True)
                obj = ({"packages": {"": {"version": ver}}, "version": ver} if name == "package-lock.json"
                       else data if name == "src/core/models.json" else {"version": ver})
                p.write_text("Version " + ver + ". Note.\n" if name == "README.md" else json.dumps(obj) + "\n")
        write("1.2.3", model)
        git("add", ".")
        git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "base")
        base = git("rev-parse", "HEAD")
        model["openai"][0]["id"] = "example-2"
        write("1.2.4", model)
        if fault == "script":
            Path("scripts").mkdir()
            Path("scripts/extra.sh").touch()
        if fault == "metadata":
            Path("package.json").write_text('{"version":"1.2.4","description":"unrelated"}\n')
        if fault == "symlink":
            p = Path("dist/chunks/example-AAAAAAAA.js")
            p.parent.mkdir()
            p.symlink_to("outside")
        if fault == "catalog":
            src = Path("src/core/models.json")
            src.write_text(json.dumps({"unexpected": 1}))
        git("add", ".")
        with (self.artifact / "models.patch").open("wb") as f:
            subprocess.run(["git", "diff", "--cached", "--binary", "--full-index", "--no-renames"], stdout=f, check=True)
        (self.artifact / "base.sha").write_text((base if fault != "stale" else "0" * 40) + "\n")
        if fault == "extra":
            (self.artifact / "extra").touch()
        git("restore", "--source=HEAD", "--staged", "--worktree", ".")
        CHECK(self.artifact, base)
        self.assertEqual(json.loads(Path("package.json").read_text())["version"], "1.2.3")
        self.assertEqual(json.loads(git("show", ":package.json"))["version"], "1.2.4")

    def test_valid_patch_index_only(self):
        self.patch()


def invalid_patch(fault):
    def test(self):
        with self.assertRaises(ValueError):
            self.patch(fault)
    return test


for fault in ("script", "metadata", "symlink", "catalog", "extra", "stale"):
    setattr(Gates, "test_reject_" + fault, invalid_patch(fault))


if __name__ == "__main__":
    unittest.main()
