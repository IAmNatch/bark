"""Combine independent observations without assigning a blanket compatibility score."""

import csv
import json
import platform
import re
import sys
from pathlib import Path

from lab import HERE, RANKING, SERVICES, uses_rules

SOURCE = "https://www.extmap.com/most-popular-chrome-extensions"
ENGINES = ("chromium", "webkit")


def observed(value):
    return "yes" if value is True else "no" if value is False else "unknown"


def blocked(page, hits):
    # Require both a working control resource and a missing request at the server.
    if not page or not page.get("control") or "/neutral.js" not in hits:
        return "unknown"
    if page.get("error") and not page.get("ad") and "/pogoadkit.js" not in hits:
        return "yes"
    return "no" if "/pogoadkit.js" in hits else "unknown"


def background(run):
    if any("background content failed" in message.lower() for message in run.get("errors", [])):
        return "error"
    if run.get("workerError"):
        return "timeout" if "timedout" in run["workerError"].lower() else "error"
    return observed(run.get("worker"))


def worker_trace(run, manifest):
    if run.get("error"):
        return "Probe failed: " + run["error"], ""
    events = run.get("events", [])
    entry = manifest.get("background", {}).get("service_worker", "").lstrip("/")
    for kind, message, stack in events:
        if kind not in ("error", "rejection"):
            continue
        location = re.search(r"chrome-extension://[a-p]{32}/([^\n]+?):(\d+):(\d+)", stack)
        frame = ""
        if location:
            file, line, column = location.groups()
            offset = run["addedLines"] if file == entry else 0
            frame = f"{file}:{int(line) - offset}:{column}" if int(line) > offset else "probe"
        return f"{kind}: {message}", frame
    return ("Listener started, no exception captured" if events else "No trace received"), ""


def marker(run):
    page = run.get("page", {})
    return observed(page.get("marker")) if page.get("control") else "unknown"


def popup_status(run, manifest, extension_id):
    if not manifest.get("action", {}).get("default_popup"):
        return ""
    popup = run.get("popup") or {}
    return observed(popup.get("populated") and popup.get("id") == extension_id)


def populate(row, engine, manifest, runs):
    run = runs[engine]
    api = run.get("api") or {}
    permissions = manifest.get("permissions", [])
    hits = run.get("hits", [])
    fields = {
        "loaded": observed(run.get("loaded")),
        "worker": background(run) if manifest.get("background") else "",
        "popup": popup_status(run, manifest, row["id"]),
        "storage": observed(api.get("storage")) if "storage" in permissions else "",
        "tab_url": observed(api.get("tab")),
        "execute_script": observed(api.get("injection")) if "scripting" in permissions else "",
        "content_script": marker(runs[engine + "-scripts"]) if engine + "-scripts" in runs else "",
        "fixture": observed(run.get("page", {}).get("control")),
        "dom_change": observed(run.get("page", {}).get("changed")),
        "dark_reader": observed(run.get("page", {}).get("dark"))
        if row["id"] == "eimadpbcbfnmbkopoojfekhnkhdbieeh"
        else "",
        "cold_block": blocked(run.get("page"), run.get("coldHits", hits)),
        "warm_block": blocked(run.get("warm"), hits) if uses_rules(manifest) else "",
        "granted": " ".join(
            sorted(
                p if isinstance(p, str) else json.dumps(p, sort_keys=True) for p in api["grants"]
            )
        )
        if isinstance(api.get("grants"), list)
        else "",
        "notes": " | ".join(
            dict.fromkeys(
                [
                    *run.get("errors", []),
                    *run.get("parseErrors", []),
                    *(f"{k} {v}" for k, v in run.items() if k.endswith("Error") or k == "error"),
                ]
            )
        ),
        "retry": runs.get(engine + "-first", {}).get("error", ""),
    }
    row.update({engine + "_" + k: v for k, v in fields.items()})


