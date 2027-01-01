"""Validate CodeQL output and scheduled catalog patches using the standard library."""
import argparse
import datetime
import json
import math
from pathlib import Path
import re
import subprocess


def require(value, message):
    if not value:
        raise ValueError(message)


def git(*args, text=True):
    return subprocess.check_output(["git", *args], text=text)


def sarif(folder):
    reports = sorted(folder.rglob("*.sarif"))
    require(reports, "missing CodeQL SARIF")
    result_count = high = runs = 0
    for report in reports:
        document = json.loads(report.read_bytes())
        require(document.get("version") == "2.1.0", "invalid SARIF version")
        for run in document["runs"]:
            tool = run["tool"]
            require(tool["driver"]["name"] == "CodeQL", "unexpected analysis tool")
            rules = {}
            for component in [tool["driver"], *tool.get("extensions", [])]:
                for rule in component.get("rules", []):
                    if "security-severity" in rule.get("properties", {}):
                        severity = float(rule["properties"]["security-severity"])
                        require(math.isfinite(severity) and 0 <= severity <= 10, "invalid severity")
                        rules[rule["id"]] = severity
                    elif rule["id"] not in rules:
                        rules[rule["id"]] = None
            require(any(v is not None for v in rules.values()), "missing security rule metadata")
            for inv in run.get("invocations", []):
                require(inv.get("executionSuccessful", True), "unsuccessful analysis")
                require(not any(n.get("level") == "error" for n in inv.get("toolExecutionNotifications", [])), "scanner error")
            for result in run["results"]:
                if result.get("kind") in {"pass", "notApplicable"}:
                    continue
                rule = result.get("ruleId") or result.get("rule", {}).get("id")
                require(rule in rules, "unknown rule in analysis")
                result_count += 1
                if (rules[rule] is not None and rules[rule] >= 7) or result.get("level") == "error":
                    high += 1
                    if re.fullmatch(r"[a-zA-Z0-9/_-]{1,100}", rule):
                        print("Blocking rule:", rule)
                        for loc in result.get("locations", []):
                            physical = loc.get("physicalLocation", {})
                            uri = physical.get("artifactLocation", {}).get("uri", "")
                            # Print only a path known to exist in the tracked checkout.
                            for name in git("ls-files", "-z").split("\0"):
                                if name and re.fullmatch(r"[a-zA-Z0-9/_.-]+", name) and (uri == name or uri.endswith("/" + name)):
                                    line = physical.get("region", {}).get("startLine")
                                    if isinstance(line, int) and 0 < line < 1000000:
                                        print("Location:", name, line)
                                    break
            runs += 1
    require(runs, "missing CodeQL run")
    print(f"CodeQL: {runs} runs; {result_count} reported results; {high} blocking.")
    require(high == 0, "high-severity or error-level static findings")


def validate_patch(folder, base):
    require(re.fullmatch(r"[0-9a-f]{40}", base), "invalid base SHA")
    require({p.name for p in folder.iterdir()} == {"base.sha", "models.patch"}, "unexpected artifact layout")
    require(all(p.is_file() and not p.is_symlink() for p in folder.iterdir()), "non-regular artifact")
    require((folder / "base.sha").read_bytes() == (base + "\n").encode(), "artifact base mismatch")
    require(git("rev-parse", "HEAD").strip() == base, "checkout base mismatch")
    require(not git("status", "--porcelain", "--untracked-files=no").strip(), "dirty checkout")
    patch = folder / "models.patch"
    require(0 < patch.stat().st_size <= 48 * 1024 * 1024, "unexpected patch size")
    # Apply only to the Git index. Never write or execute artifact files in the checkout.
    git("apply", "--cached", "--binary", "--whitespace=nowarn", str(patch))
    changed = set(git("diff", "--cached", "--no-renames", "--name-only", "-z").split("\0")[:-1])
    core = {"src/core/models.json", "src/manifest.json", "manifest.json", "dist/manifest.json",
            "package.json", "package-lock.json", "README.md"}
    require(core <= changed, "incomplete release")
    base_dist = set(git("ls-tree", "-r", "--name-only", base, "--", "dist").splitlines())
    for path in changed:
        require(path in core or path in base_dist or re.fullmatch(r"dist/chunks/[A-Za-z0-9._-]+-[A-Z0-9]{8}\.js", path),
                "file outside catalog update allowlist")
        stage = git("ls-files", "--stage", "--", path).split()
        if stage:
            require(stage[0] == "100644" and stage[2] == "0", "non-regular staged file")
        else:
            require(path in base_dist and path.startswith("dist/chunks/"), "unexpected deletion")

    def blob(ref, path):
        return git("show", ref + ":" + path, text=False)

    old_version = json.loads(blob(base, "package.json"))["version"]
    major, minor, patchnum = (int(s) for s in old_version.split("."))
    new_version = f"{major}.{minor}.{patchnum + 1}"
    for path in ("src/manifest.json", "manifest.json", "dist/manifest.json", "package.json", "package-lock.json"):
        before = json.loads(blob(base, path))
        before["version"] = new_version
        if path == "package-lock.json":
            before["packages"][""]["version"] = new_version
        require(before == json.loads(blob("", path)), "non-version manifest/package/lock change")
    readme = blob(base, "README.md")
    new_readme = re.sub(rb"(?m)^Version " + re.escape(old_version.encode()) + rb"\.",
                        b"Version " + new_version.encode() + b".", readme)
    require(new_readme != readme and new_readme == blob("", "README.md"), "unexpected README change")
    catalog = json.loads(blob("", "src/core/models.json"))
    require(set(catalog) == {"updatedAt", "source", "anthropic", "openai"}, "unexpected catalog fields")
    datetime.date.fromisoformat(catalog["updatedAt"])
    require(catalog["source"] in {"anthropic models endpoint", "openai models endpoint",
                                   "anthropic models endpoint and openai models endpoint"}, "unexpected catalog source")
    for provider in ("anthropic", "openai"):
        models = catalog[provider]
        require(isinstance(models, list) and 0 < len(models) <= 12, "invalid catalog size")
        for model in models:
            require(set(model) == {"id", "name"} and re.fullmatch(r"[A-Za-z0-9._:/-]{1,160}", model["id"])
                    and len(model["name"]) <= 80 and model["name"].isprintable(), "invalid catalog entry")
    print(f"Validated {len(changed)} staged paths for patch version {new_version}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("gate", choices=("sarif", "patch"))
    parser.add_argument("folder", type=Path)
    parser.add_argument("base", nargs="?")
    args = parser.parse_args()
    try:
        if args.gate == "sarif":
            sarif(args.folder)
        else:
            validate_patch(args.folder, args.base)
    except (ValueError, TypeError, KeyError, OSError, subprocess.CalledProcessError) as err:
        # Untrusted report/catalog text may be sensitive; do not reflect values.
        raise SystemExit(f"{args.gate} gate failed ({type(err).__name__})") from None
