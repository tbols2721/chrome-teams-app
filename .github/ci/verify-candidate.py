#!/usr/bin/env python3
"""Verify exact candidate Actions contexts before a non-force main push."""
import json
import os
import re
import subprocess
import sys
import time

REQUIRED = frozenset({"Build and test", "Test clean repository root",
                      "Secrets and dependency audit", "CodeQL source analysis"})
RELEASE = "Publish the release"
GIT = ("git", "-c", "core.hooksPath=/dev/null", "-c", "credential.helper=",
       "-c", "credential.helper=!gh auth git-credential")


class GateError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise GateError(message)


def command(*args):
    return subprocess.run(args, check=True, text=True, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, timeout=60).stdout.strip()


class Publisher:
    def __init__(self, repo, base, run, attempt, call=command,
                 clock=time.monotonic, sleep=time.sleep, timeout=2400):
        require(repo == "tbols2721/recap-export", "Unexpected repository.")
        require(re.fullmatch(r"[0-9a-f]{40}", base), "Invalid base SHA.")
        require(all(re.fullmatch(r"[1-9][0-9]{0,19}", x) for x in (run, attempt)),
                "Invalid workflow run or attempt.")
        self.repo, self.base = repo, base
        self.branch = f"automation/catalog-{run}-{attempt}"
        self.ref = f"refs/heads/{self.branch}"
        self.call, self.clock, self.sleep, self.timeout = call, clock, sleep, timeout

    def api(self, path, *args):
        return json.loads(self.call("gh", "api", "--method", "GET",
                                    f"repos/{self.repo}/{path}", *args))

    def main(self):
        return self.api("git/ref/heads/main")["object"]["sha"]

    def remote_candidate(self):
        return self.call(*GIT, "ls-remote", "--heads", "origin", self.ref)

    def exact_ref(self, sha):
        return self.remote_candidate() == f"{sha}\t{self.ref}"

    def runs(self, sha):
        data = self.api("actions/workflows/build.yml/runs", "-f", f"branch={self.branch}",
                        "-f", "event=workflow_dispatch", "-f", "per_page=100")
        runs = data["workflow_runs"]
        require(data["total_count"] == len(runs) and len(runs) <= 1,
                "Ambiguous or duplicate candidate Build runs.")
        if not runs:
            return None
        run = runs[0]
        require(run["event"] == "workflow_dispatch" and run["head_branch"] == self.branch
                and run["head_sha"] == sha and run["path"] == ".github/workflows/build.yml"
                and run["repository"]["full_name"] == self.repo
                and run["head_repository"]["full_name"] == self.repo
                and run["run_attempt"] == 1 and type(run["id"]) is int and run["id"] > 0,
                "Candidate Build identity mismatch.")
        return run

    def verify_checks(self, sha, run_id):
        data = self.api(f"actions/runs/{run_id}/attempts/1/jobs", "-f", "per_page=100")
        jobs = data["jobs"]
        require(data["total_count"] == len(jobs) == len(REQUIRED) + 1
                and {job["name"] for job in jobs} == REQUIRED | {RELEASE},
                "Missing, duplicate or unexpected Build jobs.")
        for job in jobs:
            name, jid = job["name"], job["id"]
            expected = "skipped" if name == RELEASE else "success"
            require(type(jid) is int and jid > 0 and job["run_id"] == run_id
                    and job["run_attempt"] == 1 and job["head_sha"] == sha
                    and job["status"] == "completed" and job["conclusion"] == expected,
                    "Candidate job identity, status or conclusion mismatch.")
            if name == RELEASE:
                continue
            link = re.fullmatch(
                re.escape(f"https://api.github.com/repos/{self.repo}/check-runs/") + r"([1-9][0-9]*)",
                job["check_run_url"],
            )
            require(link, "Unexpected check-run URL.")
            check_id = int(link.group(1))
            check = self.api(f"check-runs/{check_id}")
            require(check["id"] == check_id and check["head_sha"] == sha
                    and check["name"] == name and check["status"] == "completed"
                    and check["conclusion"] == "success"
                    and check["app"]["id"] == 15368
                    and check["app"]["slug"] == "github-actions"
                    and check["details_url"] ==
                    f"https://github.com/{self.repo}/actions/runs/{run_id}/job/{jid}",
                    "Required check-run identity or conclusion mismatch.")

    def wait_for_build(self, sha):
        deadline = self.clock() + self.timeout
        run_id = None
        while self.clock() < deadline:
            run = self.runs(sha)
            if run:
                require(run_id is None or run_id == run["id"], "Candidate Build run changed.")
                run_id = run["id"]
                if run["status"] == "completed":
                    require(run["conclusion"] == "success", "Candidate Build failed.")
                    self.verify_checks(sha, run_id)
                    last = self.runs(sha)
                    require(last and last["id"] == run_id and last["status"] == "completed"
                            and last["conclusion"] == "success", "Candidate Build changed.")
                    return
            self.sleep(15)
        raise GateError("Timed out waiting for candidate Build.")

    def publish(self):
        sha = self.call("git", "rev-parse", "HEAD")
        require(re.fullmatch(r"[0-9a-f]{40}", sha) and sha != self.base,
                "Invalid candidate SHA.")
        require(self.call("git", "rev-list", "--parents", "-n", "1", sha) ==
                f"{sha} {self.base}", "Candidate is not one commit directly above base.")
        require(self.main() == self.base, "Main changed before verification.")
        require(not self.remote_candidate(), "Candidate branch already exists.")
        # Atomically create only if absent. This lease cannot overwrite a ref.
        self.call(*GIT, "push", f"--force-with-lease={self.ref}:",
                  "origin", f"{sha}:{self.ref}")
        try:
            require(self.exact_ref(sha), "Candidate branch changed.")
            self.call("gh", "workflow", "run", "build.yml", "--repo", self.repo,
                      "--ref", self.branch)
            self.wait_for_build(sha)
            require(self.exact_ref(sha), "Candidate branch changed during verification.")
            require(self.main() == self.base, "Main changed during verification.")
            # Never force or bypass main protection. Git rejects concurrent diverging pushes.
            self.call(*GIT, "push", "origin", f"{sha}:refs/heads/main")
            require(self.main() == sha, "Main no longer matches tested candidate.")
            self.call("gh", "workflow", "run", "build.yml", "--repo", self.repo, "--ref", "main")
        finally:
            # Conditional deletion of the temporary ref ONLY. Never delete another head.
            try:
                if self.exact_ref(sha):
                    self.call(*GIT, "push", f"--force-with-lease={self.ref}:{sha}",
                              "origin", f":{self.ref}")
                else:
                    print("Candidate ref changed; leaving it for manual review.", file=sys.stderr)
            except (GateError, subprocess.SubprocessError, OSError, ValueError, KeyError, TypeError):
                print("Candidate cleanup failed; inspect the temporary branch.", file=sys.stderr)


def main():
    try:
        Publisher(os.environ["GITHUB_REPOSITORY"], os.environ["GITHUB_SHA"],
                  os.environ["GITHUB_RUN_ID"], os.environ["GITHUB_RUN_ATTEMPT"]).publish()
    except (GateError, subprocess.SubprocessError, OSError, ValueError, KeyError, TypeError) as exc:
        print(f"::error::{exc}" if isinstance(exc, GateError)
              else "::error::Candidate verification command or response failed.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
