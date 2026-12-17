"""Offscreen engine compatibility probes. One extension and one process per case."""

import argparse
import concurrent.futures
import contextlib
import json
import queue
import secrets
import subprocess
import tempfile
import threading
import time
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

HERE = Path(__file__).resolve().parent
RUNE = HERE.parents[1] / "dist/rune/release/bark-rune"
RANKING = json.loads((HERE / "top100.json").read_text())
PROBE = (HERE / "probe.js").read_text()
POPUP = """(() => ({
  id: globalThis.chrome?.runtime?.id ?? globalThis.browser?.runtime?.id ?? null,
  populated: !!document.body && (document.body.innerText.trim().length > 0 ||
    !!document.body.querySelector("button,input,svg,canvas,img,iframe,[role=button]"))
}))()"""
PAGE = """(() => ({
  control: window.control === true, ad: window.ad === true, error: window.failed === true,
  dark: document.documentElement.hasAttribute("data-darkreader-mode"),
  changed: document.body.children.length !== 4 || !!document.querySelector("style,link[rel=stylesheet]") ||
    document.documentElement.attributes.length > 0 || document.body.attributes.length > 1
}))()"""


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_CONNECT(self):
        if self.path != f"127.0.0.1:{self.server.server_port}":
            self.send_error(403)
            return
        self.send_response_only(200)
        self.end_headers()
        self.close_connection = False  # Serve the fixture here. Never forward a connection.

    def do_GET(self):
        path = urlparse(self.path)
        if path.query != self.server.key or path.path not in ("/", "/neutral.js", "/pogoadkit.js"):
            self.send_error(404)
            return
        self.server.hits.add(path.path)
        data = {
            "/": f'''<!doctype html><html><head><meta name="bark-lab" content="{self.server.key}">
            <title>Compatibility fixture</title></head><body style="background:white;color:black">
            <h1>Local page</h1><textarea>Example text</textarea>
            <script src="/neutral.js?{self.server.key}"></script>
            <script src="/pogoadkit.js?{self.server.key}" onerror="window.failed=true"></script></body></html>''',
            "/neutral.js": "window.control=true",
            "/pogoadkit.js": "window.ad=true",
        }[path.path].encode()
        self.send_response(200)
        self.send_header(
            "Content-Type", "text/html" if path.path == "/" else "application/javascript"
        )
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)


@contextlib.contextmanager
def fixture():
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        server.key = "bark" + secrets.token_hex(12)
        server.url = f"http://127.0.0.1:{server.server_port}/?{server.key}"
        server.hits = set()
        threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True).start()
        try:
            yield server
        finally:
            server.shutdown()


