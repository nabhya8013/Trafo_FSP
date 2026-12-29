"""Bounded, local-only API load smoke.

PowerShell example (a local PostgreSQL account with CREATEDB permission):
  $env:PHASE8_ADMIN_URL='postgresql://user:password@127.0.0.1:5432/postgres'
  python scripts/phase8_load.py --workers 2 --iterations 5 --output phase8-load.json

The fixture creates and drops its own phase8_test_* database. Do not point the
maintenance URL at a remote host. Output contains request metrics, not secrets.
"""

import argparse
import ctypes
import hashlib
import json
import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from phase8_load_fixture import fixture  # noqa: E402


def local_target(url):
    parsed = urlsplit(url)
    if parsed.scheme != "http" or parsed.hostname not in {"127.0.0.1", "localhost", "::1"}:
        raise ValueError("Load target must be loopback HTTP")
    return url.rstrip("/")


def percentile(values, fraction):
    if not values:
        return None
    ordered = sorted(values)
    return round(ordered[min(len(ordered) - 1, int((len(ordered) - 1) * fraction))], 2)


def summarize(rows):
    result = {}
    for name in sorted({row["name"] for row in rows}):
        sample = [row for row in rows if row["name"] == name]
        times = [row["ms"] for row in sample]
        result[name] = {"count": len(sample), "p50_ms": percentile(times, .5),
                        "p95_ms": percentile(times, .95), "p99_ms": percentile(times, .99),
                        "errors": sum(not row["ok"] and not row.get("expected") for row in sample),
                        "expected_conflicts": sum(row.get("expected") == "VERSION_CONFLICT" for row in sample),
                        "status": {str(s): sum(row["status"] == s for row in sample) for s in sorted({row["status"] for row in sample})},
                        "bytes": sum(row["bytes"] for row in sample)}
    return result


def threshold_failures(summary):
    failures = {}
    for name, stat in summary.items():
        if name == "list_search_filter_local":
            continue
        limit = 2000 if name.startswith(("attachment_upload", "attachment_download")) else 1000 if name.startswith(("sync_", "project_create", "project_patch", "record_create", "record_patch", "transformer_create", "transformer_patch", "attachment_init", "concurrent_record_patch")) else 500
        if stat["p95_ms"] is not None and stat["p95_ms"] > limit:
            failures[name] = {"p95_ms": stat["p95_ms"], "limit_ms": limit}
    return failures


class StopGuard:
    def __init__(self, pid, memory_reader=None):
        self.pid = pid
        self.memory_reader = memory_reader or rss_bytes
        self.lock = threading.Lock()
        self.event = threading.Event()
        self.count = self.errors = self.consecutive_5xx = 0
        self.reason = None
        self.peak_rss_bytes = 0

    def observe(self, row):
        with self.lock:
            self.count += 1
            if not row["ok"] and not row.get("expected"):
                self.errors += 1
            self.consecutive_5xx = self.consecutive_5xx + 1 if row["status"] >= 500 else 0
            rss = self.memory_reader(self.pid)
            self.peak_rss_bytes = max(self.peak_rss_bytes, rss or 0)
            if rss is not None and rss > 1024 ** 3:
                self.reason = "RSS_OVER_1_GIB"
            elif self.consecutive_5xx >= 20:
                self.reason = "TWENTY_CONSECUTIVE_5XX"
            elif self.errors / self.count > .01:
                self.reason = "UNEXPECTED_ERROR_RATE_OVER_1_PERCENT"
            if self.reason:
                self.event.set()


def expected_conflict(row):
    if row["status"] == 409 and row["code"] == "VERSION_CONFLICT":
        row["expected"] = "VERSION_CONFLICT"
    return row


def sync_result(row, data, expected=None):
    results = data.get("results", []) if isinstance(data, dict) else []
    if row["ok"] and (not results or any(item["status"] != (expected or "accepted") for item in results)):
        row["ok"], row["code"] = False, "SYNC_UNEXPECTED_RESULT"
    return row, results