def trial_fields(runs, manifest):
    trial = runs.get("webkit-compat", {})
    diagnostic = runs.get("webkit-compat-trace")
    eligible = bool(manifest.get("background", {}).get("service_worker"))
    if eligible and not trial:
        raise ValueError("Missing WebKit worker trial")
    worker = background(trial) if eligible else ""
    if (
        (runs["webkit"].get("workerError") or trial.get("workerError"))
        and eligible
        and not diagnostic
    ):
        raise ValueError("Missing worker trial diagnostic")
    exception, location = worker_trace(diagnostic, manifest) if diagnostic else ("", "")
    recovered = worker == "yes" and runs["webkit"].get("workerError")
    page_exception, page_location = (
        worker_trace(runs["webkit-page-trace"], manifest) if recovered else ("", "")
    )
    late = runs.get("webkit-block-confirm")
    hits = trial.get("hits", [])
    required = manifest.get("permissions", [])
    storage = worker == "yes" and "storage" in required
    idle = worker == "yes" and "idle" in required
    management = worker == "yes" and "management" in required
    downloads = worker == "yes" and "downloads" in required
    proxy = worker == "yes" and "proxy" in required
    offscreen = worker == "yes" and "offscreen" in required
    services = worker == "yes" and SERVICES.intersection(required)
    activity = trial.get("offscreenActivity", {})
    return {
        "control_worker": background(runs["webkit-control"]) if "webkit-control" in runs else "",
        "trial_worker": worker,
        "trial_popup": popup_status(trial, manifest, trial.get("id")) if eligible else "",
        "trial_late_block": blocked(late.get("warm"), late.get("hits", [])) if late else "",
        "trial_retest": background(runs["webkit-compat-confirm"]) if recovered else "",
        "trial_exception": exception,
        "trial_location": location,
        "trial_page_exception": page_exception,
        "trial_page_location": page_location,
        "trial_identity_reads": trial.get("identityReads", "")
        if worker == "yes" and "identity" in required
        else "",
        "trial_redirects": trial.get("redirects", "")
        if worker == "yes" and "identity" in required
        else "",
        "trial_privacy_reads": trial.get("privacyReads", "")
        if worker == "yes" and "privacy" in required
        else "",
        "trial_group_queries": trial.get("groupQueries", "")
        if worker == "yes" and "tabGroups" in required
        else "",
        "trial_alarm_copy": observed(trial.get("alarmCopy"))
        if worker == "yes" and "alarms" in required
        else "",
        "trial_service_cycle": observed(trial.get("serviceCycle")) if services else "",
        "trial_service_events": trial.get("serviceEvents", "") if services else "",
        "trial_local_sockets": trial.get("localSockets", "") if worker == "yes" else "",
        "trial_self_reads": trial.get("selfReads", "") if worker == "yes" else "",
        "trial_management": observed(trial.get("management")) if management else "",
        "trial_catalog_reads": trial.get("catalogReads", "") if management else "",
        "trial_management_cycle": observed(trial.get("managementCycle")) if management else "",
        "trial_management_events": trial.get("managementEvents", "") if management else "",
        "trial_downloads": observed(trial.get("downloads")) if downloads else "",
        "trial_download_searches": trial.get("downloadSearches", "") if downloads else "",
        "trial_download_calls": trial.get("downloadCalls", "") if downloads else "",
        "trial_download_cycle": observed(trial.get("downloadCycle")) if downloads else "",
        "trial_download_state": trial.get("fixtureState", "") if downloads else "",
        "trial_download_events": trial.get("downloadEvents", "") if downloads else "",
        "trial_filename_events": trial.get("filenameEvents", "") if downloads else "",
        "trial_proxy": observed(trial.get("proxy")) if proxy else "",
        "trial_proxy_reads": trial.get("proxyReads", "") if trial.get("proxy") else "",
        "trial_proxy_writes": trial.get("proxyWrites", "") if trial.get("proxy") else "",
        "trial_offscreen": observed(trial.get("offscreen")) if offscreen else "",
        "trial_offscreen_requests": activity.get("requests", ""),
        "trial_offscreen_opened": activity.get("opened", ""),
        "trial_offscreen_closed": activity.get("closed", ""),
        "trial_managed": observed(trial.get("managed")) if storage else "",
        "trial_policy_reads": trial.get("policyReads", "") if trial.get("managed") else "",
        "trial_idle": observed(trial.get("idle")) if idle else "",
        "trial_idle_cycle": observed(trial.get("idleCycle")) if idle else "",
        "trial_idle_queries": trial.get("idleQueries", "") if trial.get("idle") else "",
        "trial_idle_events": trial.get("idleEvents", "") if trial.get("idle") else "",
        "trial_narrowed": trial.get("narrowed", ""),
        "trial_inbox": observed(trial.get("inbox")) if worker == "yes" else "",
        "trial_posted": trial.get("posted", "") if trial.get("inbox") else "",
        "trial_cold_block": blocked(trial.get("page"), trial.get("coldHits", hits))
        if eligible
        else "",
        "trial_warm_block": blocked(trial.get("warm"), hits)
        if eligible and uses_rules(manifest)
        else "",
        "trial_suspended": observed(trial.get("suspendAck")) if worker == "yes" else "",
        "trial_unloaded": observed(trial.get("unloaded")) if eligible else "",
        "trial_retry": runs.get("webkit-compat-first", {}).get("error", ""),
        "trial_error": trial.get("error", ""),
    }


