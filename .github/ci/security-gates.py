"""Validate CodeQL output and scheduled catalog patches using the standard library."""
import argparse
import datetime
import json
import math
from pathlib import Path
import re
import runpy
import subprocess


def require(value, message):
    if not value:
        raise ValueError(message)


def git(*args, text=True):
    return subprocess.check_output(["git", *args], text=text)


def resolve(items, index, field, value):
    """Find one descriptor by explicit index or an unambiguous identifier."""
    require(isinstance(items,list), "invalid SARIF descriptor list")
    if index is not None:
        require(type(index) is int and 0 <= index < len(items), "invalid SARIF reference index")
        item=items[index]
        require(value is None or item.get(field)==value, "inconsistent SARIF reference")
        return item
    require(isinstance(value,str) and bool(value), "missing SARIF descriptor identifier")
    matches=[item for item in items if item.get(field)==value]
    require(len(matches)==1, "unknown or ambiguous SARIF reference")
    return matches[0]


def index_value(value):
    require(type(value) is int and value >= -1, "invalid SARIF reference index")
    return None if value == -1 else value


def rule_for(tool,result):
    # SARIF 2.1.0 §§3.27.7, 3.52 and 3.54: default to the driver unless
    # an explicit toolComponent index/GUID identifies a query-pack extension.
    driver=tool["driver"]
    extensions=tool.get("extensions",[])
    ref=result.get("rule",{})
    component_ref=ref.get("toolComponent",{})
    component_index=index_value(component_ref.get("index",-1))
    component_guid=component_ref.get("guid")
    if component_index is not None:
        component=resolve(extensions,component_index,"guid",component_guid)
    elif component_guid is not None:
        component=resolve([driver,*extensions],None,"guid",component_guid)
    else:
        component=driver
    require("name" not in component_ref or component_ref["name"]==component.get("name"),
            "inconsistent SARIF component name")
    result_id=result.get("ruleId")
    ref_id=ref.get("id",result_id)
    require(result_id is None or result_id==ref_id, "inconsistent SARIF rule ID")
    result_index=index_value(result.get("ruleIndex",-1))
    ref_index=index_value(ref.get("index",result.get("ruleIndex",-1)))
    require(result_index is None or result_index==ref_index, "inconsistent SARIF rule index")
    guid=ref.get("guid")
    rules=component.get("rules",[])
    if ref_index is not None or guid is not None:
        rule=resolve(rules,ref_index,"guid",guid)
        if ref_id is not None and rule["id"]!=ref_id:
            require(isinstance(ref_id,str) and ref_id.rpartition("/")[0]==rule["id"],
                    "inconsistent SARIF rule descriptor ID")
    else:
        rule=resolve(rules,None,"id",ref_id)
    return rule


def severity_for(rule):
    props=rule.get("properties",{})
    if "security-severity" not in props:
        return None
    raw=props["security-severity"]
    require(not isinstance(raw,bool), "invalid severity")
    severity=float(raw)
    require(math.isfinite(severity) and 0 <= severity <= 10, "invalid severity")
    return severity


def checked_level(level):
    require(isinstance(level,str) and level in {"none","note","warning","error"},
            "invalid SARIF level")
    return level


def effective_level(run, result, rule):
    """SARIF 2.1.0 §3.27.10: explicit, invocation override, descriptor default, warning."""
    kind=result.get("kind","fail")
    require(isinstance(kind,str) and kind in {"fail","pass","open","informational","notApplicable","review"},
            "invalid SARIF result kind")
    if "level" in result:
        level=checked_level(result["level"])
        # Incorrect kind/level combinations are malformed; never let an error
        # masquerade as a successful or inapplicable result.
        require((kind=="fail" and level!="none") or (kind!="fail" and level=="none"),
                "inconsistent SARIF result kind and level")
        return level
    if kind!="fail":
        return "none"
    # A provenance index explicitly ties this result to its invocation.
    invocation_index=index_value(result.get("provenance",{}).get("invocationIndex",-1))
    if invocation_index is not None:
        invocations=run.get("invocations",[])
        require(isinstance(invocations,list) and invocation_index<len(invocations),
                "invalid SARIF invocation index")
        inv=invocations[invocation_index]
        overrides=inv.get("ruleConfigurationOverrides",[])
        require(isinstance(overrides,list),"invalid SARIF configuration overrides")
        matched=[]
        for override in overrides:
            target=rule_for(run["tool"],{"rule":override["descriptor"]})
            config=override["configuration"]
            require(isinstance(config,dict),"invalid SARIF rule configuration")
            if "level" in config:
                checked_level(config["level"])
            if target is rule:
                matched.append(config)
        require(len(matched)<=1,"ambiguous SARIF configuration override")
        if matched and "level" in matched[0]:
            level=checked_level(matched[0]["level"])
            require(level!="none","invalid failing-result override level")
            return level
    default=rule.get("defaultConfiguration",{})
    require(isinstance(default,dict),"invalid SARIF default configuration")
    level=checked_level(default.get("level","warning"))
    require(level!="none","invalid failing-result default level")
    return level


