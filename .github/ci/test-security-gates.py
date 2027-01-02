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
CHANGELOG = runpy.run_path(str(Path(__file__).resolve().parents[2] / "scripts/changelog.py"))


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
            "results": [{"ruleId": "sample/rule", "ruleIndex": 0, "rule": {"index": 0, "toolComponent": {"index": 0}}, "level": "warning"}] if results else []}]}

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

    def test_sarif_explicit_extension_cannot_be_shadowed(self):
        doc=self.report("8.1")
        tool=doc["runs"][0]["tool"]
        tool["driver"]["rules"]=[{"id":"sample/rule","properties":{"security-severity":"2.0"}}]
        tool["extensions"].append({"rules":[{"id":"sample/rule","properties":{"security-severity":"1.0"}}]})
        with self.assertRaises(ValueError):
            self.scan(doc)
        # Driver result resolves to the driver, not to a similarly named extension.
        doc["runs"][0]["results"]=[{"ruleId":"sample/rule","ruleIndex":0}]
        self.scan(doc)

    def test_sarif_strict_references(self):
        doc=self.report()
        result=doc["runs"][0]["results"][0]
        for field,bad in (("index",7),("index",-2),("id","other/rule")):
            old=result["rule"].get(field)
            result["rule"][field]=bad
            with self.assertRaises(ValueError):
                self.scan(doc)
            if old is None:
                result["rule"].pop(field)
            else:
                result["rule"][field]=old
        result["rule"]["toolComponent"]["index"]=5
        with self.assertRaises(ValueError):
            self.scan(doc)

    def test_sarif_guid_reference_and_ambiguity(self):
        doc=self.report("8.0")
        run=doc["runs"][0]
        extension=run["tool"]["extensions"][0]
        extension["guid"]="synthetic-pack-guid"
        extension["rules"][0]["guid"]="synthetic-rule-guid"
        run["results"]=[{"rule":{"guid":"synthetic-rule-guid","toolComponent":{"guid":"synthetic-pack-guid"}}}]
        with self.assertRaises(ValueError):
            self.scan(doc)
        extension["rules"][0]["properties"]["security-severity"]="6.0"
        self.scan(doc)
        run["tool"]["extensions"].append(extension)
        with self.assertRaises(ValueError):
            self.scan(doc)

    def test_sarif_error_level_even_if_pass(self):
        doc=self.report()
        result=doc["runs"][0]["results"][0]
        result["level"]="error"
        for kind in ("fail","pass","notApplicable"):
            result["kind"]=kind
            with self.assertRaises(ValueError):
                self.scan(doc)

    def test_sarif_unscored_security_result_fails(self):
        doc=self.report()
        tool=doc["runs"][0]["tool"]
        tool["driver"]["rules"]=[{"id":"other","properties":{"security-severity":"6.0"}}]
        tool["extensions"][0]["rules"][0]["properties"]={"tags":["security"]}
        with self.assertRaises(ValueError):
            self.scan(doc)

    def test_sarif_no_results_collection_fails(self):
        doc=self.report()
        del doc["runs"][0]["results"]
        with self.assertRaises(ValueError):
            self.scan(doc)

    def test_sarif_legacy_driver_and_unknown_extension(self):
        doc=self.report()
        run=doc["runs"][0]
        run["results"]=[{"ruleId":"sample/rule"}]
        with self.assertRaises(ValueError):
            self.scan(doc)
        run["tool"]["driver"]["rules"]=run["tool"]["extensions"][0]["rules"]
        self.scan(doc)

    def test_sarif_default_effective_error(self):
        doc=self.report("3.0")
        run=doc["runs"][0]
        rule=run["tool"]["extensions"][0]["rules"][0]
        rule["defaultConfiguration"]={"level":"error"}
        result=run["results"][0]
        result.pop("level")
        with self.assertRaises(ValueError):
            self.scan(doc)
        result["kind"]="fail"
        with self.assertRaises(ValueError):
            self.scan(doc)
        result["level"]="warning"
        self.scan(doc)  # Explicit result severity takes precedence.
        result["level"]="unsupported"
        with self.assertRaises(ValueError):
            self.scan(doc)

    def test_sarif_default_level_uses_correct_component(self):
        doc=self.report("3.0")
        run=doc["runs"][0]
        run["tool"]["driver"]["rules"]=[{"id":"sample/rule","properties":{"security-severity":"3.0"},
                                        "defaultConfiguration":{"level":"note"}}]
        extension=run["tool"]["extensions"][0]["rules"][0]
        extension["defaultConfiguration"]={"level":"error"}
        result=run["results"][0]
        result.pop("level")
        with self.assertRaises(ValueError):
            self.scan(doc)
        run["results"]=[{"ruleId":"sample/rule","ruleIndex":0}]
        self.scan(doc)

    def test_sarif_applicable_invocation_override_by_component(self):
        doc=self.report("3.0")
        run=doc["runs"][0]
        tool=run["tool"]
        tool["driver"]["rules"]=[{"id":"sample/rule","properties":{"security-severity":"3.0"}}]
        result=run["results"][0]
        result.pop("level")
        result["provenance"]={"invocationIndex":0}
        run["invocations"]=[{"ruleConfigurationOverrides":[
            {"descriptor":{"index":0},"configuration":{"level":"error"}},
            {"descriptor":{"index":0,"toolComponent":{"index":0}},"configuration":{"level":"note"}}
        ]}]
        self.scan(doc)  # Same ID in driver must not override extension.
        run["invocations"][0]["ruleConfigurationOverrides"][1]["configuration"]["level"]="error"
        with self.assertRaises(ValueError):
            self.scan(doc)
        # An explicitly linked, valid invocation can override an error default.
        tool["extensions"][0]["rules"][0]["defaultConfiguration"]={"level":"error"}
        run["invocations"][0]["ruleConfigurationOverrides"][1]["configuration"]["level"]="warning"
        self.scan(doc)
        result["provenance"]["invocationIndex"]=2
        with self.assertRaises(ValueError):
            self.scan(doc)

    def test_sarif_override_ambiguity_and_default_fallback(self):
        doc=self.report("3.0")
        run=doc["runs"][0]
        rule=run["tool"]["extensions"][0]["rules"][0]
        rule["defaultConfiguration"]={"level":"error"}
        result=run["results"][0]
        result.pop("level")
        result["provenance"]={"invocationIndex":0}
        override={"descriptor":{"index":0,"toolComponent":{"index":0}},"configuration":{"enabled":True}}
        run["invocations"]=[{"ruleConfigurationOverrides":[override]}]
        with self.assertRaises(ValueError):
            self.scan(doc)  # Override without a level leaves descriptor default.
        rule["defaultConfiguration"]={"level":"note"}
        self.scan(doc)
        run["invocations"][0]["ruleConfigurationOverrides"].append(override)
        with self.assertRaises(ValueError):
            self.scan(doc)

    def test_sarif_level_and_kind_validation(self):
        doc=self.report("3.0")
        run=doc["runs"][0]
        result=run["results"][0]
        result.pop("level")
        rule=run["tool"]["extensions"][0]["rules"][0]
        rule["defaultConfiguration"]={"level":"error"}
        result["kind"]="pass"
        self.scan(doc)  # No failing result.
        result["kind"]="notApplicable"
        self.scan(doc)
        result["kind"]="unknown"
        with self.assertRaises(ValueError):
            self.scan(doc)
        result["kind"]="fail"
        rule["defaultConfiguration"]={"level":"bogus"}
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
            changelog = {"schema":1,"releases":[{"version":"1.2.3","date":"2026-01-01","changes":[{"kind":"Added","text":"Synthetic initial release."}]}]}
            if ver == "1.2.4":
                changelog = CHANGELOG["append_catalog"](changelog,"1.2.3",ver,data["updatedAt"])
            Path("dist/changelog").mkdir(parents=True,exist_ok=True)
            for name, raw in (("changelog.json",CHANGELOG["canonical"](changelog)),("CHANGELOG.md",CHANGELOG["markdown"](changelog)),("dist/changelog/history.json",CHANGELOG["canonical"](changelog)),("dist/changelog/index.html",CHANGELOG["page"](changelog))):
                Path(name).write_bytes(raw)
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
        if fault == "history":
            p=Path("changelog.json"); obj=json.loads(p.read_bytes());obj["releases"][1]["changes"][0]["text"]="Rewritten past release.";p.write_bytes(CHANGELOG["canonical"](obj))
        if fault == "history_html":
            p=Path("dist/changelog/index.html");p.write_bytes(p.read_bytes()+b"untrusted")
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


for fault in ("script", "metadata", "symlink", "catalog", "extra", "stale", "history", "history_html"):
    setattr(Gates, "test_reject_" + fault, invalid_patch(fault))


if __name__ == "__main__":
    unittest.main()