class Process:
    def __init__(self, exe, home, server, args):
        # sandbox-exec checks the physical executable path, including /tmp -> /private/tmp.
        exe = Path(exe).resolve(strict=True)
        # CEF helpers re-exec the same binary. Block native messaging hosts and
        # external connections. The WebKit probe also sets a data store proxy.
        policy = f"""(version 1)(allow default)(deny network-outbound (remote ip "*:*"))
            (allow network-outbound (remote ip "localhost:{server.server_port}"))
            (deny process-exec)(allow process-exec (literal {json.dumps(str(exe))}))"""
        env = {
            "PATH": "/bin:/usr/bin",
            "HOME": home,
            "TMPDIR": home,
            "BARK_PROFILE_DIR": home,
            "BARK_WINDOW": "hidden",
            "BARK_TRIAL_SMOKE": "1",
        }
        self.process = subprocess.Popen(
            ["/usr/bin/sandbox-exec", "-p", policy, str(exe), *args],
            env=env,
            text=True,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        self.messages = queue.Queue()
        self.events = []
        self.serial = 0
        self.home = home
        self.deadline = time.monotonic() + 35
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        for line in self.process.stdout:
            if line.startswith("{"):
                self.messages.put(json.loads(line))
        self.messages.put(None)

    def call(self, cmd, tag="Result", timeout=9):
        self.serial += 1
        self.process.stdin.write(json.dumps(dict(cmd, serial=self.serial)) + "\n")
        self.process.stdin.flush()
        deadline = min(self.deadline, time.monotonic() + timeout)
        while True:
            try:
                reply = self.messages.get(timeout=max(0, deadline - time.monotonic()))
            except queue.Empty:
                raise TimeoutError(cmd["op"] + " timeout")
            if reply is None:
                raise RuntimeError(f"probe exited ({self.process.poll()})")
            if reply.get("_tag") == "Protocol":
                if reply.get("method") == "Debugger.scriptParsed":
                    self.events.append(reply["params"].get("url", ""))
                continue
            if reply.get("_tag") == "Failed" and reply.get("id") == cmd.get("id"):
                raise RuntimeError("navigation failed")
            expected = self.serial if tag == "Result" else cmd.get("id")
            if reply.get("_tag") == tag and reply.get("id") == expected:
                if reply.get("error"):
                    raise RuntimeError(reply["error"][:220])
                return reply.get("value")

    def close(self):
        with contextlib.suppress(BrokenPipeError):
            self.process.stdin.close()
        try:
            self.process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()
        self.process.stdout.close()


def probe_code(item, manifest, server):
    args = {
        "id": item["id"],
        "key": server.key,
        "url": server.url,
        "permissions": manifest.get("permissions", []),
    }
    return f"({PROBE})({json.dumps(args)})"


def optional(output, key, action):
    try:
        output[key] = action()
    except RuntimeError as error:
        output[key + "Error"] = str(error)


def chromium(proc, path, item, manifest, server, result):
    extension = item["id"]
    origin = f"chrome-extension://{extension}/"

    def send(op, page=0, tag="Result", **kwargs):
        return proc.call(
            dict(
                op=op,
                id=page,
                profile="lab",
                store="lab",
                root=proc.home + "/Chromium",
                engine="chromium",
                **kwargs,
            ),
            tag,
        )

    def js(page, code):
        return send("script", page, code=code, awaitPromise=True)

    def protocol(method):
        return send("agent", 1, action="protocol", method=method)

    def popup():
        send("create", 3, "Ready", popup=True)
        send("navigate", 3, "Finish", url=origin + manifest["action"]["default_popup"].lstrip("/"))
        time.sleep(0.65)
        return js(3, POPUP)

    result["stage"] = "install"
    installed = send("extensions", action="load", path=str(path))
    result["loaded"] = any(
        x["id"] == extension and x["enabled"] and x["version"] == manifest["version"]
        for x in installed
    )
    if not result["loaded"]:
        return
    loaded_at = time.monotonic()
    result["stage"] = "fixture"
    send("create", 1, "Ready")
    send("navigate", 1, "Finish", url=server.url)
    send("agent", 1, action="watch", value=True)
    protocol("Debugger.enable")
    time.sleep(0.55)
    if manifest.get("background"):
        optional(
            result,
            "worker",
            lambda: any(
                t["type"] == "service_worker" and t["url"].startswith(origin)
                for t in protocol("Target.getTargets")["targetInfos"]
            ),
        )
    result["scripts"] = len({url for url in proc.events if url.startswith(origin)})
    optional(result, "page", lambda: js(1, PAGE))
    result["stage"] = "document"

    def probe():
        send("create", 2, "Ready", popup=True)
        send("navigate", 2, "Finish", url=origin + "manifest.json")
        return js(2, probe_code(item, manifest, server))

    optional(result, "api", probe)
    if manifest.get("action", {}).get("default_popup"):
        result["stage"] = "popup"
        optional(result, "popup", popup)
    if uses_rules(manifest):
        result["stage"] = "warm"
        time.sleep(max(0, loaded_at + 8 - time.monotonic()))
        result["coldHits"] = sorted(server.hits)
        server.hits.clear()
        send("navigate", 1, "Finish", url=server.url)
        time.sleep(0.35)
        optional(result, "warm", lambda: js(1, PAGE))
    result["stage"] = "done"


def uses_rules(manifest):
    return "declarative_net_request" in manifest or any(
        p.startswith("declarativeNetRequest") for p in manifest.get("permissions", [])
    )


def lifecycle(proc, event, result=None):
    """Send only from an extension-owned document. Require a reply from this worker."""
    payload = json.dumps(dict(event, id=secrets.token_hex(16)))
    code = f"""new Promise(resolve => {{
        const channel = new BroadcastChannel("bark-worker-lifecycle")
        const message = {payload}
        const finish = ok => {{ channel.close(); clearTimeout(timer); resolve(ok) }}
        const timer = setTimeout(() => finish(false), 500)
        channel.onmessage = e => {{ if (e.data?.ack === message.id) finish(e.data.stats ?? true) }}
        channel.postMessage(message)
    }})"""
    reply = proc.call({"op": "script", "target": "document", "code": code})
    if result is not None and isinstance(reply, dict):
        for key in (
            "inbox",
            "managed",
            "idle",
            "proxy",
            "offscreen",
            "management",
            "downloads",
            "alarmCopy",
        ):
            if type(reply.get(key)) is bool:
                result[key] = reply[key]
        for key in (
            "narrowed",
            "posted",
            "policyReads",
            "idleQueries",
            "idleEvents",
            "proxyReads",
            "proxyWrites",
            "selfReads",
            "catalogReads",
            "managementEvents",
            "downloadSearches",
            "downloadCalls",
            "downloadEvents",
            "filenameEvents",
            "identityReads",
            "redirects",
            "privacyReads",
            "groupQueries",
            "serviceEvents",
            "localSockets",
        ):
            if type(reply.get(key)) is int and reply[key] >= 0:
                result[key] = reply[key]
        if reply.get("fixtureState") in ("complete", "interrupted", "in_progress"):
            result["fixtureState"] = reply["fixtureState"]
    return bool(reply)


def idle_cycle(proc):
    # The upper bound crosses every supported detection interval. Repeating
    # the idle sample verifies that an unchanged state produces no event.
    for seconds, locked in [(14400, False), (14401, False), (14401, True), (0, False)]:
        if not lifecycle(proc, {"type": "idle", "seconds": seconds, "locked": locked}):
            return False
    return True


SERVICES = {"debugger", "printerProvider", "gcm", "userScripts"}


def exercise_events(proc, manifest, result):
    required = manifest.get("permissions", [])
    if SERVICES.intersection(required):
        optional(result, "serviceCycle", lambda: lifecycle(proc, {"type": "services"}, result))
    if "idle" in required:
        optional(result, "idleCycle", lambda: idle_cycle(proc))
    if "management" in required:
        optional(
            result,
            "managementCycle",
            lambda: all(
                lifecycle(proc, {"type": "management", "action": action}, result)
                for action in ("install", "disable", "enable", "uninstall")
            ),
        )
    if "downloads" in required:
        optional(result, "downloadCycle", lambda: lifecycle(proc, {"type": "download"}, result))


def webkit(proc, path, item, manifest, server, result, *, compat=False, warm_seconds=8):
    def send(op, **kwargs):
        return proc.call(dict(op=op, **kwargs))

    def js(target, code):
        return send("script", target=target, code=code)

    def probe():
        send("document")
        return js("document", probe_code(item, manifest, server))

    def popup():
        if not send("popup"):
            return {"populated": False}
        time.sleep(0.65)
        return js("popup", POPUP)

    result["stage"] = "install"
    parsed = send("install", path=str(path), extension=item["id"], compat=compat)
    result.update(parsed)
    result["loaded"] = parsed["version"] == manifest["version"]
    if not result["loaded"]:
        return
    loaded_at = time.monotonic()
    if manifest.get("background"):
        result["stage"] = "worker"
        optional(result, "worker", lambda: send("worker"))
    result["stage"] = "fixture"
    optional(result, "navigation", lambda: send("navigate", url=server.url))
    time.sleep(0.55)
    optional(result, "page", lambda: js("site", PAGE))
    result["stage"] = "document"
    optional(result, "api", probe)
    if manifest.get("action", {}).get("default_popup"):
        result["stage"] = "popup"
        optional(result, "popup", popup)
    if uses_rules(manifest):
        result["stage"] = "warm"
        time.sleep(max(0, loaded_at + warm_seconds - time.monotonic()))
        result["coldHits"] = sorted(server.hits)
        server.hits.clear()
        if send("navigate", url=server.url):
            time.sleep(0.35)
            optional(result, "warm", lambda: js("site", PAGE))
    result["stage"] = "teardown"
    if compat and result.get("worker") and result.get("api"):
        exercise_events(proc, manifest, result)
        optional(result, "suspendAck", lambda: lifecycle(proc, {"type": "suspend"}, result))
    if compat and "offscreen" in manifest.get("permissions", []):
        optional(result, "offscreenActivity", lambda: send("offscreenActivity"))
    optional(result, "errors", lambda: send("errors"))
    optional(result, "unloaded", lambda: send("unload"))
    result["stage"] = "done"


def instrument(path, manifest, home, key):
    """Separate disposable copy. Preserve every match, exclude, frame and world rule."""
    copy = Path(home) / "instrumented"
    subprocess.run(["/bin/cp", "-cR", str(path), str(copy)], check=True)
    marker = key + ".js"
    (copy / marker).write_text(f"""
        (() => {{
            const mark = () => document.documentElement.setAttribute('data-bark-script', '{key}')
            if (document.documentElement) mark()
            else document.addEventListener('DOMContentLoaded', mark, {{ once: true }})
        }})()
    """)
    for group in manifest["content_scripts"]:
        if group.get("js"):
            group["js"].append(marker)
    (copy / "manifest.json").write_text(json.dumps(manifest))
    return copy


def scripts(proc, path, item, manifest, server, result):
    result["stage"] = "instrument"
    copy = instrument(path, manifest, proc.home, server.key)
    result["stage"] = "install"
    code = f"""({{control:window.control === true,
                marker:document.documentElement.getAttribute('data-bark-script') === '{server.key}'}})"""
    if result["engine"] == "chromium":

        def send(op, page=0, tag="Result", **kwargs):
            return proc.call(
                dict(
                    op=op,
                    id=page,
                    profile="lab",
                    store="lab",
                    root=proc.home + "/Chromium",
                    engine="chromium",
                    **kwargs,
                ),
                tag,
            )

        installed = send("extensions", action="load", path=str(copy))
        result["loaded"] = any(x["id"] == item["id"] and x["enabled"] for x in installed)
        if not result["loaded"]:
            return
        result["stage"] = "fixture"
        send("create", 1, "Ready")
        send("navigate", 1, "Finish", url=server.url)
        time.sleep(0.9)
        result["page"] = send("script", 1, code=code)
    else:
        info = proc.call({"op": "install", "path": str(copy), "extension": item["id"]})
        result["loaded"] = info["version"] == manifest["version"]
        result["stage"] = "fixture"
        proc.call({"op": "navigate", "url": server.url})
        time.sleep(0.9)
        result["page"] = proc.call({"op": "script", "target": "site", "code": code})
        proc.call({"op": "unload"})
    result["stage"] = "done"


def worker_copy(path, manifest, home, key, *, compat=False, tracing=False, policy_snapshots=()):
    """Instrument a disposable worker only after the clean runs, never the signed package."""
    copy = Path(home) / "diagnostic"
    subprocess.run(["/bin/cp", "-cR", str(path), str(copy)], check=True)
    background = manifest["background"]
    worker = (copy / background["service_worker"].lstrip("/")).resolve()
    if copy.resolve() not in worker.parents or not worker.is_file():
        raise ValueError("Invalid worker path")
    scripts = []
    if tracing:
        scripts.append((HERE / "trace.js").read_text())
    if compat:
        adapter = (HERE / "worker-compat.js").read_text()
        # A function expression keeps helpers and synthetic policies out of the worker globals.
        snapshots = json.dumps(json.dumps(policy_snapshots, allow_nan=False))
        management = (HERE / "worker-management.js").read_text()
        downloads = (HERE / "worker-downloads.js").read_text()
        services = (HERE / "worker-services.js").read_text()
        original = json.dumps(manifest.get("permissions", []))
        scripts.append(
            f"({adapter})(JSON.parse({snapshots}), {original}, {management}, {downloads}, {services})"
        )
    diagnostic = ";\n".join(scripts)
    source = worker.read_text(encoding="utf-8-sig")
    if background.get("type") == "module":
        # Module dependencies execute before the entry body. Register listeners first.
        with (worker.parent / (key + ".js")).open("x") as file:
            file.write(diagnostic)
        prefix = f'import "./{key}.js";\n'
    else:
        # Keep a classic worker's strict-mode directive effective after prepending the listener.
        # Consume comments individually so a long bundle header can't cause backtracking.
        body = source.lstrip()
        while body.startswith(("//", "/*")):
            body = body.partition("\n" if body.startswith("//") else "*/")[2].lstrip()
        strict = body.startswith(('"use strict"', "'use strict'"))
        prefix = ('"use strict";' if strict else "") + diagnostic + ";\n"
    worker.write_text(prefix + source)
    if tracing or (compat and "offscreen" in manifest.get("permissions", [])):
        permissions = list(manifest.get("permissions", []))
        if "nativeMessaging" not in permissions:
            permissions.append("nativeMessaging")
        (copy / "manifest.json").write_text(json.dumps(dict(manifest, permissions=permissions)))
    return copy, prefix.count("\n")


def compatibility(proc, path, item, manifest, server, result, *, warm_seconds=8):
    result["stage"] = "adapt"
    copy, result["addedLines"] = worker_copy(path, manifest, proc.home, server.key, compat=True)
    webkit(proc, copy, item, manifest, server, result, compat=True, warm_seconds=warm_seconds)


def trace(proc, path, item, manifest, server, result, *, compat=False, with_page=False):
    result["stage"] = "instrument"
    if not manifest.get("background", {}).get("service_worker"):
        result["stage"] = "unsupported"
        return
    copy, result["addedLines"] = worker_copy(
        path, manifest, proc.home, server.key, tracing=True, compat=compat
    )
    result["stage"] = "install"
    command = {
        "op": "install",
        "path": str(copy),
        "extension": item["id"],
        "trace": True,
        "compat": compat,
    }
    if with_page:
        command["fixture"] = server.url
    proc.call(command)
    result["stage"] = "worker"
    optional(result, "worker", lambda: proc.call({"op": "worker"}))
    if (
        with_page
        and result.get("worker")
        and set(manifest.get("permissions", [])) & (SERVICES | {"idle", "management", "downloads"})
    ):
        proc.call({"op": "document"})
        exercise_events(proc, manifest, result)
    time.sleep(1.5 if compat else 0.25)
    result["events"] = proc.call({"op": "trace"})
    optional(result, "unloaded", lambda: proc.call({"op": "unload"}))
    result["stage"] = "done"


def confirmation(proc, path, item, manifest, server, result, *, compat=False):
    if compat:
        result["stage"] = "adapt"
        path, result["addedLines"] = worker_copy(path, manifest, proc.home, server.key, compat=True)
    result["stage"] = "install"
    parsed = proc.call(
        {"op": "install", "path": str(path), "extension": item["id"], "compat": compat}
    )
    result["loaded"] = parsed["version"] == manifest["version"]
    result["stage"] = "worker"
    optional(result, "worker", lambda: proc.call({"op": "worker", "confirm": True}, timeout=16))
    optional(result, "errors", lambda: proc.call({"op": "errors"}))
    optional(result, "unloaded", lambda: proc.call({"op": "unload"}))
    result["stage"] = "done"


PASSES = {
    "scripts": scripts,
    "confirm": confirmation,
    "trace": trace,
    "compat": compatibility,
    "block-confirm": partial(compatibility, warm_seconds=15),
    "compat-confirm": partial(confirmation, compat=True),
    "compat-trace": partial(trace, compat=True),
    "page-trace": partial(trace, compat=True, with_page=True),
}


def needs_probe(base, name, mode):
    if mode in (None, "scripts", "compat"):
        return True
    original = json.loads((base / "webkit" / name).read_text())
    if mode in ("confirm", "trace"):
        return bool(original.get("workerError"))
    adapted = base / "webkit-compat" / name
    if not adapted.exists():
        return False
    trial = json.loads(adapted.read_text())
    if mode == "block-confirm":
        # Revisit likely blockers in a fresh process. Preserve the first result.
        chromium = json.loads((base / "chromium" / name).read_text())
        return any(run.get("warm", {}).get("error") for run in (chromium, original, trial))
    if mode in ("compat-confirm", "page-trace"):
        return original.get("workerError") and trial.get("worker")
    return original.get("workerError") or trial.get("workerError")


def run_case(item, engine, base, mode):
    extension = item["id"]
    path = base / "packages" / extension
    folder = base / (engine + "-" + mode if mode else engine)
    if not needs_probe(base, extension + ".json", mode):
        return
    folder.mkdir(exist_ok=True)
    result = {"id": extension, "engine": engine, "stage": "package"}
    start = time.monotonic()
    try:
        record = json.loads((base / (extension + ".json")).read_text())
        if "error" in record:
            raise RuntimeError(record["error"])
        manifest = json.loads((path / "manifest.json").read_text())
        if mode == "compat" and not manifest.get("background", {}).get("service_worker"):
            return
        if mode == "scripts" and not any(g.get("js") for g in manifest.get("content_scripts", [])):
            return
        result.update(version=manifest["version"], sha256=record["sha256"])
        with tempfile.TemporaryDirectory(dir=base) as home, fixture() as server:
            result["stage"] = "launch"
            binary = RUNE if engine == "chromium" else base / "webkit-probe"
            args = ["rune"] if engine == "chromium" else [str(server.server_port)]
            if mode in {"compat", "compat-confirm", "compat-trace", "page-trace", "block-confirm"}:
                args.append("--bark-identity")
            proc = Process(binary, home, server, args)
            try:
                runner = PASSES.get(mode, chromium if engine == "chromium" else webkit)
                runner(proc, path, item, manifest, server, result)
            finally:
                proc.close()
                result["hits"] = sorted(server.hits)
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        result["error"] = str(error)[:250]
    result["ms"] = round((time.monotonic() - start) * 1000)
    (folder / (extension + ".json")).write_text(json.dumps(result, ensure_ascii=False))
    print(engine, item["rank"], result["stage"], result.get("error", ""), result["ms"], flush=True)


def with_retry(item, engine, base, mode):
    run_case(item, engine, base, mode)
    if mode not in (None, "compat"):
        return
    folder = engine + "-compat" if mode else engine
    record = base / folder / (item["id"] + ".json")
    if not record.is_file():  # Packages without a service worker skip the adapted run.
        return
    first = json.loads(record.read_text())
    # Retry a broken probe once. Worker exceptions and startup timeouts are
    # observations, and must never be replaced with a successful retry.
    if first["stage"] != "package" and first.get("error") and not first.get("workerError"):
        original = base / (folder + "-first")
        original.mkdir(exist_ok=True)
        record.rename(original / record.name)
        run_case(item, engine, base, mode)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("--engine", choices=["chromium", "webkit", "both"], default="both")
    modes = parser.add_mutually_exclusive_group()
    for name in PASSES:
        modes.add_argument("--" + name, dest="mode", action="store_const", const=name)
    parser.add_argument("--ranks", nargs="+", type=int)
    parser.add_argument("--jobs", type=int, default=3, choices=range(1, 7))
    args = parser.parse_args()
    base = args.directory.resolve()
    engines = ["chromium", "webkit"] if args.engine == "both" else [args.engine]
    if args.mode and args.mode != "scripts":
        engines = ["webkit"]
    cases = [
        (item, engine)
        for item in RANKING
        if not args.ranks or item["rank"] in args.ranks
        for engine in engines
    ]
    with concurrent.futures.ThreadPoolExecutor(args.jobs) as pool:
        futures = [pool.submit(with_retry, item, engine, base, args.mode) for item, engine in cases]
        for future in futures:
            future.result()


if __name__ == "__main__":
    main()
