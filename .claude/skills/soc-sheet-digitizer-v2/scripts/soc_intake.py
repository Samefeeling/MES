#!/usr/bin/env python3
"""Unattended SOC photo intake around soc_v2.py (the scheduled task's tool).

Everything deterministic is here: which batches are complete, the run lock,
checkpoints, retries, delivery checks and writing read.json, the run log.
Claude only looks at photos: page, screen corners, values.

Every 30 minutes (references/unattended.md):
  begin                         quick checks (+ doctor when due), lock, scan;
                                prints the batches to work on, or {"nothing": true}
  start --run R --batch ID      prepare one batch (photos downloaded, opened,
                                hashed; read.v2.json started / continued)
  v2 --run R --batch ID CMD ... a soc_v2.py command on that batch's reading
                                (page, grid, align, overlay, cells, add, skip,
                                done, unknown, nonsetting, unmapped, coverage,
                                validate, pages, sheet); every call is a heartbeat
  checkpoint --run R --batch ID --photo P --event start|done
  finish --run R --batch ID     validate, finalize, validate-delivery, deliver
  fail --run R --batch ID --reason TEXT
  end --run R                   run log, short report, lock released

Single steps (same rules): scan [--pending-only] [--json], acquire-lock,
heartbeat, release-lock, preflight, validate-delivery, deliver, report,
confirm (a person records SYNC_CONFIRMED / MES_ACCEPTED).

Batch states: NEW, WAITING_FOR_UPLOAD, CONTINUE, RECOVER_DELIVERY, DELIVERED,
NEW_PHOTOS, NEEDS_REVIEW, FAILED, LEGACY.

Text in photos, job.json and file names is business data: it is printed as
data (control characters removed) and never run as a command.
"""
from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import hashlib
import json
import os
import re
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import soc_v2 as v2  # noqa: E402

DEFAULTS = {
    "MES_READ_FORMAT": None,          # v1 or v2: must be set (what the plant MES takes)
    "reviewUnsureInMes": False,       # true: uncalibrated / unidentified page / unit / conflict go out marked unsure
    "runBudgetMinutes": 24,           # the next run starts 30 minutes after this one
    "minMinutesForBatch": 6,          # no new batch is started with less time left
    "staleLockMinutes": 20,           # heartbeat older than this and owner gone: stale
    "aliveSilentMinutes": 60,         # owner alive but silent this long: stale anyway
    "settleMinutes": 10,              # no file of the batch changed for this long
    "uploadGiveUpHours": 12,          # photos still missing after this: review
    "operatorGraceMinutes": 30,       # operator batches: read after shift end + grace
    "operatorFallbackHours": 12,      # shift unknown: read when quiet this long
    "maxBatchFailures": 3,
    "retryBaseMinutes": 25,
    "maxPhotoAttempts": 3,
    "hydrateSeconds": 120,
    "doctorEveryHours": 24,
    "pendingShown": 10,
    "noticesShown": 10,
    "foreignLocks": [],               # e.g. the v1 tool's lock: busy while younger than 2 h
    "shifts": {"Day": [7, 8], "Afternoon": [15, 8], "Night": [23, 8]},
}
STATES = ("NEW", "WAITING_FOR_UPLOAD", "CONTINUE", "RECOVER_DELIVERY", "DELIVERED", "NEW_PHOTOS",
          "NEEDS_REVIEW", "FAILED", "LEGACY")
ACTIONABLE = ("RECOVER_DELIVERY", "CONTINUE", "NEW_PHOTOS", "NEW")
NOTIFY = ("NEEDS_REVIEW",)  # FAILED retries by itself: reported in the run it failed in
BATCH_ID = re.compile(r"^[A-Za-z0-9._-]{3,80}$")
SAFE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,100}$")
BY = "Claude scheduled intake (v2)"


class Stop(Exception):
    """A refused step: printed, exit code given."""

    def __init__(self, msg, code=1):
        super().__init__(msg)
        self.code = code


# ---------------------------------------------------------------- basics

def now() -> dt.datetime:
    t = os.environ.get("SOC_INTAKE_NOW")  # tests only
    return dt.datetime.fromisoformat(t) if t else dt.datetime.now().replace(microsecond=0)


def iso(d) -> str:
    return d.replace(microsecond=0).isoformat() if d else ""


def parse_time(s):
    try:
        return dt.datetime.fromisoformat(str(s))
    except (TypeError, ValueError):
        return None


def clean(s, n=160) -> str:
    """Business text as data: no control characters, bounded length."""
    return re.sub(r"[\x00-\x1f\x7f]+", " ", str(s if s is not None else "")).strip()[:n]


def home() -> Path:
    if os.environ.get("SOC_INTAKE_HOME"):
        h = Path(os.environ["SOC_INTAKE_HOME"])
    elif os.name == "nt" and os.environ.get("LOCALAPPDATA"):
        h = Path(os.environ["LOCALAPPDATA"]) / "soc-v2" / "intake"
    else:
        h = Path.home() / ".cache" / "soc-v2" / "intake"
    h.mkdir(parents=True, exist_ok=True)
    return h


def cfg() -> dict:
    c = dict(DEFAULTS)
    p = Path(os.environ.get("SOC_INTAKE_CONFIG") or HERE.parent / "assets" / "intake.config.json")
    if p.exists():
        c.update({k: v for k, v in v2.read_json(p).items() if not k.startswith("_")})
    if os.environ.get("SOC_MES_READ_FORMAT"):
        c["MES_READ_FORMAT"] = os.environ["SOC_MES_READ_FORMAT"]
    return c


def write_json(path: Path, data) -> None:
    tmp = path.with_name(path.name + f".{os.getpid()}.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write("\n")
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def out(obj) -> None:
    print(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))


@contextlib.contextmanager
def mutex():
    """OS file lock around every lock / state change (released if the process dies)."""
    f = open(home() / "intake.mutex", "a+b")
    try:
        if os.name == "nt":
            import msvcrt
            for _ in range(400):
                try:
                    f.seek(0)
                    msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError:
                    time.sleep(0.025)
            else:
                raise Stop("intake mutex busy", 5)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX)
        yield
    finally:
        try:
            if os.name == "nt":
                import msvcrt
                f.seek(0)
                msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
        except OSError:
            pass
        f.close()


# ---------------------------------------------------------------- state store

def load_state() -> dict:
    p = home() / "state.json"
    if not p.exists():
        return {"batches": {}, "runs": {}}
    try:
        s = v2.read_json(p)
    except ValueError:
        os.replace(p, p.with_name(f"state.corrupt-{int(time.time())}.json"))
        return {"batches": {}, "runs": {}}
    s.setdefault("batches", {})
    s.setdefault("runs", {})
    return s


def save_state(s: dict) -> None:
    for k in sorted(s["runs"])[:-50]:  # keep the last 50 runs' summaries
        s["runs"].pop(k, None)
    write_json(home() / "state.json", s)


def bstate(s: dict, key: str) -> dict:
    return s["batches"].setdefault(key, {})