def collect(base, entry):
    name = entry["id"] + ".json"
    record = json.loads((base / name).read_text())
    row = dict(
        entry,
        version=record.get("version", ""),
        sha256=record.get("sha256", ""),
        download_error=record.get("error", ""),
    )
    manifest = (
        {}
        if row["download_error"]
        else json.loads((base / "packages" / entry["id"] / "manifest.json").read_text())
    )
    row["permissions"] = " ".join(sorted(manifest.get("permissions", [])))
    data = {}
    for folder in (
        *ENGINES,
        "chromium-first",
        "webkit-first",
        "chromium-scripts",
        "webkit-scripts",
        "webkit-trace",
        "webkit-confirm",
        "webkit-compat",
        "webkit-compat-first",
        "webkit-compat-trace",
        "webkit-compat-confirm",
        "webkit-page-trace",
        "webkit-control",
        "webkit-block-confirm",
    ):
        file = base / folder / name
        if not file.exists():
            continue
        run = json.loads(file.read_text())
        if run["id"] != entry["id"] or run.get("sha256") != record.get("sha256"):
            raise ValueError(f"Different package in {file}")
        data[folder] = run
    if (
        not row["download_error"]
        and any(group.get("js") for group in manifest.get("content_scripts", []))
        and not all(e + "-scripts" in data for e in ENGINES)
    ):
        raise ValueError("Missing script pass for " + name)
    for engine in ENGINES:
        populate(row, engine, manifest, data)
    web = data["webkit"]
    row["webkit_worker_retest"] = (
        background(data["webkit-confirm"]) if web.get("workerError") else ""
    )
    row["webkit_exception"], row["webkit_location"] = (
        worker_trace(data["webkit-trace"], manifest) if web.get("workerError") else ("", "")
    )
    row["webkit_unloaded"] = observed(web.get("unloaded"))
    row["webkit_unrecognized"] = (
        " ".join(sorted(set(manifest.get("permissions", [])) - set(web["requested"])))
        if "requested" in web
        else ""
    )
    row.update(trial_fields(data, manifest))
    return row, dict(package=record, **data)


def generate(base, out):
    out.mkdir(parents=True, exist_ok=True)
    records = [collect(base, entry) for entry in RANKING]
    rows = [row for row, _ in records]
    metadata = {
        "source": SOURCE,
        "ranking": "2026-12-15",
        "macOS": platform.mac_ver()[0],
        "architecture": platform.machine(),
    }
    with (out / "results.csv").open("w", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=rows[0].keys(), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    raw = dict(metadata, cases=[{"row": row, "evidence": raw} for row, raw in records])
    (out / "evidence.json").write_text(json.dumps(raw, ensure_ascii=False, indent=2))
    data = json.dumps(dict(metadata, rows=rows), ensure_ascii=False).replace("<", "\\u003c")
    html = (HERE / "report.html").read_text().replace('"BARK_LAB_DATA"', data)
    (out / "index.html").write_text(html)
    for field in (
        "loaded",
        "worker",
        "popup",
        "storage",
        "content_script",
        "execute_script",
        "warm_block",
    ):
        counts = []
        for engine in ENGINES:
            values = [row[engine + "_" + field] for row in rows if row[engine + "_" + field]]
            counts.append(f"{engine} {values.count('yes')}/{len(values)}")
        if field == "worker":
            trial = [row["trial_worker"] for row in rows if row["trial_worker"]]
            counts.append(f"trial {trial.count('yes')}/{len(trial)}")
        print(field, *counts)
    print(out / "index.html")


if __name__ == "__main__":
    generate(Path(sys.argv[1]), Path(sys.argv[2]))
