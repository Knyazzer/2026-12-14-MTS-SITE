import argparse
import json
from pathlib import Path
import re
import subprocess
from urllib.request import Request, urlopen

REPO = "Megapolis-Media/2026-12-14-MTS-SITE"
MARKER = Path("/srv/mts-site/.release")
RUNTIME_MARKER = Path("/srv/mts-production/.release")
OWNER_ID = 356184416


def github(route):
    endpoint = f"https://api.github.com/repos/{REPO}/actions/{route}"
    request = Request(endpoint, headers={"Accept": "application/vnd.github+json", "User-Agent": "mts-release"})
    with urlopen(request, timeout=15) as response:
        return json.load(response)


def successful_runs(workflow, revision):
    runs = github(f"workflows/{workflow}/runs?branch=master&head_sha={revision}&per_page=5")["workflow_runs"]
    for run in runs:
        if (run["head_sha"] == revision and run["head_branch"] == "master"
                and run.get("head_repository", {}).get("full_name") == REPO
                and run["event"] in ("push", "workflow_dispatch")
                and run["status"] == "completed" and run["conclusion"] == "success"):
            yield run["id"]


def has_owner_approval(revision):
    for run_id in successful_runs("deploy-production.yml", revision):
        for review in github(f"runs/{run_id}/approvals"):
            if (review["state"] == "approved" and review["user"]["id"] == OWNER_ID
                    and any(env["name"] == "production" for env in review["environments"])):
                return True
    return False


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--runtime", action="store_true", help="Update the PostgreSQL deployment")
    parser.add_argument("--verify-only", action="store_true", help="Check CI and approval without installing")
    args = parser.parse_args(argv)
    marker = RUNTIME_MARKER if args.runtime else MARKER
    installer = "/usr/local/sbin/mts-deploy-runtime" if args.runtime else "/usr/local/sbin/mts-deploy"
    branch = subprocess.check_output(
        ["git", "ls-remote", "--exit-code", f"https://github.com/{REPO}.git", "refs/heads/master"],
        text=True, timeout=25,
    ).strip().split("\t")
    if len(branch) != 2 or branch[1] != "refs/heads/master" or not re.fullmatch(r"[0-9a-f]{40}", branch[0]):
        raise SystemExit("Unexpected master reference")
    revision = branch[0]
    if not args.verify_only and marker.exists() and marker.read_text().strip() == revision:
        return
    if args.runtime and not args.verify_only and not marker.is_file():
        raise SystemExit("Install and verify the first runtime release manually")
    approved = bool(next(successful_runs("check.yml", revision), None)) and has_owner_approval(revision)
    if args.verify_only:
        if not approved:
            raise SystemExit("CI or owner approval pending")
        print(f"Verified approved master {revision}")
    elif approved:
        subprocess.run([installer, revision], check=True, timeout=960)


if __name__ == "__main__":
    main()