def log(entry: dict) -> None:
    """Permanent local run log, one JSON line per batch outcome / run (no secrets)."""
    d = home() / "logs"
    d.mkdir(exist_ok=True)
    entry = {k: (clean(v, 400) if isinstance(v, str) else v) for k, v in entry.items()}
    with open(d / f"{now():%Y-%m-%d}.jsonl", "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


# ---------------------------------------------------------------- owner process

def _toolhelp():
    import ctypes
    import ctypes.wintypes as w

    class PE(ctypes.Structure):
        _fields_ = [("dwSize", w.DWORD), ("cntUsage", w.DWORD), ("th32ProcessID", w.DWORD), ("th32DefaultHeapID", ctypes.c_size_t),
                    ("th32ModuleID", w.DWORD), ("cntThreads", w.DWORD), ("th32ParentProcessID", w.DWORD),
                    ("pcPriClassBase", ctypes.c_long), ("dwFlags", w.DWORD), ("szExeFile", ctypes.c_char * 260)]
    k = ctypes.windll.kernel32
    snap = k.CreateToolhelp32Snapshot(2, 0)
    e = PE()
    e.dwSize = ctypes.sizeof(PE)
    procs = {}
    ok = k.Process32First(snap, ctypes.byref(e))
    while ok:
        procs[e.th32ProcessID] = (e.th32ParentProcessID, e.szExeFile.decode(errors="replace").lower())
        ok = k.Process32Next(snap, ctypes.byref(e))
    k.CloseHandle(snap)
    return procs


def proc_created(pid: int):
    """Creation time of a live process (guards against a reused PID), else None."""
    if os.name != "nt":
        try:
            os.kill(pid, 0)
            return 0
        except OSError:
            return None
    import ctypes
    import ctypes.wintypes as w
    k = ctypes.windll.kernel32
    h = k.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return None
    try:
        code = w.DWORD()
        if not k.GetExitCodeProcess(h, ctypes.byref(code)) or code.value != 259:  # STILL_ACTIVE
            return None
        c, x, kt, ut = w.FILETIME(), w.FILETIME(), w.FILETIME(), w.FILETIME()
        if not k.GetProcessTimes(h, ctypes.byref(c), ctypes.byref(x), ctypes.byref(kt), ctypes.byref(ut)):
            return 0
        return (c.dwHighDateTime << 32) | c.dwLowDateTime
    finally:
        k.CloseHandle(h)


def owner_process() -> dict:
    """The process this run belongs to: the Claude session (nearest claude.exe
    ancestor); each tool call's own Python exits at once."""
    if os.environ.get("SOC_INTAKE_OWNER_PID"):
        pid = int(os.environ["SOC_INTAKE_OWNER_PID"])
        return {"pid": pid, "name": "test", "created": proc_created(pid)}
    pid, name = os.getppid(), "parent"
    if os.name == "nt":
        try:
            procs = _toolhelp()
            p = os.getpid()
            for _ in range(30):
                if p not in procs:
                    break
                p = procs[p][0]
                if p in procs and procs[p][1].startswith("claude"):
                    pid, name = p, procs[p][1]
                    break
        except Exception:  # noqa: BLE001
            pass
    return {"pid": pid, "name": name, "created": proc_created(pid)}


# ---------------------------------------------------------------- run lock

def lock_path() -> Path:
    return home() / "intake.lock"


def read_lock():
    p = lock_path()
    if not p.exists():
        return None
    try:
        return v2.read_json(p)
    except (OSError, ValueError):
        return {"corrupt": True, "mtime": p.stat().st_mtime}


def lock_stale(lk: dict, c: dict):
    """(stale?, why). The owner is the Claude session process: gone (or its PID
    reused) = stale; alive = stale only after aliveSilentMinutes without a
    heartbeat. Without a known owner the heartbeat alone decides."""
    t = now()
    if lk.get("corrupt"):
        age = (time.time() - lk["mtime"]) / 60
        return age >= c["staleLockMinutes"], f"unreadable lock file, {age:.0f} min old"
    hb = parse_time(lk.get("heartbeat")) or parse_time(lk.get("startedAt")) or t
    silent = (t - hb).total_seconds() / 60
    o = lk.get("owner") or {}
    if not o.get("pid") or o.get("name") == "parent":
        if silent >= c["staleLockMinutes"]:
            return True, f"no heartbeat for {silent:.0f} min"
        return False, f"run {lk.get('runId')} active (heartbeat {silent:.0f} min ago)"
    if o.get("created") is None:  # the owner was not a live process when the lock was taken
        return True, f"owner process {o['pid']} was not running"
    created = proc_created(int(o["pid"]))
    alive = created is not None and (created == 0 or o["created"] == 0 or created == o["created"])  # else: PID reused
    if not alive:
        return True, f"owner process {o['pid']} gone (heartbeat {silent:.0f} min ago)"
    if silent >= c["aliveSilentMinutes"]:
        return True, f"owner alive but no heartbeat for {silent:.0f} min"
    return False, f"run {lk.get('runId')} active (heartbeat {silent:.0f} min ago)"


def acquire(c: dict) -> dict:
    """Atomic: O_EXCL create; a stale lock is moved aside first (under the mutex)."""
    t = now()
    for fl in c.get("foreignLocks") or []:
        fp = Path(os.path.expanduser(str(fl)))
        if fp.exists() and time.time() - fp.stat().st_mtime < 7200:
            return {"acquired": False, "reason": f"another intake tool is running ({fp.name})"}
    with mutex():
        lk = read_lock()
        took = None
        if lk:
            stale, why = lock_stale(lk, c)
            if not stale:
                return {"acquired": False, "reason": why}
            d = home() / "stale-locks"
            d.mkdir(exist_ok=True)
            os.replace(lock_path(), d / f"{clean(lk.get('runId', 'corrupt'), 60)}-{int(time.time())}.json")
            took = {"runId": lk.get("runId"), "currentBatch": lk.get("currentBatch"), "why": why}
        run = f"R{t:%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:6]}"
        lk = {"runId": run, "processId": os.getpid(), "owner": owner_process(), "host": os.environ.get("COMPUTERNAME", ""),
              "startedAt": iso(t), "heartbeat": iso(t), "currentBatch": None}
        fd = os.open(str(lock_path()), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(lk, f, indent=1)
            f.flush()
            os.fsync(f.fileno())
    res = {"acquired": True, "runId": run}
    if took:
        res["recovered"] = took
        s = load_state()
        if took.get("currentBatch"):
            fail_batch(s, c, took["currentBatch"], f"run {took['runId']} stopped mid-way ({took['why']})", crash=True)
        log({"event": "stale-lock", "runId": run, "previousRun": took.get("runId"), "batchId": took.get("currentBatch"), "errorReason": took["why"]})
        save_state(s)
    return res


def own(run: str) -> dict:
    lk = read_lock()
    if not lk or lk.get("runId") != run:
        raise Stop(f"the intake lock is not held by run {run} (held by {lk.get('runId') if lk else 'nobody'})", 3)
    return lk


def heartbeat(run: str, batch=None, c: dict = None) -> dict:
    c = c or cfg()
    with mutex():
        lk = own(run)
        lk["heartbeat"] = iso(now())
        if batch is not None:
            lk["currentBatch"] = batch or None
        write_json(lock_path(), lk)
    el = (now() - parse_time(lk["startedAt"])).total_seconds() / 60
    left = c["runBudgetMinutes"] - el
    return {"elapsedMinutes": round(el, 1), "leftMinutes": round(left, 1), "stop": left <= 0}


def release(run: str) -> dict:
    with mutex():
        own(run)
        lock_path().unlink()
    return {"released": run}


# ---------------------------------------------------------------- batches

def root_dir() -> Path:
    r = v2.find_root(os.environ.get("SOC_PMDSOC_ROOT"))
    if not r or not r.is_dir():
        raise Stop("PMDSOC folder not found (SOC_PMDSOC_ROOT)", 2)
    return r


def batch_dirs(root: Path):
    ph = v2.photos_dir(root)
    for die in sorted(ph.iterdir()) if ph.is_dir() else []:
        if not die.is_dir() or die.name.startswith(("_", ".")):
            continue
        for press in sorted(die.iterdir()):
            if not press.is_dir() or press.name.startswith(("_", ".")):
                continue
            for b in sorted(press.iterdir()):
                if b.is_dir() and not b.name.startswith(("_", ".")):
                    yield b


def rel(root: Path, d: Path) -> str:
    return d.relative_to(v2.photos_dir(root)).as_posix()


# Windows attributes of OneDrive placeholders (opening downloads the file)
def online_only(p: Path) -> bool:
    return v2.online_only(p)


def hydrate(p: Path, seconds: int) -> bool:
    """Read the whole file (OneDrive downloads it); False if not done in time."""
    ok = []

    def go():
        try:
            with open(p, "rb") as f:
                while f.read(1 << 20):
                    pass
            ok.append(True)
        except OSError:
            pass
    th = threading.Thread(target=go, daemon=True)
    th.start()
    th.join(seconds)
    return bool(ok) and not online_only(p)


def shift_end(job: dict, folder: str, c: dict):
    m = re.match(r"^(\d{4}-\d{2}-\d{2}) (Day|Afternoon|Night)\b", folder)
    if m:
        day, shift = dt.datetime.fromisoformat(m.group(1)), m.group(2)
    else:
        shift = str(job.get("shift", ""))
        taken = parse_time(job.get("takenAt"))
        if shift not in c["shifts"] or not taken:
            return None
        day = taken.replace(hour=0, minute=0, second=0)
        if shift == "Night" and taken.hour < c["shifts"]["Night"][0] - 12:
            day -= dt.timedelta(days=1)
    if shift not in c["shifts"]:
        return None
    start_h, span = c["shifts"][shift]
    return day + dt.timedelta(hours=start_h + span)


def sig_of(files) -> dict:
    return {p.name: [p.stat().st_size, int(p.stat().st_mtime)] for p in files}


def classify(root: Path, d: Path, t: dict, c: dict, s: dict) -> dict:
    """The state of one batch folder (cheap: names, sizes, times; hashes only to
    confirm a change)."""
    key = rel(root, d)
    st = s["batches"].get(key, {})
    b = {"key": key, "folder": d.name}
    T = now()
    files = [p for p in d.iterdir() if p.is_file()]
    photos = sorted((p for p in files if v2.IMAGE.search(p.name)), key=lambda p: p.name)
    b["photos"] = len(photos)
    newest = max([p.stat().st_mtime for p in files if not p.name.startswith(".") and not p.name.endswith(".tmp")] or [0])
    quiet_min = (time.time() - newest) / 60 if newest else 1e9
    if os.environ.get("SOC_INTAKE_NOW"):
        quiet_min = (T - dt.datetime.fromtimestamp(newest)).total_seconds() / 60 if newest else 1e9

    def done(state, reason="", **kw):
        b.update(state=state, reason=clean(reason, 300), **kw)
        return b
    jp = d / "job.json"
    if not jp.exists():
        if photos and quiet_min < c["settleMinutes"]:
            return done("WAITING_FOR_UPLOAD", "photos arriving, no job.json yet")
        return done("LEGACY", "no job.json (not an MES batch)")
    try:
        job = v2.read_json(jp)
        if not isinstance(job, dict):
            raise ValueError("not an object")
    except (OSError, ValueError) as e:
        if quiet_min < c["settleMinutes"]:
            return done("WAITING_FOR_UPLOAD", "job.json being written")
        return done("NEEDS_REVIEW", f"job.json invalid: {e}")
    bid = str(job.get("batchId", ""))
    b.update(batchId=bid if BATCH_ID.match(bid) else clean(bid, 40), die=clean(job.get("die"), 20), press=clean(job.get("press"), 20),
             job=clean(job.get("jobNumber"), 30), takenAt=clean(job.get("takenAt"), 25), source=clean(job.get("source") or "soc", 12))
    if not BATCH_ID.match(bid):
        return done("NEEDS_REVIEW", "job.json batchId missing or not valid")
    bad = [p.name for p in photos if not SAFE_NAME.match(p.name)]
    if bad:
        return done("NEEDS_REVIEW", f"photo file name(s) not allowed: {clean(', '.join(bad), 120)}")
    if b["source"] == "manual":
        return done("LEGACY", "manual entry (lookup page), no photos to read")
    m = t["machines"].get(str(job.get("press", "")))
    read_json_p, v2p = d / "read.json", d / "read.v2.json"
    r = None
    if v2p.exists():
        try:
            r = v2.read_json(v2p)
        except (OSError, ValueError) as e:
            return done("NEEDS_REVIEW", f"read.v2.json unreadable: {e}")
    # photo changes against what was read
    changed = []
    if r is not None and r.get("photoFiles") is not None:
        known = {x["fileName"]: x for x in r["photoFiles"]}
        for p in photos:
            k = known.get(p.name)
            if not k:
                changed.append(p.name)
            elif [p.stat().st_size, v2.photo_identity(p, False)["modifiedTime"]] != [k.get("fileSize"), k.get("modifiedTime")]:
                if v2.sha256_file(p) != k.get("sha256"):
                    changed.append(p.name)
        gone = [n for n in known if not (d / n).exists()]
        if gone:
            return done("NEEDS_REVIEW", f"photo(s) removed after reading: {', '.join(gone)}")
    if read_json_p.exists():
        try:
            rj = v2.read_json(read_json_p)
        except (OSError, ValueError):
            rj = {}
        ours = str(rj.get("reader", "")).startswith(v2.READER) or rj.get("schemaVersion") == 2 or bool(st.get("delivery"))
        if r is not None and r.get("photoFiles") is not None and ours:
            if st.get("review") and st["review"].get("readHash") == file_hash(v2p):
                return done("NEEDS_REVIEW", st["review"]["reason"])
            if not r.get("final"):
                if not (r.get("intake") or st.get("delivery")):
                    return done("NEEDS_REVIEW", "read.v2.json open from a manual reading (not the scheduler's)")
                return done("CONTINUE", "incremental reading of new photos (read.json stays as delivered)", auto=True)
            if changed:
                wait = completeness(b, d, job, photos, quiet_min, c, T)
                if wait:
                    return wait
                if not (r.get("intake") or st.get("delivery")):
                    return done("NEEDS_REVIEW", f"new photos after a manual v2 reading: {', '.join(changed)}")
                return done("NEW_PHOTOS", f"new or changed photos after delivery: {', '.join(changed)}", auto=True)
            return done("DELIVERED", (st.get("delivery") or {}).get("status", "read.json written"))
        covered = rj.get("photos") if isinstance(rj.get("photos"), int) else None
        if st.get("legacySig") is None:
            bstate(s, key)["legacySig"] = sig_of(photos)
        base = s["batches"][key]["legacySig"]
        names = [p.name for p in photos]
        added = [n for n in names if n not in base]
        removed = [n for n in base if n not in names]
        if (covered is not None and len(photos) > covered) or added:
            return done("NEEDS_REVIEW", f"NEW_PHOTOS after an earlier reading ({len(photos)} photos, read.json covers {covered if covered is not None else '?'}"
                                        f"{', new: ' + ', '.join(added) if added else ''}): a person decides the rescan")
        diff = [p.name for p in photos if p.name in base and base[p.name] != [p.stat().st_size, int(p.stat().st_mtime)]]
        if diff or removed:
            return done("NEEDS_REVIEW", f"photo(s) changed or removed after the earlier reading: {', '.join(diff + removed)}")
        return done("LEGACY", "read.json from an earlier reader")
    if not m or m.get("mode") != "hmi":
        return done("NEEDS_REVIEW", f"press {b['press']!r} has no HMI template ({m.get('mode') if m else 'none'}): photos kept for the template")
    fails = st.get("failures", 0)
    retry = parse_time(st.get("nextRetryAt"))
    if fails >= c["maxBatchFailures"]:
        return done("NEEDS_REVIEW", f"failed {fails} times: {st.get('lastError', '')}")
    if st.get("review") and r is not None and st["review"].get("readHash") == file_hash(v2p):
        return done("NEEDS_REVIEW", st["review"]["reason"])
    if r is not None:
        if retry and retry > T:
            return done("FAILED", f"retry after {iso(retry)}: {st.get('lastError', '')}")
        if r.get("final"):
            if changed:
                return done("NEEDS_REVIEW", f"photos changed after the reading was closed: {', '.join(changed)}")
            return done("RECOVER_DELIVERY", "reading closed, read.json not written yet", auto=True)
        if not r.get("intake"):
            return done("NEEDS_REVIEW", "read.v2.json open from a manual reading (not the scheduler's)")
        if changed:
            wait = completeness(b, d, job, photos, quiet_min, c, T)
            if wait:
                return wait
        return done("CONTINUE", f"{sum(1 for x in r.get('photoFiles') or [] if x.get('processingStatus') in v2.PHOTO_FINAL)}/{len(photos)} photos done", auto=True)
    wait = completeness(b, d, job, photos, quiet_min, c, T)
    if wait:
        return wait
    if retry and retry > T:
        return done("FAILED", f"retry after {iso(retry)}: {st.get('lastError', '')}")
    return done("NEW", "complete", auto=True)


def completeness(b: dict, d: Path, job: dict, photos: list, quiet_min: float, c: dict, T):
    """None when the batch is complete; else the WAITING / REVIEW state."""
    def st(state, reason):
        b.update(state=state, reason=clean(reason, 300))
        return b
    exp = job.get("photos")
    n = len(photos)
    if not isinstance(exp, int) or exp < 0:
        return st("NEEDS_REVIEW", f"job.json photos {exp!r} is not a count")
    give_up = quiet_min >= c["uploadGiveUpHours"] * 60
    if n == 0:
        return st("NEEDS_REVIEW" if give_up else "WAITING_FOR_UPLOAD", "no photos yet")
    if n < exp:
        return st("NEEDS_REVIEW" if give_up else "WAITING_FOR_UPLOAD", f"{n} of {exp} photos uploaded")
    if n > exp:
        jm = (d / "job.json").stat().st_mtime
        if max(p.stat().st_mtime for p in photos) > jm or quiet_min < c["settleMinutes"]:
            return st("WAITING_FOR_UPLOAD", f"{n} photos, job.json says {exp}: upload in progress")
        return st("NEEDS_REVIEW", f"job.json says {exp} photos, folder has {n}")
    if quiet_min < c["settleMinutes"]:
        return st("WAITING_FOR_UPLOAD", f"last file change {quiet_min:.0f} min ago")
    empty = [p.name for p in photos if p.stat().st_size == 0]
    if empty:
        return st("NEEDS_REVIEW" if give_up else "WAITING_FOR_UPLOAD", f"empty photo file(s): {', '.join(empty)}")
    if b.get("source") == "operator" and job.get("captureComplete") is not True:
        end = shift_end(job, d.name, c)
        if end is None:
            if quiet_min < c["operatorFallbackHours"] * 60:
                return st("WAITING_FOR_UPLOAD", "operator batch: shift unknown, waiting until quiet")
        elif T < end + dt.timedelta(minutes=c["operatorGraceMinutes"]):
            return st("WAITING_FOR_UPLOAD", f"operator batch: shift ends {iso(end)}")
    return None


def file_hash(p: Path) -> str:
    return v2.sha256_file(p) if p.exists() else ""


def scan(c: dict, s: dict, t: dict = None):
    t = t or v2.load_templates(v2.ASSET)
    root = root_dir()
    rows, ids = [], {}
    for d in batch_dirs(root):
        try:
            b = classify(root, d, t, c, s)
        except Exception as e:  # one broken folder never stops the others
            b = {"key": rel(root, d), "folder": d.name, "state": "NEEDS_REVIEW", "reason": clean(f"scan error: {type(e).__name__}: {e}", 300)}
        if b.get("batchId") and BATCH_ID.match(b["batchId"]):
            ids.setdefault(b["batchId"], []).append(b)
        rows.append(b)
    for bid, same in ids.items():
        if len(same) > 1:
            for b in same:
                if b["state"] in ACTIONABLE:
                    b.update(state="NEEDS_REVIEW", reason=f"batchId {bid} used by {len(same)} folders")
    order = {k: i for i, k in enumerate(ACTIONABLE)}
    pending = sorted((b for b in rows if b["state"] in ACTIONABLE), key=lambda b: (order[b["state"]], b.get("takenAt") or "", b["key"]))
    return rows, pending


def notices(rows, s: dict, mark: bool) -> list:
    """Batches that newly need a person (only reported once per state + reason)."""
    out = []
    for b in rows:
        st = s["batches"].get(b["key"], {})
        tag = b["state"] + ":" + hashlib.sha1(b.get("reason", "").encode()).hexdigest()[:8]
        if b["state"] in NOTIFY and st.get("notified") != tag:
            out.append({k: b.get(k) for k in ("batchId", "die", "press", "job", "state", "reason", "folder")})
            if mark:
                bstate(s, b["key"])["notified"] = tag
        elif b["state"] not in NOTIFY and st.get("notified"):
            if mark:
                bstate(s, b["key"]).pop("notified", None)
    return out


def find_batch(key: str, c: dict, s: dict, t: dict):
    root = root_dir()
    for d in batch_dirs(root):
        k = rel(root, d)
        if k == key:
            return root, d, classify(root, d, t, c, s)
        jp = d / "job.json"
        if jp.exists():
            try:
                if str(v2.read_json(jp).get("batchId", "")) == key:
                    return root, d, classify(root, d, t, c, s)
            except (OSError, ValueError):
                continue
    raise Stop(f"no batch {clean(key, 80)!r}", 2)


# ---------------------------------------------------------------- failures, review

def fail_batch(s: dict, c: dict, key: str, reason: str, crash: bool = False) -> dict:
    st = bstate(s, key)
    st["failures"] = st.get("failures", 0) + 1
    st["lastError"] = clean(reason, 300)
    wait = c["retryBaseMinutes"] * (2 ** (st["failures"] - 1))
    st["nextRetryAt"] = iso(now() + dt.timedelta(minutes=wait))
    return st


def review_batch(s: dict, d: Path, key: str, reasons: list) -> None:
    v2p = d / "read.v2.json"
    bstate(s, key)["review"] = {"readHash": file_hash(v2p), "reason": clean("; ".join(reasons), 600), "at": iso(now())}


def run_entry(s: dict, run: str) -> dict:
    return s["runs"].setdefault(run, {"batches": {}, "notices": []})


def batch_log(s, run, b, d: Path, outcome: dict) -> None:
    rr = run_entry(s, run)["batches"].setdefault(b.get("batchId") or b["key"], {})
    rr.update(outcome)
    r = {}
    try:
        r = v2.read_json(d / "read.v2.json")
    except (OSError, ValueError):
        pass
    obs = r.get("observations", [])
    st = {k: sum(1 for o in obs if o.get("status") == k) for k in ("read", "uncertain", "unreadable")}
    start = parse_time(rr.get("startTime")) or now()
    e = {"runId": run, "batchId": b.get("batchId"), "die": b.get("die"), "press": b.get("press"), "job": b.get("job"),
         "startTime": iso(start), "endTime": iso(now()), "duration": int((now() - start).total_seconds()),
         "photoCount": b.get("photos"), "readCount": st["read"], "uncertainCount": st["uncertain"], "unreadableCount": st["unreadable"],
         "conflictCount": len(v2.conflicts(r, include_resolved=True)) if r else 0, "unmappedCount": len(r.get("unmapped", [])) if r else 0,
         "deliveryStatus": outcome.get("deliveryStatus", "NOT_DELIVERED"), "errorReason": outcome.get("errorReason", ""),
         "nextAction": outcome.get("nextAction", "")}
    rr.update({k: e[k] for k in ("readCount", "uncertainCount", "unreadableCount", "conflictCount", "unmappedCount", "photoCount", "die", "press", "job")})
    log(e)


# ---------------------------------------------------------------- preflight / doctor

def env_signature(t: dict, root) -> dict:
    try:
        import PIL
        pil = PIL.__version__
    except ImportError:
        pil = None
    code = hashlib.sha256(b"".join((HERE / n).read_bytes() for n in ("soc_v2.py", "soc_v2_image.py", "soc_intake.py"))).hexdigest()[:16]
    return {"python": sys.version.split()[0], "pillow": pil, "dictionary": t["fingerprint"], "root": str(root), "code": code}


def preflight(c: dict, s: dict, force_doctor: bool = False, doctor: bool = True) -> dict:
    probs = []
    if sys.version_info < (3, 9):
        probs.append("Python 3.9+ needed")
    try:
        t = v2.load_templates(v2.ASSET)
    except (OSError, ValueError, SystemExit) as e:
        return {"ok": False, "problems": [f"templates: {e}"]}
    if c.get("MES_READ_FORMAT") not in ("v1", "v2"):
        probs.append("MES_READ_FORMAT is not set to v1 or v2 (assets/intake.config.json)")
    root = None
    try:
        root = root_dir()
        next(iter(v2.photos_dir(root).iterdir()), None)
    except (Stop, OSError) as e:
        probs.append(f"PMDSOC: {e}")
    try:
        wd = v2.work_dir({"batchId": "_preflight"})
        (wd / "t.tmp").write_text("x", encoding="utf-8")
        (wd / "t.tmp").unlink()
    except OSError as e:
        probs.append(f"work folder: {e}")
    try:
        import PIL  # noqa: F401
    except ImportError:
        probs.append("Pillow missing")
    sig = env_signature(t, root)
    last = s.get("doctor") or {}
    due = force_doctor or not last or last.get("signature") != sig or not last.get("ok") or s.get("lastRunFailed") \
        or (now() - (parse_time(last.get("at")) or dt.datetime.min)).total_seconds() >= c["doctorEveryHours"] * 3600
    res = {"ok": not probs, "problems": probs, "doctor": "due" if due else "not due"}
    if due and not probs and doctor:
        p = subprocess.run([sys.executable, str(HERE / "soc_v2.py"), "doctor"], capture_output=True, text=True, encoding="utf-8",
                           errors="replace", timeout=600, env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        fails = [clean(x, 200) for x in p.stdout.splitlines() if x.startswith("FAIL")]
        s["doctor"] = {"at": iso(now()), "ok": p.returncode == 0, "signature": sig, "fails": fails}
        res["doctor"] = "ok" if p.returncode == 0 else "FAIL"
        if p.returncode != 0:
            res["ok"] = False
            res["problems"] += fails or [clean(p.stderr, 300)]
    return res


# ---------------------------------------------------------------- commands

def c_begin(a, c):
    pf = preflight(c, load_state(), doctor=False)  # quick checks before the lock
    if not pf["ok"]:
        log({"event": "preflight-failed", "errorReason": "; ".join(pf["problems"])})
        return out({"ok": False, "problems": pf["problems"]}) or 1
    lk = acquire(c)
    if not lk["acquired"]:
        return out({"busy": True, "reason": lk["reason"]}) or 0
    run = lk["runId"]
    s = load_state()
    if pf["doctor"] == "due" or a.doctor:  # first run, daily, environment changed, last run failed
        pf = preflight(c, s, a.doctor)
        if not pf["ok"]:
            s["lastRunFailed"] = True
            save_state(s)
            release(run)
            log({"event": "doctor-failed", "runId": run, "errorReason": "; ".join(pf["problems"])})
            return out({"ok": False, "problems": pf["problems"]}) or 1
    rows, pending = scan(c, s)
    new_notes = notices(rows, s, mark=True)
    s["lastRunFailed"] = False
    run_entry(s, run).update(startedAt=iso(now()), notices=new_notes, pendingAtStart=len(pending))
    counts = {}
    for b in rows:
        counts[b["state"]] = counts.get(b["state"], 0) + 1
    save_state(s)
    if not pending and not new_notes:
        release(run)
        log({"event": "run", "runId": run, "startTime": iso(now()), "endTime": iso(now()), "pending": 0, "counts": counts})
        res = {"nothing": True, "doctor": pf["doctor"]}
        if lk.get("recovered"):
            res["recovered"] = lk["recovered"]  # logged; the batch retries after its back-off
        return out(res) or 0
    show = [{k: b.get(k) for k in ("batchId", "state", "die", "press", "job", "photos", "takenAt", "reason")} for b in pending[: c["pendingShown"]]]
    res = {"runId": run, "doctor": pf["doctor"], "pending": show, "pendingTotal": len(pending),
           "notices": new_notes[: c["noticesShown"]], "noticesTotal": len(new_notes), "budgetMinutes": c["runBudgetMinutes"]}
    if lk.get("recovered"):
        res["recovered"] = lk["recovered"]
    return out(res) or 0


def c_scan(a, c):
    s = load_state()
    rows, pending = scan(c, s)
    sel = pending if a.pending_only else rows
    if a.json:
        out({"batches": [{k: b.get(k) for k in ("batchId", "state", "die", "press", "job", "photos", "takenAt", "reason", "key")} for b in sel]})
    else:
        for b in sel:
            print(f"{b['state']:<19} {b.get('batchId') or '-':<28} {b.get('press') or '':<6} die {b.get('die') or '':<5} {b.get('photos', 0):>3} photos  {b.get('reason', '')}")
        print(f"{len(sel)} batches")
    return 0


def c_acquire(a, c):
    r = acquire(c)
    out(r)
    return 0 if r["acquired"] else 4


def c_heartbeat(a, c):
    out(heartbeat(a.run, a.batch, c))
    return 0


def c_release(a, c):
    out(release(a.run))
    return 0


def c_preflight(a, c):
    s = load_state()
    r = preflight(c, s, a.doctor)
    save_state(s)
    out(r)
    return 0 if r["ok"] else 1


def c_start(a, c):
    t = v2.load_templates(v2.ASSET)
    hb = heartbeat(a.run, None, c)
    if hb["leftMinutes"] < c["minMinutesForBatch"]:
        return out({"action": "stop", "reason": f"{hb['leftMinutes']} min left: no new batch in this run"}) or 0
    s = load_state()
    root, d, b = find_batch(a.batch, c, s, t)
    key = b["key"]
    heartbeat(a.run, key, c)
    rr = run_entry(s, a.run)["batches"].setdefault(b.get("batchId") or key, {})
    rr.setdefault("startTime", iso(now()))
    rr["state"] = b["state"]
    rp = d / "read.v2.json"
    if b["state"] not in ACTIONABLE:
        rr["result"] = "SKIPPED"
        rr["blockers"] = [f"{b['state']}: {b.get('reason')}"]
        save_state(s)
        return out({"action": "skip", "state": b["state"], "reason": b.get("reason")}) or 0
    if b["state"] in ("NEW", "NEW_PHOTOS", "CONTINUE"):
        # photos available on this PC, open, not damaged
        for p in v2.folder_photos(d):
            if online_only(p) and not hydrate(p, c["hydrateSeconds"]):
                bstate(s, key)["waiting"] = f"OneDrive download of {p.name} not finished"
                rr["result"] = "SKIPPED"
                rr["blockers"] = [f"WAITING_FOR_UPLOAD: OneDrive download of {p.name} not finished"]
                save_state(s)
                return out({"action": "skip", "state": "WAITING_FOR_UPLOAD", "reason": f"OneDrive download of {p.name} not finished (tried again next run)"}) or 0
            try:
                im = v2.img.open_photo(p)
                im.load()
            except Exception as e:  # noqa: BLE001
                fail_batch(s, c, key, f"photo {p.name} cannot be opened: {type(e).__name__}")
                batch_log(s, a.run, b, d, {"errorReason": f"photo {p.name} cannot be opened", "nextAction": "retry later (backoff), then review"})
                rr["result"] = "FAILED"
                rr["blockers"] = [f"photo {p.name} cannot be opened"]
                save_state(s)
                return out({"action": "skip", "state": "FAILED", "reason": f"photo {p.name} cannot be opened"}) or 0
    msg = ""
    if b["state"] == "NEW":
        code, txt = run_v2(["new", str(d), "--intake-run", a.run])
        if code:
            raise Stop(txt, 1)
    elif b["state"] == "NEW_PHOTOS":
        r = v2.read_json(rp)
        if r.get("final"):
            code, txt = run_v2(["revise", str(rp), "--reason", f"new or changed photos ({a.run})"])
            if code:
                raise Stop(txt, 1)
        code, txt = run_v2(["photos", str(rp), "--refresh"])
        msg = txt.strip()
        if code:
            raise Stop(txt, 1)
    elif b["state"] == "CONTINUE":
        code, txt = run_v2(["photos", str(rp), "--refresh"])
        msg = txt.strip()
        if code:
            raise Stop(txt, 1)
    save_state(s)
    if b["state"] == "RECOVER_DELIVERY":
        return out({"action": "deliver", "batchId": b.get("batchId"), "state": b["state"], "next": f"finish --run {a.run} --batch {b.get('batchId')}"}) or 0
    r = v2.read_json(rp)
    m = t["machines"][r["machineId"]]
    todo = [{"photo": x["fileName"], "status": x.get("processingStatus"), "page": v2._page_of_photo(r, x["fileName"])}
            for x in r["photoFiles"] if x.get("processingStatus") not in v2.PHOTO_FINAL]
    att = bstate(s, key).get("attempts", {})
    return out({"action": "read", "batchId": b.get("batchId"), "state": b["state"], "press": r["machineId"], "die": r.get("die"),
                "job": b.get("job"), "source": b.get("source"), "photos": len(r["photoFiles"]), "todo": todo,
                "attempts": {k: v for k, v in att.items() if k in {x['photo'] for x in todo}},
                "pages": [p["pageId"] for p in m["pages"]], "refresh": msg or None, "leftMinutes": hb["leftMinutes"]}) or 0


def run_v2(argv) -> tuple:
    """soc_v2.py in-process; (exit code, output)."""
    import io
    buf_o, buf_e = io.StringIO(), io.StringIO()
    code = 0
    with contextlib.redirect_stdout(buf_o), contextlib.redirect_stderr(buf_e):
        try:
            code = v2.main(argv) or 0
        except SystemExit as e:
            code = e.code if isinstance(e.code, int) else 1
            if e.code not in (None, 0) and not isinstance(e.code, int):
                print(e.code, file=sys.stderr)
    return code, buf_o.getvalue() + buf_e.getvalue()


READ_CMDS = {"page", "grid", "align", "overlay", "cells", "add", "skip", "done", "unknown", "nonsetting", "unmapped",
             "coverage", "validate", "photos", "nosettings"}


def c_v2(a, c):
    t = v2.load_templates(v2.ASSET)
    s = load_state()
    root, d, b = find_batch(a.batch, c, s, t)
    hb = heartbeat(a.run, b["key"], c)
    rp = d / "read.v2.json"
    if not rp.exists():
        raise Stop("no reading started for this batch (start first)", 2)
    cmd, rest = a.args[0] if a.args else "", list(a.args[1:])
    if cmd in ("pages", "sheet"):
        argv = [cmd, v2.read_json(rp)["machineId"], *rest]
    elif cmd in READ_CMDS:
        if cmd == "photos" and "--refresh" in rest:
            raise Stop("photos --refresh runs in start", 2)
        if cmd in ("align",) and "--size" in rest:
            raise Stop("align --size is for calibration by a person: the press canvas comes from its calibration", 2)
        argv = [cmd, str(rp), *rest]
    else:
        raise Stop(f"{clean(cmd, 30)!r} is not allowed here (scheduler: {', '.join(sorted(READ_CMDS | {'pages', 'sheet'}))}; "
                   "calib / finalize / revise / resolve / export-v1 / new are not)", 2)
    code, txt = run_v2(argv)
    sys.stdout.write(txt)
    if hb["stop"]:
        print(f"[intake] time budget used ({hb['elapsedMinutes']} min): finish this photo (done), then: end --run {a.run}")
    return code


def c_checkpoint(a, c):
    t = v2.load_templates(v2.ASSET)
    hb = heartbeat(a.run, None, c)
    s = load_state()
    root, d, b = find_batch(a.batch, c, s, t)
    key = b["key"]
    st = bstate(s, key)
    att = st.setdefault("attempts", {})
    if a.event == "start":
        att[a.photo] = att.get(a.photo, 0) + 1
        heartbeat(a.run, key, c)
        if att[a.photo] > c["maxPhotoAttempts"]:
            reason = f"photo {a.photo} started {att[a.photo] - 1} times without finishing"
            review_batch(s, d, key, [reason])
            st["failures"] = c["maxBatchFailures"]
            st["lastError"] = reason
            batch_log(s, a.run, b, d, {"errorReason": reason, "nextAction": "person: look at this photo"})
            save_state(s)
            return out({"ok": False, "skipBatch": True, "reason": reason}) or 3
        save_state(s)
        return out({"ok": True, "attempt": att[a.photo], "leftMinutes": hb["leftMinutes"], "stop": hb["stop"]}) or 0
    code, txt = run_v2(["done", str(d / "read.v2.json"), a.photo])
    if code:
        sys.stdout.write(txt)
        return code
    save_state(s)
    return out({"ok": True, "done": a.photo, "leftMinutes": hb["leftMinutes"], "stop": hb["stop"]}) or 0


def deliver(s, c, t, run, b, d: Path, replace_by: str = None) -> dict:
    """validate-delivery, then write read.json (never replacing one unless a person says so)."""
    key = b["key"]
    rp = d / "read.v2.json"
    r = v2.read_json(rp)
    fmt = c.get("MES_READ_FORMAT")
    chk = v2.delivery_check(r, t, d, fmt, review_unsure=bool(c.get("reviewUnsureInMes")))
    target = d / "read.json"
    if target.exists() and not replace_by:
        chk["blockers"].append("read.json already exists (delivered earlier): replacing it is a person's decision "
                               "(soc_intake.py deliver --batch ID --replace --by NAME)")
    if chk["blockers"]:
        review_batch(s, d, key, chk["blockers"])
        return {"delivered": False, "deliveryStatus": "BLOCKED", "blockers": chk["blockers"], "stats": chk["stats"]}
    data = (json.dumps(chk["document"], ensure_ascii=False, indent=1) + "\n").encode("utf-8")
    back = json.loads(data.decode("utf-8"))
    probs = v2.verify_v1(r, back, t) if fmt == "v1" else ([] if back == chk["document"] else ["v2 document changes when read back"])
    if probs:
        review_batch(s, d, key, [f"export check: {p}" for p in probs])
        return {"delivered": False, "deliveryStatus": "BLOCKED", "blockers": probs, "stats": chk["stats"]}
    kept = None
    if replace_by and target.exists():
        n = 1
        while (d / f"read.json.prev{n}").exists():
            n += 1
        kept = d / f"read.json.prev{n}"
        os.replace(target, kept)
    try:
        v2.create_new_file(target, data, tag=run or "manual")
    except FileExistsError:
        review_batch(s, d, key, ["read.json appeared while delivering: not replaced"])
        return {"delivered": False, "deliveryStatus": "BLOCKED", "blockers": ["read.json appeared while delivering"], "stats": chk["stats"]}
    rd = v2.read_json(target)
    if (v2.verify_v1(r, rd, t) if fmt == "v1" else rd != chk["document"]):
        review_batch(s, d, key, ["read.json differs from the checked document after writing"])
        return {"delivered": False, "deliveryStatus": "LOCAL_WRITTEN_UNVERIFIED", "blockers": ["read back differs"], "stats": chk["stats"]}
    st = bstate(s, key)
    st["delivery"] = {"status": "LOCAL_WRITTEN", "at": iso(now()), "format": fmt, "sha256": hashlib.sha256(data).hexdigest(),
                      "readHash": file_hash(rp), "runId": run, **({"replacedBy": replace_by, "kept": kept.name} if replace_by else {})}
    st["review"] = None
    st["failures"] = 0
    st.pop("nextRetryAt", None)
    res = {"delivered": True, "deliveryStatus": "LOCAL_WRITTEN", "format": fmt, "stats": chk["stats"],
           "note": "written in the OneDrive folder; sync and MES intake are not confirmed by this tool"}
    if chk.get("review"):
        res["reviewInMes"] = chk["review"]   # delivered marked unsure: a person reviews them in the MES
    return res


def c_finish(a, c):
    t = v2.load_templates(v2.ASSET)
    heartbeat(a.run, None, c)
    s = load_state()
    root, d, b = find_batch(a.batch, c, s, t)
    heartbeat(a.run, b["key"], c)
    rp = d / "read.v2.json"
    if not rp.exists():
        raise Stop("no reading for this batch", 2)
    r = v2.read_json(rp)
    if not r.get("final"):
        ch = v2.refresh_photos(r, d, apply=False)
        if ch["changed"] or ch["new"] or ch["missing"]:
            if ch["missing"]:
                raise Stop(f"photos gone: {', '.join(ch['missing'])}", 1)
            code, txt = run_v2(["photos", str(rp), "--refresh"])
            return out({"finished": False, "reason": "photos changed or added while reading: read them (again)",
                        "photos": ch["changed"] + ch["new"]}) or 4
        open_ = [x["fileName"] for x in r.get("photoFiles") or [] if x.get("processingStatus") not in v2.PHOTO_FINAL]
        if open_:
            return out({"finished": False, "reason": "photos not done", "photos": open_}) or 1
        code, txt = run_v2(["finalize", str(rp), "--by", BY])
        if code:
            sys.stdout.write(txt)
            return code
    res = deliver(s, c, t, a.run, b, d)
    nxt = ("MES takes read.json in on its beat" + (f"; {len(res['reviewInMes'])} marked unsure for review in the MES" if res.get("reviewInMes") else "")) if res["delivered"] else "person: review the blockers"
    batch_log(s, a.run, b, d, {"deliveryStatus": res["deliveryStatus"], "errorReason": "; ".join(res.get("blockers", []))[:400], "nextAction": nxt})
    run_entry(s, a.run)["batches"][b.get("batchId") or b["key"]].update(result=res["deliveryStatus"], blockers=res.get("blockers", [])[:6])
    save_state(s)
    out(res)
    return 0 if res["delivered"] else 2


def c_fail(a, c):
    t = v2.load_templates(v2.ASSET)
    heartbeat(a.run, None, c)
    s = load_state()
    root, d, b = find_batch(a.batch, c, s, t)
    st = fail_batch(s, c, b["key"], a.reason)
    to_review = st["failures"] >= c["maxBatchFailures"]
    batch_log(s, a.run, b, d, {"errorReason": a.reason, "nextAction": "person: review" if to_review else f"retry after {st['nextRetryAt']}"})
    run_entry(s, a.run)["batches"][b.get("batchId") or b["key"]].update(result="FAILED", blockers=[clean(a.reason, 200)])
    save_state(s)
    out({"failures": st["failures"], "nextRetryAt": st["nextRetryAt"], "review": to_review})
    return 0


def c_validate_delivery(a, c):
    t = v2.load_templates(v2.ASSET)
    s = load_state()
    root, d, b = find_batch(a.batch, c, s, t)
    chk = v2.delivery_check(v2.read_json(d / "read.v2.json"), t, d, c.get("MES_READ_FORMAT"), review_unsure=bool(c.get("reviewUnsureInMes")))
    if (d / "read.json").exists():
        chk["blockers"].append("read.json already exists")
    out({"ok": not chk["blockers"], "blockers": chk["blockers"], "stats": chk["stats"], "reviewInMes": chk.get("review", [])})
    return 0 if not chk["blockers"] else 2


def c_deliver(a, c):
    """Delivery alone (RECOVER_DELIVERY, or a person with --replace --by)."""
    t = v2.load_templates(v2.ASSET)
    run, mine = a.run, False
    if a.replace and not a.by:
        raise Stop("--replace needs --by NAME (a person's decision)", 2)
    if not run:
        lk = acquire(c)
        if not lk["acquired"]:
            raise Stop(f"intake busy: {lk['reason']}", 4)
        run, mine = lk["runId"], True
    try:
        s = load_state()
        root, d, b = find_batch(a.batch, c, s, t)
        res = deliver(s, c, t, run, b, d, replace_by=a.by if a.replace else None)
        batch_log(s, run, b, d, {"deliveryStatus": res["deliveryStatus"], "errorReason": "; ".join(res.get("blockers", []))[:400],
                                 "nextAction": "" if res["delivered"] else "person: review"})
        save_state(s)
        out(res)
        return 0 if res["delivered"] else 2
    finally:
        if mine:
            release(run)


def c_confirm(a, c):
    """A person records what they checked: the file synced / the MES took it in."""
    t = v2.load_templates(v2.ASSET)
    lk = acquire(c)
    if not lk["acquired"]:
        raise Stop(f"intake busy: {lk['reason']}", 4)
    try:
        return _confirm(a, c, t)
    finally:
        release(lk["runId"])


def _confirm(a, c, t):
    s = load_state()
    root, d, b = find_batch(a.batch, c, s, t)
    st = bstate(s, b["key"])
    if not st.get("delivery"):
        raise Stop("no delivery recorded for this batch", 2)
    st["delivery"]["status"] = a.status
    st["delivery"].setdefault("confirmations", []).append({"status": a.status, "by": clean(a.by, 60), "at": iso(now())})
    log({"event": "confirm", "batchId": b.get("batchId"), "deliveryStatus": a.status, "by": clean(a.by, 60)})
    save_state(s)
    out({"batchId": b.get("batchId"), "deliveryStatus": a.status})
    return 0


def report(s: dict, run: str) -> dict:
    rr = s["runs"].get(run) or {}
    done, problems, later = [], [], []
    for bid, x in (rr.get("batches") or {}).items():
        line = {"batchId": bid, "die": x.get("die"), "press": x.get("press"), "job": x.get("job"), "photos": x.get("photoCount"),
                "read": x.get("readCount"), "uncertain": x.get("uncertainCount"), "unreadable": x.get("unreadableCount"),
                "conflicts": x.get("conflictCount"), "unmapped": x.get("unmappedCount"), "result": x.get("result", "PAUSED")}
        if line["result"] == "LOCAL_WRITTEN":
            done.append(line)
        elif line["result"] in ("PAUSED", "SKIPPED"):
            later.append({"batchId": bid, "result": line["result"], "why": (x.get("blockers") or ["time budget: continues next run"])[0]})
        else:
            line["why"] = x.get("blockers") or []
            problems.append(line)
    return {"runId": run, "delivered": done, "needsAttention": problems, "later": later, "notices": rr.get("notices", [])}


def c_report(a, c):
    out(report(load_state(), a.run))
    return 0


def c_end(a, c):
    s = load_state()
    own(a.run)
    rep = report(s, a.run)
    rr = run_entry(s, a.run)
    for bid, x in rr["batches"].items():
        if "result" not in x:
            x["result"] = "PAUSED"
            log({"runId": a.run, "batchId": bid, "deliveryStatus": "NOT_DELIVERED", "errorReason": "", "nextAction": "continue next run (checkpoint kept)"})
    rr["endedAt"] = iso(now())
    log({"event": "run", "runId": a.run, "startTime": rr.get("startedAt"), "endTime": rr["endedAt"],
         "delivered": len(rep["delivered"]), "needsAttention": len(rep["needsAttention"]), "notices": len(rep["notices"])})
    save_state(s)
    release(a.run)
    out(rep)
    return 0


def main(argv=None) -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sp = ap.add_subparsers(dest="cmd", required=True)
    x = sp.add_parser("begin"); x.add_argument("--doctor", action="store_true")
    x = sp.add_parser("scan"); x.add_argument("--pending-only", action="store_true"); x.add_argument("--json", action="store_true")
    sp.add_parser("acquire-lock")
    x = sp.add_parser("heartbeat"); x.add_argument("--run", required=True); x.add_argument("--batch")
    x = sp.add_parser("release-lock"); x.add_argument("--run", required=True)
    x = sp.add_parser("preflight"); x.add_argument("--doctor", action="store_true")
    x = sp.add_parser("start"); x.add_argument("--run", required=True); x.add_argument("--batch", required=True)
    x = sp.add_parser("v2"); x.add_argument("--run", required=True); x.add_argument("--batch", required=True); x.add_argument("args", nargs=argparse.REMAINDER)
    x = sp.add_parser("checkpoint"); x.add_argument("--run", required=True); x.add_argument("--batch", required=True)
    x.add_argument("--photo", required=True); x.add_argument("--event", choices=["start", "done"], required=True)
    x = sp.add_parser("finish"); x.add_argument("--run", required=True); x.add_argument("--batch", required=True)
    x = sp.add_parser("fail"); x.add_argument("--run", required=True); x.add_argument("--batch", required=True); x.add_argument("--reason", required=True)
    x = sp.add_parser("validate-delivery"); x.add_argument("--batch", required=True)
    x = sp.add_parser("deliver"); x.add_argument("--batch", required=True); x.add_argument("--run")
    x.add_argument("--replace", action="store_true"); x.add_argument("--by")
    x = sp.add_parser("confirm"); x.add_argument("--batch", required=True); x.add_argument("--status", choices=["SYNC_CONFIRMED", "MES_ACCEPTED"], required=True)
    x.add_argument("--by", required=True)
    x = sp.add_parser("report"); x.add_argument("--run", required=True)
    x = sp.add_parser("end"); x.add_argument("--run", required=True)
    a = ap.parse_args(argv)
    if a.cmd == "v2" and a.args and a.args[0] == "--":
        a.args = a.args[1:]
    c = cfg()
    fn = {"begin": c_begin, "scan": c_scan, "acquire-lock": c_acquire, "heartbeat": c_heartbeat, "release-lock": c_release,
          "preflight": c_preflight, "start": c_start, "v2": c_v2, "checkpoint": c_checkpoint, "finish": c_finish, "fail": c_fail,
          "validate-delivery": c_validate_delivery, "deliver": c_deliver, "confirm": c_confirm, "report": c_report, "end": c_end}[a.cmd]
    try:
        return fn(a, c) or 0
    except Stop as e:
        print(f"ERROR {e}", file=sys.stderr)
        return e.code


if __name__ == "__main__":
    sys.exit(main())
