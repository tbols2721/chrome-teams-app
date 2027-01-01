#!/usr/bin/env python3
"""Synthetic Git/GitHub fixtures; never invoke real Git, gh or providers."""
import importlib.util
import json
import os
import tempfile
from pathlib import Path
import subprocess
import unittest

spec = importlib.util.spec_from_file_location("candidate", Path(__file__).with_name("verify-candidate.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
BASE, SHA, OTHER = "a" * 40, "b" * 40, "c" * 40
REPO = "tbols2721/recap-export"
BRANCH = "automation/catalog-123-1"
REF = f"refs/heads/{BRANCH}"


class Fixture:
    def __init__(self):
        self.main, self.ref, self.now = BASE, None, 0
        self.calls, self.dispatches = [], []
        self.run = {"id": 1, "run_attempt": 1, "event": "workflow_dispatch",
                    "head_branch": BRANCH, "head_sha": SHA,
                    "path": ".github/workflows/build.yml",
                    "repository": {"full_name": REPO}, "head_repository": {"full_name": REPO},
                    "status": "completed", "conclusion": "success"}
        self.jobs = []
        self.checks = {}
        for jid, name in enumerate(sorted(module.REQUIRED | {module.RELEASE}), 10):
            conclusion = "skipped" if name == module.RELEASE else "success"
            self.jobs.append({"id": jid, "name": name, "run_id": 1, "run_attempt": 1,
                              "head_sha": SHA, "status": "completed", "conclusion": conclusion,
                              "check_run_url": f"https://api.github.com/repos/{REPO}/check-runs/{jid}"})
            self.checks[jid] = {"id": jid, "name": name, "head_sha": SHA,
                                "status": "completed", "conclusion": conclusion,
                                "app": {"id": 15368, "slug": "github-actions"},
                                "details_url": f"https://github.com/{REPO}/actions/runs/1/job/{jid}"}
        self.duplicate = False
        self.absent = False
        self.change_main = False
        self.change_ref = False
        self.push_race = False
        self.create_race = False
        self.complete_on_sleep = False
        self.duplicate_after_checks = False

    def clock(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds
        if self.complete_on_sleep:
            self.run["status"] = "completed"

    def call(self, *args):
        self.calls.append(args)
        if args[:2] == ("git", "rev-parse"):
            return SHA
        if args[:2] == ("git", "rev-list"):
            return f"{SHA} {BASE}"
        if args[:len(module.GIT)] == module.GIT:
            tail = args[len(module.GIT):]
            if tail[0] == "ls-remote":
                return f"{self.ref}\t{REF}" if self.ref else ""
            if tail[-1] == f"{SHA}:{REF}":
                assert f"--force-with-lease={REF}:" in tail
                if self.create_race:
                    self.ref = OTHER
                    raise subprocess.CalledProcessError(1, args)
                self.ref = SHA
                return ""
            if tail[-1] == f":{REF}":
                assert f"--force-with-lease={REF}:{SHA}" in tail
                if self.ref == SHA:
                    self.ref = None
                return ""
            if tail[-1] == f"{SHA}:refs/heads/main":
                assert tail == ("push", "origin", f"{SHA}:refs/heads/main")
                if self.push_race:
                    self.main = OTHER
                    raise subprocess.CalledProcessError(1, args)
                self.main = SHA
                return ""
        if args[:3] == ("gh", "workflow", "run"):
            self.dispatches.append(args[-1])
            return ""
        if args[:4] == ("gh", "api", "--method", "GET"):
            path = args[4].removeprefix(f"repos/{REPO}/")
            if path == "git/ref/heads/main":
                return json.dumps({"object": {"sha": self.main}})
            if path == "actions/workflows/build.yml/runs":
                runs = [] if self.absent else [self.run] * (2 if self.duplicate else 1)
                return json.dumps({"total_count": len(runs), "workflow_runs": runs})
            if path == "actions/runs/1/attempts/1/jobs":
                if self.duplicate_after_checks:
                    self.duplicate = True
                if self.change_main:
                    self.main = OTHER
                if self.change_ref:
                    self.ref = OTHER
                return json.dumps({"total_count": len(self.jobs), "jobs": self.jobs})
            if path.startswith("check-runs/"):
                return json.dumps(self.checks[int(path.split("/")[-1])])
        raise AssertionError(args)

    def publish(self):
        return module.Publisher(REPO, BASE, "123", "1", self.call, self.clock,
                                self.sleep, timeout=30).publish()


class Tests(unittest.TestCase):
    def fail_closed(self, fixture):
        with self.assertRaises((module.GateError, subprocess.CalledProcessError)):
            fixture.publish()
        self.assertNotIn("main", fixture.dispatches)
        self.assertNotEqual(fixture.main, SHA)

    def test_success_exact_contexts_before_main(self):
        f = Fixture()
        f.publish()
        self.assertEqual(f.main, SHA)
        self.assertIsNone(f.ref)
        self.assertEqual(f.dispatches, [BRANCH, "main"])
        main_push = next(i for i, a in enumerate(f.calls) if a[-1] == f"{SHA}:refs/heads/main")
        self.assertEqual(sum(a[4].startswith(f"repos/{REPO}/check-runs/")
                             for a in f.calls[:main_push] if a[:4] == ("gh", "api", "--method", "GET")), 4)

    def test_failed_build_and_timeout(self):
        for absent in (True, False):
            f = Fixture()
            f.absent = absent
            f.run["conclusion"] = "failure"
            self.fail_closed(f)
            self.assertIsNone(f.ref)

    def test_poll_in_progress_and_recheck_duplicates(self):
        f = Fixture()
        f.run["status"] = "in_progress"
        f.complete_on_sleep = True
        f.publish()
        self.assertGreater(f.now, 0)
        self.assertEqual(f.main, SHA)
        f = Fixture()
        f.duplicate_after_checks = True
        self.fail_closed(f)
        self.assertIsNone(f.ref)

    def test_duplicate_run_and_wrong_head(self):
        for mutation in ("duplicate", "head_sha", "event", "path", "run_attempt", "head_repository"):
            f = Fixture()
            if mutation == "duplicate":
                f.duplicate = True
            else:
                f.run[mutation] = {"full_name": "other/repo"} if mutation == "head_repository" else OTHER
            self.fail_closed(f)

    def test_missing_duplicate_or_failed_contexts(self):
        for mutation in ("missing", "duplicate", "failed", "wrong_sha", "release"):
            f = Fixture()
            if mutation == "missing":
                f.jobs.pop()
            elif mutation == "duplicate":
                f.jobs[1] = f.jobs[0]
            elif mutation == "failed":
                f.jobs[0]["conclusion"] = "failure"
            elif mutation == "wrong_sha":
                f.jobs[0]["head_sha"] = OTHER
            else:
                next(j for j in f.jobs if j["name"] == module.RELEASE)["conclusion"] = "success"
            self.fail_closed(f)

    def test_mismatched_check_context_identity(self):
        for key, value in (("app", {"id": 42, "slug": "github-actions"}),
                           ("head_sha", OTHER), ("name", "unrelated"),
                           ("conclusion", "neutral"), ("details_url", "https://example.com")):
            f = Fixture()
            jid = next(j["id"] for j in f.jobs if j["name"] != module.RELEASE)
            f.checks[jid][key] = value
            self.fail_closed(f)

    def test_untrusted_check_run_url(self):
        f = Fixture()
        job = next(j for j in f.jobs if j["name"] != module.RELEASE)
        job["check_run_url"] = "https://untrusted.example/check-runs/10"
        self.fail_closed(f)

    def test_concurrent_main_and_branch_changes(self):
        f = Fixture()
        f.change_main = True
        self.fail_closed(f)
        self.assertIsNone(f.ref)
        f = Fixture()
        f.change_ref = True
        self.fail_closed(f)
        self.assertEqual(f.ref, OTHER)
        f = Fixture()
        f.push_race = True
        self.fail_closed(f)
        self.assertEqual(f.main, OTHER)

    def test_real_local_git_lease_and_nonforce(self):
        # Exercise Git's actual atomic-ref behavior against a synthetic bare
        # repository. No GitHub or provider endpoint is contacted.
        with tempfile.TemporaryDirectory() as temp:
            folder = Path(temp)
            source, remote = folder / "source", folder / "remote"
            env = dict(os.environ, GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull)

            def git(*args, cwd=None, success=True):
                result = subprocess.run(
                    ["git", "-c", "core.hooksPath=/dev/null", "-c", "user.name=Fixture",
                     "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false",
                     *args], cwd=cwd, env=env, text=True, capture_output=True, timeout=15,
                )
                self.assertEqual(result.returncode == 0, success, result.stderr)
                return result.stdout.strip()

            git("init", "--bare", str(remote))
            git("init", "-b", "main", str(source))
            git("commit", "--allow-empty", "-m", "base", cwd=source)
            base = git("rev-parse", "HEAD", cwd=source)
            git("push", str(remote), "HEAD:refs/heads/main", cwd=source)
            git("commit", "--allow-empty", "-m", "candidate", cwd=source)
            candidate = git("rev-parse", "HEAD", cwd=source)
            git("push", f"--force-with-lease={REF}:", str(remote), f"{candidate}:{REF}", cwd=source)
            git("commit", "--allow-empty", "-m", "other", cwd=source)
            other = git("rev-parse", "HEAD", cwd=source)
            git("push", f"--force-with-lease={REF}:", str(remote), f"{other}:{REF}", cwd=source, success=False)
            git("push", f"--force-with-lease={REF}:{other}", str(remote), f":{REF}", cwd=source, success=False)
            self.assertEqual(git("rev-parse", REF, cwd=remote), candidate)
            git("push", f"--force-with-lease={REF}:{candidate}", str(remote), f":{REF}", cwd=source)
            git("checkout", "--detach", base, cwd=source)
            git("commit", "--allow-empty", "-m", "concurrent main", cwd=source)
            concurrent = git("rev-parse", "HEAD", cwd=source)
            git("push", str(remote), "HEAD:refs/heads/main", cwd=source)
            git("push", str(remote), f"{candidate}:refs/heads/main", cwd=source, success=False)
            self.assertEqual(git("rev-parse", "refs/heads/main", cwd=remote), concurrent)

    def test_existing_branch_and_stale_base(self):
        f = Fixture()
        f.ref = OTHER
        self.fail_closed(f)
        self.assertEqual(f.ref, OTHER)
        f = Fixture()
        f.create_race = True
        self.fail_closed(f)
        self.assertEqual(f.ref, OTHER)
        f = Fixture()
        f.main = OTHER
        self.fail_closed(f)
        self.assertFalse(f.dispatches)


if __name__ == "__main__":
    unittest.main()