def request(client, name, method, path, **kwargs):
    start = time.perf_counter()
    try:
        response = client.request(method, path, timeout=10, **kwargs)
        body = response.content
        data = response.json() if "json" in response.headers.get("content-type", "") else None
        code = (data.get("detail", {}).get("code") if isinstance(data, dict) and isinstance(data.get("detail"), dict) else None)
        row = {"name": name, "ms": round((time.perf_counter() - start) * 1000, 2), "status": response.status_code,
               "ok": response.status_code < 400, "bytes": len(body), "code": code,
               "request_id": response.headers.get("x-request-id")}
        return row, data
    except httpx.HTTPError as exc:
        return {"name": name, "ms": round((time.perf_counter() - start) * 1000, 2), "status": 0,
                "ok": False, "bytes": 0, "code": type(exc).__name__, "request_id": None}, None


def db_sample(url):
    with psycopg.connect(url.replace("postgresql+psycopg://", "postgresql://", 1)) as db:
        connections = db.execute("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()").fetchone()[0]
        stats = db.execute("SELECT xact_commit, xact_rollback, deadlocks, temp_bytes, pg_database_size(current_database()) FROM pg_stat_database WHERE datname=current_database()").fetchone()
        return dict(zip(("connections", "commits", "rollbacks", "deadlocks", "temp_bytes", "database_bytes"), (connections, *stats)))


def rss_bytes(pid):
    if os.name != "nt":
        try:
            return int(Path(f"/proc/{pid}/status").read_text().split("VmRSS:")[1].split()[0]) * 1024
        except (OSError, IndexError, ValueError):
            return None
    class Counters(ctypes.Structure):
        _fields_ = [("cb", ctypes.c_ulong), ("page_faults", ctypes.c_ulong), ("peak_working_set", ctypes.c_size_t),
                    ("working_set", ctypes.c_size_t), ("peak_paged_pool", ctypes.c_size_t), ("paged_pool", ctypes.c_size_t),
                    ("peak_nonpaged_pool", ctypes.c_size_t), ("nonpaged_pool", ctypes.c_size_t),
                    ("pagefile", ctypes.c_size_t), ("peak_pagefile", ctypes.c_size_t)]
    kernel = ctypes.windll.kernel32
    handle = kernel.OpenProcess(0x1000 | 0x0400, False, pid)
    if not handle:
        return None
    try:
        counters = Counters()
        counters.cb = ctypes.sizeof(counters)
        return counters.working_set if ctypes.windll.psapi.GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb) else None
    finally:
        kernel.CloseHandle(handle)


