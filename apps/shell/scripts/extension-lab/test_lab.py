"""Offline regression checks for the lab and its interpretation of the results."""

import http.client
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from lab import RANKING, fixture, instrument, with_retry, worker_copy
from report import background, blocked, marker, populate, trial_fields, worker_trace


class LabTests(unittest.TestCase):
    def test_snapshot_contains_exactly_100_ranked_store_ids(self):
        self.assertEqual(list(range(1, 101)), [item["rank"] for item in RANKING])
        self.assertEqual(len({item["id"] for item in RANKING}), 100)
        for item in RANKING:
            self.assertRegex(item["id"], r"^[a-p]{32}$")

    def test_local_fixture_does_not_forward_or_serve_another_run(self):
        with fixture() as server:
            for method, path, status in [
                ("CONNECT", "example.org:443", 403),
                ("GET", "/neutral.js?wrong", 404),
                ("GET", "/neutral.js?" + server.key, 200),
            ]:
                conn = http.client.HTTPConnection(*server.server_address, timeout=1)
                try:
                    conn.request(method, path)
                    response = conn.getresponse()
                    self.assertEqual(response.status, status)
                    response.read()
                finally:
                    conn.close()
            self.assertEqual(server.hits, {"/neutral.js"})

    def test_block_requires_error_control_and_server_evidence(self):
        page = {"control": True, "ad": False, "error": True}
        self.assertEqual(blocked(page, ["/neutral.js"]), "yes")
        self.assertEqual(blocked(page, ["/neutral.js", "/pogoadkit.js"]), "no")
        self.assertEqual(blocked(page, []), "unknown")
        self.assertEqual(blocked(dict(page, control=False), ["/neutral.js"]), "unknown")
        self.assertEqual(blocked(dict(page, error=False), ["/neutral.js"]), "unknown")

    def test_popup_does_not_mask_failed_worker_or_missing_storage_evidence(self):
        run = {
            "workerError": "timedOut",
            "errors": ["The background content failed to load due to an error."],
            "popup": {"id": "id", "populated": True},
            "api": {"grants": ["storage", {"homepage": "example.org"}]},
        }
        row = {"id": "id"}
        populate(
            row,
            "webkit",
            {
                "permissions": ["storage"],
                "background": {"service_worker": "worker.js"},
                "action": {"default_popup": "popup.html"},
            },
            {"webkit": run},
        )
        self.assertEqual(row["webkit_worker"], "error")
        self.assertEqual(row["webkit_popup"], "yes")
        self.assertEqual(row["webkit_storage"], "unknown")
        self.assertEqual(row["webkit_execute_script"], "")
        self.assertEqual(background({"workerError": "timedOut"}), "timeout")
        self.assertEqual(marker({"page": {"marker": True, "control": False}}), "unknown")

    def test_marker_is_confined_to_a_copy_and_preserves_match_scope(self):
        with tempfile.TemporaryDirectory() as home:
            source = Path(home) / "original"
            source.mkdir()
            groups = [
                {"matches": ["https://example.org/*"], "js": ["main.js"], "world": "MAIN"},
                {"matches": ["<all_urls>"], "css": ["style.css"]},
            ]
            original = json.dumps({"content_scripts": groups})
            (source / "manifest.json").write_text(original)
            copy = instrument(source, json.loads(original), home, "marker")
            self.assertEqual((source / "manifest.json").read_text(), original)
            self.assertFalse((source / "marker.js").exists())
            groups[0]["js"].append("marker.js")
            self.assertEqual(
                json.loads((copy / "manifest.json").read_text())["content_scripts"], groups
            )

    def test_worker_copy_isolated_and_loaded_before_worker(self):
        for kind in ("classic", "module"):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as home:
                source = Path(home) / "original"
                source.mkdir()
                manifest = {"background": {"service_worker": "worker.js", "type": kind}}
                code = '/* notice */\n"use strict";\n(function () { throw Error("failed") })()'
                (source / "manifest.json").write_text(json.dumps(manifest))
                (source / "worker.js").write_text(code)
                copy, lines = worker_copy(source, manifest, home, "diagnostic", tracing=True)
                self.assertEqual((source / "worker.js").read_text(), code)
                self.assertNotIn("nativeMessaging", (source / "manifest.json").read_text())
                traced = (copy / "worker.js").read_text()
                self.assertEqual(traced.split("\n", lines)[-1], code)
                if kind == "module":
                    self.assertTrue(traced.startswith('import "./diagnostic.js";'))
                    self.assertTrue((copy / "diagnostic.js").exists())
                else:
                    self.assertTrue(traced.startswith('"use strict";'))
                    self.assertIn(";\n" + code, traced)

    def test_trace_rejects_worker_outside_the_copy(self):
        with tempfile.TemporaryDirectory() as home:
            source = Path(home) / "original"
            source.mkdir()
            outside = Path(home) / "worker.js"
            outside.write_text("unchanged")
            manifest = {"background": {"service_worker": "../worker.js"}}
            with self.assertRaises(ValueError):
                worker_copy(source, manifest, home, "diagnostic", tracing=True)
            self.assertEqual(outside.read_text(), "unchanged")

    def test_trace_locations_only_adjust_the_worker_entry(self):
        manifest = {"background": {"service_worker": "/worker.js"}}
        for name, line in [("worker.js", 5), ("import.js", 9)]:
            stack = "f@chrome-extension://" + "a" * 32 + f"/{name}:9:3"
            run = {"addedLines": 4, "events": [["started", "", ""], ["error", "missing", stack]]}
            self.assertEqual(worker_trace(run, manifest), ("error: missing", f"{name}:{line}:3"))
        self.assertEqual(worker_trace({"events": []}, manifest), ("No trace received", ""))

    def test_trial_keeps_later_exceptions_separate_from_worker_start(self):
        manifest = {"background": {"service_worker": "worker.js"}}
        runs = {
            "webkit": {"workerError": "timedOut"},
            "webkit-compat": {
                "worker": True,
                "unloaded": True,
                "narrowed": 2,
                "inbox": True,
                "posted": 0,
            },
            "webkit-control": {"workerError": "timedOut"},
            "webkit-page-trace": {"events": [["started", "", ""]]},
            "webkit-compat-confirm": {"worker": True},
            "webkit-compat-trace": {"events": [["rejection", "later failure", ""]]},
        }
        trial = trial_fields(runs, manifest)
        self.assertEqual(trial["trial_worker"], "yes")
        self.assertEqual(trial["trial_retest"], "yes")
        self.assertEqual(trial["control_worker"], "timeout")
        self.assertEqual(trial["trial_page_exception"], "Listener started, no exception captured")
        self.assertEqual(trial["trial_narrowed"], 2)
        self.assertEqual(trial["trial_inbox"], "yes")
        self.assertEqual(trial["trial_posted"], 0)
        self.assertEqual(trial["trial_exception"], "rejection: later failure")
        self.assertEqual(background(runs["webkit"]), "timeout")
        del runs["webkit-compat-trace"]
        with self.assertRaises(ValueError):
            trial_fields(runs, manifest)

    def test_trial_does_not_count_an_absent_or_missing_worker(self):
        self.assertEqual(trial_fields({"webkit": {}}, {})["trial_worker"], "")
        with self.assertRaises(ValueError):
            trial_fields({"webkit": {}}, {"background": {"service_worker": "worker.js"}})

    def test_idle_delivery_and_policy_reads_require_separate_evidence(self):
        manifest = {
            "permissions": ["storage", "idle"],
            "background": {"service_worker": "worker.js"},
        }
        trial = {
            "worker": True,
            "managed": True,
            "policyReads": 2,
            "idle": True,
            "idleCycle": True,
            "idleEvents": 0,
            "idleQueries": 0,
        }
        runs = {"webkit": {"worker": True}, "webkit-compat": trial}
        fields = trial_fields(runs, manifest)
        self.assertEqual(fields["trial_policy_reads"], 2)
        self.assertEqual(fields["trial_idle_cycle"], "yes")
        self.assertEqual(fields["trial_idle_events"], 0)
        self.assertEqual(fields["trial_idle_queries"], 0)
        runs["webkit-compat"] = {"worker": True}
        missing = trial_fields(runs, manifest)
        self.assertEqual(missing["trial_managed"], "unknown")
        self.assertEqual(missing["trial_idle_cycle"], "unknown")
        self.assertEqual(missing["trial_idle_events"], "")

    def test_api_availability_is_separate_from_document_loads_and_proxy_calls(self):
        manifest = {"permissions": ["offscreen", "proxy"], "background": {"service_worker": "w.js"}}
        trial = {
            "worker": True,
            "proxy": True,
            "proxyReads": 0,
            "proxyWrites": 2,
            "offscreen": True,
            "offscreenActivity": {"requests": 2, "opened": 1, "closed": 0},
        }
        runs = {"webkit": {"worker": True}, "webkit-compat": trial}
        fields = trial_fields(runs, manifest)
        self.assertEqual(fields["trial_proxy"], "yes")
        self.assertEqual(fields["trial_proxy_reads"], 0)
        self.assertEqual(fields["trial_proxy_writes"], 2)
        self.assertEqual(fields["trial_offscreen"], "yes")
        self.assertEqual(fields["trial_offscreen_requests"], 2)
        self.assertEqual(fields["trial_offscreen_opened"], 1)
        self.assertEqual(fields["trial_offscreen_closed"], 0)
        runs["webkit-compat"] = {"worker": True}
        missing = trial_fields(runs, manifest)
        self.assertEqual(missing["trial_proxy"], "unknown")
        self.assertEqual(missing["trial_offscreen"], "unknown")
        self.assertEqual(missing["trial_offscreen_opened"], "")

    def test_document_bridge_only_changes_required_offscreen_copies(self):
        for required in (True, False):
            with tempfile.TemporaryDirectory() as home:
                source = Path(home) / "original"
                source.mkdir()
                manifest = {
                    "background": {"service_worker": "worker.js"},
                    "permissions" if required else "optional_permissions": ["offscreen"],
                }
                original = json.dumps(manifest)
                (source / "manifest.json").write_text(original)
                (source / "worker.js").write_text("")
                copy, _ = worker_copy(source, manifest, home, "adapted", compat=True)
                self.assertEqual(json.dumps(manifest), original)
                self.assertEqual((source / "manifest.json").read_text(), original)
                self.assertEqual(
                    "nativeMessaging" in (copy / "manifest.json").read_text(), required
                )

    def test_service_activity_requires_permissions_and_observed_counters(self):
        manifest = {"background": {"service_worker": "worker.js"}}
        trial = {
            "worker": True,
            "identityReads": 0,
            "alarmCopy": True,
            "serviceEvents": 1,
            "localSockets": 2,
        }
        runs = {"webkit": {"worker": True}, "webkit-compat": trial}
        fields = trial_fields(runs, manifest)
        self.assertEqual(fields["trial_identity_reads"], "")
        self.assertEqual(fields["trial_alarm_copy"], "")
        self.assertEqual(fields["trial_service_events"], "")
        self.assertEqual(fields["trial_local_sockets"], 2)
        manifest["permissions"] = ["identity", "alarms", "gcm"]
        fields = trial_fields(runs, manifest)
        self.assertEqual(fields["trial_identity_reads"], 0)
        self.assertEqual(fields["trial_redirects"], "")
        self.assertEqual(fields["trial_alarm_copy"], "yes")
        self.assertEqual(fields["trial_service_cycle"], "unknown")
        self.assertEqual(fields["trial_service_events"], 1)

    def test_retry_records_broken_probes_and_preserves_worker_failures(self):
        with tempfile.TemporaryDirectory() as tmp, patch("lab.run_case") as run:
            base = Path(tmp)
            record = base / "webkit-compat" / "sample.json"
            record.parent.mkdir()
            previous = base / "webkit-compat-first" / record.name
            item = {"id": "sample"}
            record.write_text(
                json.dumps(
                    {"stage": "worker", "workerError": "startup timeout", "error": "lost process"}
                )
            )
            with_retry(item, "webkit", base, "compat")
            self.assertEqual(run.call_count, 1)
            self.assertFalse(previous.exists())
            record.write_text(
                json.dumps({"stage": "popup", "worker": True, "error": "script timeout"})
            )
            with_retry(item, "webkit", base, "compat")
            self.assertEqual(run.call_count, 3)
            self.assertEqual(json.loads(previous.read_text())["error"], "script timeout")

    def test_self_reads_do_not_imply_catalog_access_or_download_activity(self):
        manifest = {"background": {"service_worker": "worker.js"}}
        trial = {"worker": True, "selfReads": 1}
        runs = {"webkit": {"worker": True}, "webkit-compat": trial}
        fields = trial_fields(runs, manifest)
        self.assertEqual(fields["trial_self_reads"], 1)
        self.assertEqual(fields["trial_management"], "")
        self.assertEqual(fields["trial_downloads"], "")
        manifest["permissions"] = ["management", "downloads"]
        missing = trial_fields(runs, manifest)
        self.assertEqual(missing["trial_management_cycle"], "unknown")
        self.assertEqual(missing["trial_download_cycle"], "unknown")
        self.assertEqual(missing["trial_download_events"], "")
        trial.update(
            management=True,
            catalogReads=2,
            managementCycle=True,
            managementEvents=0,
            downloads=True,
            downloadCycle=True,
            downloadCalls=0,
            downloadEvents=0,
            filenameEvents=1,
            fixtureState="interrupted",
        )
        fields = trial_fields(runs, manifest)
        self.assertEqual(fields["trial_catalog_reads"], 2)
        self.assertEqual(fields["trial_management_cycle"], "yes")
        self.assertEqual(fields["trial_management_events"], 0)
        self.assertEqual(fields["trial_download_cycle"], "yes")
        self.assertEqual(fields["trial_download_calls"], 0)
        self.assertEqual(fields["trial_download_events"], 0)
        self.assertEqual(fields["trial_filename_events"], 1)
        self.assertEqual(fields["trial_download_state"], "interrupted")