def sarif(folder):
    reports = sorted(folder.rglob("*.sarif"))
    require(reports, "missing CodeQL SARIF")
    result_count = high = runs = 0
    for report in reports:
        document = json.loads(report.read_bytes())
        require(document.get("version") == "2.1.0", "invalid SARIF version")
        require(isinstance(document.get("runs"),list) and document["runs"], "missing analysis runs")
        for run in document["runs"]:
            tool=run["tool"]
            require(tool["driver"]["name"]=="CodeQL", "unexpected analysis tool")
            descriptors=[rule for component in [tool["driver"],*tool.get("extensions",[])]
                         for rule in component.get("rules",[])]
            scores=[severity_for(rule) for rule in descriptors]
            require(any(score is not None for score in scores), "missing security rule metadata")
            for inv in run.get("invocations",[]):
                require(inv.get("executionSuccessful",True), "unsuccessful analysis")
                for field in ("toolExecutionNotifications","toolConfigurationNotifications"):
                    require(not any(n.get("level")=="error" for n in inv.get(field,[])), "scanner error")
            require(isinstance(run.get("results"),list), "missing CodeQL results")
            for result in run["results"]:
                rule=rule_for(tool,result)
                severity=severity_for(rule)
                tags=rule.get("properties",{}).get("tags",[])
                require(severity is not None or "security" not in tags, "missing severity for security result")
                # Error-level results always block; pass/notApplicable cannot conceal an error.
                level=effective_level(run,result,rule)
                if result.get("kind") in {"pass","notApplicable"} and level != "error":
                    continue
                result_count += 1
                if (severity is not None and severity>=7) or level=="error":
                    high += 1
                    # Do not reflect untrusted messages or source snippets into logs.
                    for loc in result.get("locations",[]):
                        physical=loc.get("physicalLocation",{})
                        uri=physical.get("artifactLocation",{}).get("uri","")
                        line=physical.get("region",{}).get("startLine")
                        if (isinstance(uri,str) and re.fullmatch(r"[A-Za-z0-9_.@/%+\-]{1,500}",uri)
                                and not uri.startswith("/") and type(line) is int and line>0
                                and re.fullmatch(r"[A-Za-z0-9._/\-]+",rule["id"])):
                            print(f"Blocking CodeQL rule {rule['id']} at {uri}:{line}")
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
            "package.json", "package-lock.json", "README.md", "changelog.json", "CHANGELOG.md",
            "dist/changelog/history.json", "dist/changelog/index.html"}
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
    # Load only trusted base code, not a script from the staged patch. The
    # catalog update may add precisely one fixed note; earlier notes are immutable.
    changelog = runpy.run_path(str(Path(__file__).resolve().parents[2] / "scripts/changelog.py"))
    before = changelog["parse"](blob(base, "changelog.json"))
    require(blob(base, "changelog.json") == changelog["canonical"](before), "base changelog not canonical")
    expected = changelog["append_catalog"](before, old_version, new_version, catalog["updatedAt"])
    for path, data in (("changelog.json", changelog["canonical"](expected)),
                       ("CHANGELOG.md", changelog["markdown"](expected)),
                       ("dist/changelog/history.json", changelog["canonical"](expected)),
                       ("dist/changelog/index.html", changelog["page"](expected))):
        require(blob("", path) == data, "catalog changelog postimage differs from trusted append")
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