def run(args):
    if args.seconds <= 0:
        raise ValueError("Duration must be positive")
    if not 1 <= args.workers <= 8 or not 1 <= args.iterations <= 100 or args.workers * args.iterations > 800:
        raise ValueError("Limits: 1-8 workers, 1-100 iterations, at most 800 iterations total")
    if args.batch_size not in (1, 10, 50) or args.batch_size * args.workers * args.iterations > 2000:
        raise ValueError("Sync batch must be 1, 10 or 50; at most 2000 operations total")
    if args.upload_kib not in (64, 1024):
        raise ValueError("Upload must be 64 or 1024 KiB")
    if args.workers * args.iterations * args.upload_kib > 100 * 1024:
        raise ValueError("At most 100 MiB of measured uploads")
    admin_url = os.environ.get("PHASE8_ADMIN_URL", "")
    with fixture(admin_url) as site:
        base = local_target(site["url"])
        with httpx.Client(base_url=base, follow_redirects=False, timeout=10) as client:
            for _ in range(50):
                if request(client, "ready", "GET", "/health/ready")[0]["ok"]:
                    break
                time.sleep(.1)
            else:
                raise RuntimeError("Local API did not become ready")
            login, auth = request(client, "login", "POST", "/api/v1/auth/login", json={"email": site["email"], "password": site["password"]})
            if not login["ok"]:
                raise RuntimeError(f"Fixture login failed: {login}")
            client.headers["X-CSRF-Token"] = auth["csrf_token"]
            cookies = dict(client.cookies)
            rows = [login]
            project_row, project = request(client, "project_create", "POST", "/api/v1/projects", json={"name": "Phase 8 project", "payload": {}})
            rows.append(project_row)
            if not project_row["ok"]:
                raise RuntimeError(f"Project fixture failed: {project_row}")
            transformer_row, transformer = request(client, "transformer_create", "POST", "/api/v1/transformers", json={"tag": "PHASE8-T1", "project_id": project["id"], "payload": {}})
            rows.append(transformer_row)
            if not transformer_row["ok"]:
                raise RuntimeError(f"Transformer fixture failed: {transformer_row}")
            record_row, record = request(client, "record_create", "POST", "/api/v1/records/photoLog", json={"record_type": "photoLog", "project_id": project["id"], "transformer_id": transformer["id"], "payload": {"caption": "load fixture"}})
            rows.append(record_row)
            if not record_row["ok"]:
                raise RuntimeError(f"Record fixture failed: {record_row}")
            for name, path, body in (("project_patch", f"/api/v1/projects/{project['id']}", {"name": "Phase 8 project updated", "base_version": project["version"]}),
                                     ("transformer_patch", f"/api/v1/transformers/{transformer['id']}", {"tag": "PHASE8-T1", "base_version": transformer["version"]}),
                                     ("record_patch", f"/api/v1/records/photoLog/{record['id']}", {"payload": {"caption": "load fixture updated"}, "base_version": record["version"]})):
                patch_row, _ = request(client, name, "PATCH", path, json=body)
                rows.append(patch_row)
                if not patch_row["ok"]:
                    raise RuntimeError(f"Write fixture failed: {patch_row}")
            data = b"x" * (args.upload_kib * 1024)
            digest = hashlib.sha256(data).hexdigest()
            init_row, attachment = request(client, "attachment_init", "POST", "/api/v1/attachments/init", params={"owner_type": "project", "owner_id": project["id"], "filename": "load.txt", "mime_type": "text/plain", "bytes": len(data), "sha256_hex": digest})
            rows.append(init_row)
            if not init_row["ok"]:
                raise RuntimeError(f"Attachment fixture failed: {init_row}")
            upload_row, _ = request(client, "attachment_upload", "POST", attachment["upload_url"], files={"file": ("load.txt", data, "text/plain")})
            rows.append(upload_row)
            if not upload_row["ok"]:
                raise RuntimeError(f"Upload fixture failed: {upload_row}")
            # Two capped batches build a repeating-row response without large files.
            for batch in range(2):
                operations = [{"operation_id": uuid4().hex, "device_id": "phase8-seed", "entity_type": "photoLog",
                               "entity_id": str(uuid4()), "kind": "create", "data": {"project_id": project["id"],
                               "transformer_id": transformer["id"], "payload": {"caption": "repeat-" + str(batch * 50 + i), "detail": "x" * 2048}}}
                              for i in range(50)]
                seed_row, seed_data = request(client, "seed_repeating_rows", "POST", "/api/v1/sync/push", json={"operations": operations})
                seed_row, _ = sync_result(seed_row, seed_data)
                if not seed_row["ok"]:
                    raise RuntimeError(f"Repeating-row fixture failed: {seed_row}")
            baseline_row, baseline = request(client, "pull_baseline", "GET", "/api/v1/sync/pull?cursor=0&limit=100")
            if not baseline_row["ok"]:
                raise RuntimeError(f"Pull baseline failed: {baseline_row}")
            later_cursor = baseline["next_cursor"]
        before = db_sample(site["db_url"])
        stop = StopGuard(site["pid"])
        race_barrier = threading.Barrier(2) if args.workers >= 2 else None

        def worker(index):
            with httpx.Client(base_url=base, cookies=cookies, headers={"X-CSRF-Token": auth["csrf_token"]}, timeout=10) as client:
                output = []
                def add(row):
                    output.append(row)
                    if row["name"] != "list_search_filter_local":
                        stop.observe(row)
                for n in range(args.iterations):
                    if time.monotonic() > deadline or stop.event.is_set():
                        break
                    if n == 0 and index < 2 and race_barrier:
                        race_barrier.wait(timeout=10)
                        race_row, _ = request(client, "concurrent_record_patch", "PATCH", f"/api/v1/records/photoLog/{record['id']}",
                                              json={"base_version": record["version"] + 1, "payload": {"caption": f"racer-{index}"}})
                        add(expected_conflict(race_row))
                        if stop.event.is_set():
                            return output
                    project_write, new_project = request(client, "project_create_measured", "POST", "/api/v1/projects",
                                                         json={"name": f"Phase8 {index}-{n}", "payload": {}})
                    add(project_write)
                    if stop.event.is_set() or not project_write["ok"]:
                        return output
                    patch_row, _ = request(client, "project_patch_measured", "PATCH", f"/api/v1/projects/{new_project['id']}",
                                           json={"name": f"Phase8 updated {index}-{n}", "base_version": new_project["version"]})
                    add(patch_row)
                    if stop.event.is_set():
                        return output
                    record_write, new_record = request(client, "record_create_measured", "POST", "/api/v1/records/photoLog",
                                                       json={"record_type": "photoLog", "project_id": new_project["id"],
                                                             "payload": {"caption": f"measured-{index}-{n}"}})
                    add(record_write)
                    if stop.event.is_set() or not record_write["ok"]:
                        return output
                    record_patch, _ = request(client, "record_patch_measured", "PATCH", f"/api/v1/records/photoLog/{new_record['id']}",
                                              json={"base_version": new_record["version"], "payload": {"caption": f"updated-{index}-{n}"}})
                    add(record_patch)
                    if stop.event.is_set():
                        return output
                    init_row, new_attachment = request(client, "attachment_init_measured", "POST", "/api/v1/attachments/init",
                                                       params={"owner_type": "project", "owner_id": new_project["id"], "filename": "load.txt",
                                                               "mime_type": "text/plain", "bytes": len(data), "sha256_hex": digest})
                    add(init_row)
                    if stop.event.is_set() or not init_row["ok"]:
                        return output
                    upload_row, _ = request(client, "attachment_upload_measured", "POST", new_attachment["upload_url"],
                                            files={"file": ("load.txt", data, "text/plain")})
                    add(upload_row)
                    if stop.event.is_set():
                        return output
                    for name, path in (("me", "/api/v1/auth/me"), ("projects", "/api/v1/projects?limit=20"),
                                       ("transformers", "/api/v1/transformers?limit=20"), ("records", "/api/v1/records/photoLog?limit=20"),
                                       ("record_detail", f"/api/v1/records/photoLog/{record['id']}"),
                                       ("audit", "/api/v1/audit?limit=20"),
                                       ("pull", "/api/v1/sync/pull?cursor=0&limit=20"),
                                       ("attachment_list", f"/api/v1/attachments?owner_type=project&owner_id={project['id']}"),
                                       ("attachment_download", f"/api/v1/attachments/{attachment['id']}/download")):
                        if stop.event.is_set():
                            return output
                        add(request(client, name, "GET", path)[0])
                    if stop.event.is_set():
                        return output
                    list_row, list_data = request(client, "large_record_list", "GET", "/api/v1/records/photoLog?limit=100&offset=1")
                    add(list_row)
                    if stop.event.is_set():
                        return output
                    if list_row["ok"]:
                        start_filter = time.perf_counter()
                        matches = [item for item in list_data["items"] if "repeat-" in item["payload"].get("caption", "")]
                        add({"name": "list_search_filter_local", "ms": round((time.perf_counter() - start_filter) * 1000, 2),
                                       "status": 200, "ok": bool(matches), "bytes": 0, "code": None, "request_id": None})
                    if stop.event.is_set():
                        return output
                    operations = [{"operation_id": uuid4().hex, "device_id": f"phase8-{index}", "entity_type": "photoLog", "entity_id": str(uuid4()), "kind": "create", "data": {"record_type": "photoLog", "project_id": project["id"], "transformer_id": transformer["id"], "payload": {"caption": f"{index}-{n}-{i}"}}} for i in range(args.batch_size)]
                    push_row, push_data = request(client, "sync_push", "POST", "/api/v1/sync/push", json={"operations": operations})
                    push_row, accepted = sync_result(push_row, push_data)
                    add(push_row)
                    if stop.event.is_set():
                        return output
                    if push_row["ok"]:
                        replay_row, replay_data = request(client, "sync_replay", "POST", "/api/v1/sync/push", json={"operations": operations})
                        replay_row, replayed = sync_result(replay_row, replay_data)
                        if replay_row["ok"] and replayed != accepted:
                            replay_row["ok"], replay_row["code"] = False, "REPLAY_MISMATCH"
                        add(replay_row)
                        if stop.event.is_set():
                            return output
                        target = operations[0]
                        update = {"operation_id": uuid4().hex, "device_id": target["device_id"], "entity_type": "photoLog",
                                  "entity_id": target["entity_id"], "kind": "update", "base_version": accepted[0]["server_version"],
                                  "data": {"payload": {"caption": f"updated-{index}-{n}"}}}
                        update_row, update_data = request(client, "sync_update", "POST", "/api/v1/sync/push", json={"operations": [update]})
                        update_row, _ = sync_result(update_row, update_data)
                        add(update_row)
                        if stop.event.is_set():
                            return output
                        if update_row["ok"]:
                            cursor = later_cursor
                            for _ in range(25):
                                if stop.event.is_set():
                                    return output
                                page_row, page = request(client, "pull_later_hydration", "GET", f"/api/v1/sync/pull?cursor={cursor}&limit=100")
                                if not page_row["ok"]:
                                    add(page_row)
                                    break
                                found = any(item.get("entity_id") == target["entity_id"] and item.get("version") == 2 for item in page["items"])
                                if found or not page["has_more"]:
                                    if not found:
                                        page_row["ok"], page_row["code"] = False, "HYDRATION_MISSING"
                                    add(page_row)
                                    break
                                cursor = page["next_cursor"]
                            else:
                                page_row["ok"], page_row["code"] = False, "HYDRATION_PAGE_CAP"
                                add(page_row)
                return output

        started = time.monotonic()
        deadline = started + min(args.seconds, 120)
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            worker_rows = []
            for future in as_completed([pool.submit(worker, i) for i in range(args.workers)]):
                result = future.result()
                worker_rows.extend(result)
                rows.extend(result)
        after = db_sample(site["db_url"])
        elapsed = time.monotonic() - started
        if not worker_rows:
            raise RuntimeError("No measured workload completed")
        summary = summarize(rows)
        failures = threshold_failures(summary)
        output = {"config": {"workers": args.workers, "iterations": args.iterations, "batch_size": args.batch_size, "upload_kib": args.upload_kib},
                  "elapsed_seconds": round(elapsed, 2), "requests_per_second": round(sum(row["name"] != "list_search_filter_local" for row in worker_rows) / elapsed, 2),
                  "database": {"before": before, "after": after}, "api_peak_rss_bytes": stop.peak_rss_bytes,
                  "stop_reason": stop.reason, "threshold_failures": failures,
                  "summary": summary, "requests": rows}
        Path(args.output).write_text(json.dumps(output, indent=2), encoding="utf-8")
        print(json.dumps({"output": args.output, "summary": output["summary"]}, indent=2))
        return 0 if not stop.reason and not failures and all(row["ok"] or row.get("expected") for row in rows) else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--iterations", type=int, default=5)
    parser.add_argument("--seconds", type=int, default=60)
    parser.add_argument("--upload-kib", type=int, default=64)
    parser.add_argument("--batch-size", type=int, default=1)
    parser.add_argument("--output", default="phase8-load.json")
    raise SystemExit(run(parser.parse_args()))
