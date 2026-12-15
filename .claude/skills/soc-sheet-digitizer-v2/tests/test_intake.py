"""Regression tests of the unattended intake (soc_intake.py + soc_v2.py).

Synthetic batches only, each test in its own temporary PMDSOC, intake home,
work folder, calibration folder and template copy: no production photo,
read.json, calibration, SharePoint list or MES data is touched.

Run:  python -m unittest discover -s tests -t tests
"""
from __future__ import annotations

import datetime as dt
import importlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from contextlib import redirect_stdout
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKILL = HERE.parent
SCRIPTS = SKILL / "scripts"
INTAKE = SCRIPTS / "soc_intake.py"
TOOL = SCRIPTS / "soc_v2.py"
sys.path.insert(0, str(SCRIPTS))

try:
    from PIL import Image, ImageDraw
except ImportError:  # pragma: no cover
    Image = None

ISO = ["-I"] if subprocess.run([sys.executable, "-I", "-c", "import PIL"], capture_output=True).returncode == 0 else []
PRESS = "Batt1"
VG = "VALVE_GATE_1"
A, B = "B1.VG.VG01_DLY_TIME", "B1.VG.VG01_ACT_TIME"   # unit s
CORNERS = "0,0,1199,0,1199,899,0,899"
LATER = (dt.datetime.now() + dt.timedelta(hours=2)).replace(microsecond=0)


def J(p: Path):
    return json.loads(Path(p).read_text(encoding="utf-8"))


def dead_pid() -> int:
    p = subprocess.Popen([sys.executable, "-c", "pass"])
    p.wait()
    return p.pid


@unittest.skipIf(Image is None, "Pillow not installed")
class Intake(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="soc-intake-test-"))
        self.root = self.tmp / "PMDSOC"
        (self.root / "Photos").mkdir(parents=True)
        tpl = json.loads((SKILL / "assets" / "hmi_templates.json").read_text(encoding="utf-8-sig"))
        self.tpl_path = self.tmp / "templates.json"
        self.tpl_path.write_text(json.dumps(tpl), encoding="utf-8")
        cal = self.tmp / "cal" / PRESS
        cal.mkdir(parents=True)
        (cal / f"{VG}.json").write_text(json.dumps({"schema": "soc-calibration/1", "press": PRESS, "pageId": VG, "templateVersion": "v1",
                                                     "screen": {"width": 1200, "height": 900}, "blocks": [{"block": 0, "rect": [80, 120, 1040, 700]}],
                                                     "cells": {}, "status": "checked", "checkedBy": "test"}), encoding="utf-8")
        cfg = json.loads((SKILL / "assets" / "intake.config.json").read_text(encoding="utf-8"))
        cfg["foreignLocks"] = []
        cfg["reviewUnsureInMes"] = False   # the strict rules; test_18 turns it on
        (self.tmp / "config.json").write_text(json.dumps(cfg), encoding="utf-8")
        self.env = {**os.environ, "SOC_PMDSOC_ROOT": str(self.root), "SOC_INTAKE_HOME": str(self.tmp / "home"),
                    "SOC_V2_WORK": str(self.tmp / "work"), "SOC_V2_CAL_DIR": str(self.tmp / "cal"),
                    "SOC_V2_TEMPLATES": str(self.tpl_path), "SOC_INTAKE_CONFIG": str(self.tmp / "config.json"),
                    "SOC_INTAKE_OWNER_PID": str(os.getpid()), "SOC_INTAKE_NOW": LATER.isoformat(), "PYTHONIOENCODING": "utf-8"}
        self.env.pop("SOC_MES_READ_FORMAT", None)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    # ------------------------------------------------------------ helpers
    def run_(self, tool, *args, env=None):
        e = {**self.env, **(env or {})}
        p = subprocess.run([sys.executable, *ISO, str(tool), *map(str, args)], capture_output=True, text=True, encoding="utf-8", env=e)
        return p

    def intake(self, *args, code=0, env=None):
        p = self.run_(INTAKE, *args, env=env)
        if code is not None and p.returncode != code:
            raise AssertionError(f"intake {args}: exit {p.returncode} (wanted {code})\n{p.stdout}\n{p.stderr}")
        lines = [x for x in p.stdout.splitlines() if x.startswith("{")]
        return json.loads(lines[-1]) if lines else p

    def v2(self, *args, code=0, env=None):
        p = self.run_(TOOL, *args, env=env)
        if code is not None and p.returncode != code:
            raise AssertionError(f"soc_v2 {args}: exit {p.returncode} (wanted {code})\n{p.stdout}\n{p.stderr}")
        return p

    def photo(self, path: Path, seed: int):
        im = Image.new("RGB", (1200, 900), (190 + seed % 40, 205, 225))
        d = ImageDraw.Draw(im)
        d.rectangle([80 + seed * 7 % 300, 120, 600, 400], outline=(20, 30, 100), width=4)
        d.text((40, 30), f"VALVE GATE1 #{seed}", fill=(0, 0, 0))
        im.save(path, quality=88)

    def batch(self, name, photos=2, job=None, folder=None, die="999"):
        d = self.root / "Photos" / die / PRESS / (folder or f"2026-12-14 {name} Tester")
        d.mkdir(parents=True)
        for i in range(1, photos + 1):
            self.photo(d / f"{i:02d}.jpg", hash(name) % 97 + i)
        j = {"schema": 1, "batchId": f"B-{name}", "die": die, "press": PRESS, "partNum": "", "jobNumber": name, "setter": "Tester",
             "shift": "Day", "takenAt": "2026-12-14T08:00:00", "photos": photos, "source": "soc", **(job or {})}
        (d / "job.json").write_text(json.dumps(j), encoding="utf-8")
        return d

    def begin(self, **kw):
        return self.intake("begin", **kw)

    def read_vg(self, run, bid, photo, a="1.20", b="60.00", unit=None):
        """What Claude does for one HMI photo, through the scheduler wrapper."""
        self.intake("checkpoint", "--run", run, "--batch", bid, "--photo", photo, "--event", "start")
        self.intake("v2", "--run", run, "--batch", bid, "page", photo, VG)
        self.intake("v2", "--run", run, "--batch", bid, "align", photo, "--corners", CORNERS)
        extra = ["--unit", unit] if unit else []
        p = self.intake("v2", "--run", run, "--batch", bid, "add", photo, f"{A}={a}", f"{B}={b}", *extra)
        self.intake("v2", "--run", run, "--batch", bid, "skip", photo, "--rest", "--reason", "empty on screen")
        self.intake("checkpoint", "--run", run, "--batch", bid, "--photo", photo, "--event", "done")
        return p

    def nonsetting(self, run, bid, photo):
        self.intake("checkpoint", "--run", run, "--batch", bid, "--photo", photo, "--event", "start")
        self.intake("v2", "--run", run, "--batch", bid, "nonsetting", photo, "--reason", "defect photo of the part")

    def states(self):
        return {b["batchId"]: b for b in self.intake("scan", "--json")["batches"] if b.get("batchId")}

    def full_delivery(self, name):
        d = self.batch(name)
        r = self.begin()
        run = r["runId"]
        self.assertEqual(self.intake("start", "--run", run, "--batch", f"B-{name}")["action"], "read")
        self.read_vg(run, f"B-{name}", "01.jpg")
        self.nonsetting(run, f"B-{name}", "02.jpg")
        res = self.intake("finish", "--run", run, "--batch", f"B-{name}")
        self.assertTrue(res["delivered"], res)
        self.intake("end", "--run", run)
        return d

    # ------------------------------------------------------------ 0. happy path
    def test_00_happy_path_and_v1_check(self):
        d = self.full_delivery("OK")
        v1 = J(d / "read.json")
        ms = v1["record"]["machine_specific"]
        self.assertEqual([k for k in ms if k.endswith("@" + A)], [next(k for k in ms if k.endswith("@" + A))])
        self.assertEqual(ms[next(k for k in ms if k.endswith("@" + A))], ["1.20", "s"])
        self.assertEqual(v1["photos"], 2)
        self.assertEqual(self.states()["B-OK"]["state"], "DELIVERED")
        logs = list((self.tmp / "home" / "logs").glob("*.jsonl"))
        line = [json.loads(x) for x in logs[0].read_text(encoding="utf-8").splitlines() if '"B-OK"' in x][-1]
        for k in ("runId", "batchId", "die", "press", "job", "startTime", "endTime", "duration", "photoCount", "readCount",
                  "uncertainCount", "unreadableCount", "conflictCount", "unmappedCount", "deliveryStatus", "errorReason", "nextAction"):
            self.assertIn(k, line)
        self.assertEqual(line["deliveryStatus"], "LOCAL_WRITTEN")
        # nothing pending: the next run says only that
        self.assertEqual(self.begin(), {"nothing": True, "doctor": "not due"})

    # ------------------------------------------------------------ 1. two runs at once
    def test_01_two_runs_start_together(self):
        procs = [subprocess.Popen([sys.executable, *ISO, str(INTAKE), "acquire-lock"], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  text=True, env=self.env) for _ in range(4)]
        res = [json.loads(p.communicate()[0].strip().splitlines()[-1]) for p in procs]
        got = [r for r in res if r["acquired"]]
        self.assertEqual(len(got), 1, res)
        lock = J(self.tmp / "home" / "intake.lock")
        for k in ("runId", "processId", "startedAt", "heartbeat", "currentBatch"):
            self.assertIn(k, lock)
        # only the owner releases its lock
        self.intake("release-lock", "--run", "R-not-mine", code=3)
        self.assertTrue((self.tmp / "home" / "intake.lock").exists())
        self.intake("release-lock", "--run", got[0]["runId"])
        self.assertFalse((self.tmp / "home" / "intake.lock").exists())

    # ------------------------------------------------------------ 2. crash and recovery
    def test_02_crashed_run_recovers_from_checkpoint(self):
        self.batch("CRASH")
        gone = {"SOC_INTAKE_OWNER_PID": str(dead_pid())}
        r = self.intake("begin", env=gone)
        run = r["runId"]
        self.intake("start", "--run", run, "--batch", "B-CRASH", env=gone)
        self.read_vg(run, "B-CRASH", "01.jpg")
        self.intake("checkpoint", "--run", run, "--batch", "B-CRASH", "--photo", "02.jpg", "--event", "start", env=gone)
        # ... the session dies here (no end, lock left behind)
        self.assertTrue((self.tmp / "home" / "intake.lock").exists())
        r2 = self.begin()
        self.assertEqual(r2["recovered"]["runId"], run)
        self.assertTrue(r2["nothing"])                                   # the batch waits for its back-off
        self.assertEqual(self.states()["B-CRASH"]["state"], "FAILED")  # one failure, retried after the backoff
        later = {"SOC_INTAKE_NOW": (LATER + dt.timedelta(minutes=30)).isoformat()}
        r3 = self.intake("begin", env=later)
        self.assertEqual([b["state"] for b in r3["pending"]], ["CONTINUE"])
        s = self.intake("start", "--run", r3["runId"], "--batch", "B-CRASH", env=later)
        self.assertEqual([x["photo"] for x in s["todo"]], ["02.jpg"])  # 01.jpg is not read again
        self.assertEqual(s["attempts"], {"02.jpg": 1})

    # ------------------------------------------------------------ 3. closed but not delivered
    def test_03_finalized_without_read_json_is_delivered(self):
        d = self.batch("REC")
        run = self.begin()["runId"]
        self.intake("start", "--run", run, "--batch", "B-REC")
        self.read_vg(run, "B-REC", "01.jpg")
        self.nonsetting(run, "B-REC", "02.jpg")
        self.v2("finalize", d / "read.v2.json", "--by", "test")
        self.intake("end", "--run", run)  # stopped after finalize, before the export
        self.assertFalse((d / "read.json").exists())
        r = self.begin()
        self.assertEqual([b["state"] for b in r["pending"]], ["RECOVER_DELIVERY"])
        self.assertEqual(self.intake("start", "--run", r["runId"], "--batch", "B-REC")["action"], "deliver")
        res = self.intake("finish", "--run", r["runId"], "--batch", "B-REC")
        self.assertEqual(res["deliveryStatus"], "LOCAL_WRITTEN")
        self.assertTrue((d / "read.json").exists())
        self.intake("end", "--run", r["runId"])
        self.assertEqual(self.states()["B-REC"]["state"], "DELIVERED")

    # ------------------------------------------------------------ 4. operator still taking photos
    def test_04_operator_batch_waits_for_shift_end(self):
        self.batch("OP", folder="2026-12-14 Day OP", job={"source": "operator"})
        at = lambda h, m=0: {"SOC_INTAKE_NOW": dt.datetime(2026, 12, 14, h, m).isoformat()}
        # the photos are "older" than every NOW used below
        for p in (self.root / "Photos" / "999" / PRESS / "2026-12-14 Day OP").iterdir():
            os.utime(p, (dt.datetime(2026, 12, 14, 9).timestamp(),) * 2)
        st = lambda env: {b["batchId"]: b for b in self.intake("scan", "--json", env=env)["batches"]}["B-OP"]["state"]
        self.assertEqual(st(at(14)), "WAITING_FOR_UPLOAD")
        self.assertEqual(st(at(15, 10)), "WAITING_FOR_UPLOAD")   # shift over, grace not yet
        self.assertEqual(st(at(15, 31)), "NEW")
        jp = self.root / "Photos" / "999" / PRESS / "2026-12-14 Day OP" / "job.json"
        j = J(jp)
        j["captureComplete"] = True
        jp.write_text(json.dumps(j), encoding="utf-8")
        os.utime(jp, (dt.datetime(2026, 12, 14, 9).timestamp(),) * 2)
        self.assertEqual(st(at(14)), "NEW")
        # an SOC-page batch still uploading
        d = self.batch("UP", photos=3)
        (d / "03.jpg").unlink()
        self.assertEqual(self.states()["B-UP"]["state"], "WAITING_FOR_UPLOAD")
        self.assertEqual(self.states()["B-UP"]["reason"], "2 of 3 photos uploaded")
        recent = {"SOC_INTAKE_NOW": dt.datetime.now().replace(microsecond=0).isoformat()}
        d2 = self.batch("FRESH")
        self.assertEqual({b["batchId"]: b for b in self.intake("scan", "--json", env=recent)["batches"]}["B-FRESH"]["state"], "WAITING_FOR_UPLOAD")

    # ------------------------------------------------------------ 5. new photos after delivery
    def test_05_new_photo_after_delivery(self):
        d = self.full_delivery("NP")
        before = (d / "read.json").read_bytes()
        self.photo(d / "03.jpg", 77)
        j = J(d / "job.json")
        j["photos"] = 3
        (d / "job.json").write_text(json.dumps(j), encoding="utf-8")
        self.assertEqual(self.states()["B-NP"]["state"], "NEW_PHOTOS")
        r = self.begin()
        s = self.intake("start", "--run", r["runId"], "--batch", "B-NP")
        self.assertEqual([x["photo"] for x in s["todo"]], ["03.jpg"])   # only the new photo
        self.assertTrue((d / "read.v2.rev1.json").exists())
        self.nonsetting(r["runId"], "B-NP", "03.jpg")
        res = self.intake("finish", "--run", r["runId"], "--batch", "B-NP", code=2)
        self.assertIn("read.json already exists", " ".join(res["blockers"]))
        self.assertEqual((d / "read.json").read_bytes(), before)       # never replaced
        self.intake("end", "--run", r["runId"])
        self.assertEqual(self.states()["B-NP"]["state"], "NEEDS_REVIEW")

    # ------------------------------------------------------------ 6. one box, two values
    def test_06_conflict_is_never_decided_by_order(self):
        for name, order in (("C1", ("5", "9")), ("C2", ("9", "5"))):
            d = self.batch(name)
            rp = d / "read.v2.json"
            self.v2("new", d)
            for ph, val in zip(("01.jpg", "02.jpg"), order if name == "C1" else order[::-1]):
                self.v2("page", rp, ph, "MOLD_EJECTOR")
            self.v2("add", rp, "01.jpg", f"B1.MOLD.COUNT={order[0]}")
            self.v2("add", rp, "02.jpg", f"B1.MOLD.COUNT={order[1]}")
            v = self.v2("validate", rp)
            self.assertIn("CONFLICT", v.stdout)
            self.assertIn("1 conflicts", v.stdout)
            self.assertEqual(self.v2("export-v1", rp, "--out", d / "x.json", code=1).returncode, 1)
            self.assertFalse((d / "x.json").exists())
            self.v2("finalize", rp)
            res = self.intake("deliver", "--batch", f"B-{name}", code=2)
            self.assertTrue(any(b.startswith("conflict B1.MOLD.COUNT") for b in res["blockers"]), res)
            self.assertFalse((d / "read.json").exists())
            r = J(rp)
            self.assertEqual(sorted(o["value"] for o in r["observations"]), ["5", "9"])   # both kept
        # a person resolves it: the chosen value goes out, both candidates stay on record
        rp = self.root / "Photos" / "999" / PRESS / "2026-12-14 C1 Tester" / "read.v2.json"
        self.v2("revise", rp, "--reason", "conflict reviewed")
        self.v2("resolve", rp, "B1.MOLD.COUNT", "--value", "9", "--by", "test", "--reason", "02.jpg is the later screen")
        self.v2("export-v1", rp, "--out", rp.with_name("review.json"))
        v1 = J(rp.with_name("review.json"))
        ms = v1["record"]["machine_specific"]
        self.assertEqual([v for k, v in ms.items() if k.endswith("@B1.MOLD.COUNT")], [["9"]])
        self.assertEqual(sorted(c["value"] for c in v1["record"]["conflicts"][0]["candidates"]), ["5", "9"])

    def test_06b_same_value_on_two_photos_keeps_both_sources(self):
        d = self.batch("SAME")
        rp = d / "read.v2.json"
        self.v2("new", d)
        for ph in ("01.jpg", "02.jpg"):
            self.v2("page", rp, ph, "MOLD_EJECTOR")
        self.v2("add", rp, "01.jpg", "B1.MOLD.COUNT=5")
        self.v2("add", rp, "02.jpg", "B1.MOLD.COUNT=5.0")
        self.v2("export-v1", rp, "--out", d / "x.json")
        v1 = J(d / "x.json")
        k = next(k for k in v1["record"]["machine_specific"] if k.endswith("@B1.MOLD.COUNT"))
        self.assertEqual(v1["record"]["sources"][k], ["01.jpg", "02.jpg"])
        self.assertEqual(len(J(rp)["observations"]), 2)

    # ------------------------------------------------------------ 7. same number, other unit
    def test_07_same_number_different_unit_is_a_conflict(self):
        d = self.batch("UNIT")
        rp = d / "read.v2.json"
        self.v2("new", d)
        for ph in ("01.jpg", "02.jpg"):
            self.v2("page", rp, ph, VG)
        self.v2("add", rp, "01.jpg", f"{A}=60.0")
        self.v2("add", rp, "02.jpg", f"{A}=60.0", "--unit", "ms")
        self.assertIn("CONFLICT", self.v2("validate", rp).stdout)
        self.assertEqual(self.v2("export-v1", rp, "--out", d / "x.json", code=1).returncode, 1)

    # ------------------------------------------------------------ 8. page without calibration
    def test_08_uncalibrated_page_is_a_candidate(self):
        d = self.batch("UNCAL")
        run = self.begin()["runId"]
        self.intake("start", "--run", run, "--batch", "B-UNCAL")
        for ph in ("01.jpg", "02.jpg"):
            self.intake("checkpoint", "--run", run, "--batch", "B-UNCAL", "--photo", ph, "--event", "start")
            self.intake("v2", "--run", run, "--batch", "B-UNCAL", "page", ph, "CORE")
            self.intake("v2", "--run", run, "--batch", "B-UNCAL", "align", ph, "--corners", CORNERS)
            self.intake("v2", "--run", run, "--batch", "B-UNCAL", "add", ph, "B1.CORE.1_IN_DELAY=.20")
            self.intake("v2", "--run", run, "--batch", "B-UNCAL", "skip", ph, "--rest", "--reason", "empty on screen")
            self.intake("checkpoint", "--run", run, "--batch", "B-UNCAL", "--photo", ph, "--event", "done")
        self.assertEqual(J(d / "read.v2.json")["observations"][0]["location"], "uncalibrated")
        res = self.intake("finish", "--run", run, "--batch", "B-UNCAL", code=2)
        self.assertTrue(any("uncalibrated" in b for b in res["blockers"]), res)
        self.assertFalse((d / "read.json").exists())
        self.intake("end", "--run", run)
        self.assertEqual(self.states()["B-UNCAL"]["state"], "NEEDS_REVIEW")

    # ------------------------------------------------------------ 9. photos, no readings
    def test_09_two_photos_zero_readings_is_refused(self):
        d = self.batch("ZERO")
        rp = d / "read.v2.json"
        self.v2("new", d)
        v = self.v2("validate", rp, code=1)
        self.assertIn("2 of 2 photos not classified", v.stdout)
        self.v2("finalize", rp, code=1)
        self.v2("export-v1", rp, "--out", d / "x.json", code=1)
        self.assertFalse((d / "x.json").exists())
        self.v2("nosettings", rp, code=1)                      # nothing confirmed as non-setting
        self.v2("page", rp, "01.jpg", VG)
        self.v2("nonsetting", rp, "02.jpg", "--reason", "defect")
        self.v2("nosettings", rp, code=1)                      # a machine page is never 'no settings'
        # an older reading without photoFiles: 2 photos, none placed
        old = {"schemaVersion": 2, "machineId": PRESS, "templateVersion": "v1", "batchId": "OLD", "photos": 2, "pages": [], "observations": [], "unknownPages": []}
        (d / "old.json").write_text(json.dumps(old), encoding="utf-8")
        self.assertIn("2 photos, only 0 classified", self.v2("validate", d / "old.json", code=1).stdout)

    # ------------------------------------------------------------ 10. OneDrive placeholder
    def test_10_onedrive_photo_not_downloaded(self):
        self.batch("OD")
        os.environ.update({k: v for k, v in self.env.items() if k.startswith("SOC_")})
        try:
            import soc_v2
            import soc_intake
            importlib.reload(soc_v2)
            importlib.reload(soc_intake)
            soc_intake.online_only = lambda p: p.name == "02.jpg"
            soc_intake.hydrate = lambda p, seconds: False
            buf = io.StringIO()
            with redirect_stdout(buf):
                soc_intake.main(["acquire-lock"])
            run = json.loads(buf.getvalue().splitlines()[-1])["runId"]
            buf = io.StringIO()
            with redirect_stdout(buf):
                soc_intake.main(["start", "--run", run, "--batch", "B-OD"])
            r = json.loads(buf.getvalue().splitlines()[-1])
            self.assertEqual(r["state"], "WAITING_FOR_UPLOAD")
            self.assertIn("OneDrive", r["reason"])
            d = self.root / "Photos" / "999" / PRESS / "2026-12-14 OD Tester"
            self.assertFalse((d / "read.v2.json").exists())
            st = soc_intake.load_state()["batches"]["999/Batt1/2026-12-14 OD Tester"]
            self.assertEqual(st.get("failures", 0), 0)       # waiting is not a failure
            with redirect_stdout(io.StringIO()):
                soc_intake.main(["release-lock", "--run", run])
        finally:
            for k in self.env:
                if k.startswith("SOC_"):
                    os.environ.pop(k, None)

    # ------------------------------------------------------------ 11. read.json already there
    def test_11_existing_read_json_is_never_replaced(self):
        d = self.batch("EXIST")
        rp = d / "read.v2.json"
        run = self.begin()["runId"]
        self.intake("start", "--run", run, "--batch", "B-EXIST")
        self.read_vg(run, "B-EXIST", "01.jpg")
        self.nonsetting(run, "B-EXIST", "02.jpg")
        self.v2("finalize", rp)
        (d / "read.json").write_text('{"reader": "v1 intake", "photos": 2}', encoding="utf-8")  # appeared meanwhile
        res = self.intake("finish", "--run", run, "--batch", "B-EXIST", code=2)
        self.assertIn("read.json already exists", " ".join(res["blockers"]))
        self.assertEqual((d / "read.json").read_text(encoding="utf-8"), '{"reader": "v1 intake", "photos": 2}')
        self.intake("end", "--run", run)
        import soc_v2
        with self.assertRaises(FileExistsError):
            soc_v2.create_new_file(d / "read.json", b"{}", tag="t")
        self.assertEqual([p.name for p in d.iterdir() if p.name.endswith(".tmp")], [])
        self.v2("export-v1", rp, "--out", d / "read.json", code=1)
        self.v2("export-v1", rp, "--out", d / "read.json", "--force", code=1)

    # ------------------------------------------------------------ 12 / 13. template and dictionary
    def _closed(self, name):
        d = self.batch(name)
        run = self.begin()["runId"]
        self.intake("start", "--run", run, "--batch", f"B-{name}")
        self.read_vg(run, f"B-{name}", "01.jpg")
        self.nonsetting(run, f"B-{name}", "02.jpg")
        self.v2("finalize", d / "read.v2.json")
        return d, run

    def test_12_template_version_changed(self):
        d, run = self._closed("TV")
        t = J(self.tpl_path)
        t["machines"][PRESS]["templateVersion"] = "v2"
        self.tpl_path.write_text(json.dumps(t), encoding="utf-8")
        res = self.intake("finish", "--run", run, "--batch", "B-TV", code=2)
        self.assertTrue(any(b.startswith("template version") for b in res["blockers"]), res)
        self.assertFalse((d / "read.json").exists())

    def test_13_dictionary_fingerprint_changed(self):
        d, run = self._closed("FP")
        t = J(self.tpl_path)
        t["fingerprint"] = "0000000000000000"
        self.tpl_path.write_text(json.dumps(t), encoding="utf-8")
        res = self.intake("finish", "--run", run, "--batch", "B-FP", code=2)
        self.assertTrue(any(b.startswith("dictionary") for b in res["blockers"]), res)
        self.assertFalse((d / "read.json").exists())

    # ------------------------------------------------------------ 14. photo replaced while reading
    def test_14_photo_changed_during_processing(self):
        d = self.batch("CHG")
        run = self.begin()["runId"]
        self.intake("start", "--run", run, "--batch", "B-CHG")
        self.read_vg(run, "B-CHG", "01.jpg")
        self.nonsetting(run, "B-CHG", "02.jpg")
        self.photo(d / "01.jpg", 55)          # same name, other content
        res = self.intake("finish", "--run", run, "--batch", "B-CHG", code=4)
        self.assertEqual(res["photos"], ["01.jpg"])
        r = J(d / "read.v2.json")
        self.assertFalse(r.get("final"))
        self.assertEqual(next(x for x in r["photoFiles"] if x["fileName"] == "01.jpg")["processingStatus"], "pending")
        self.assertEqual(r["observations"], [])
        self.assertEqual(len(r["supersededObservations"]), 2)    # kept, not lost
        self.assertFalse((d / "read.json").exists())

    # ------------------------------------------------------------ 15. one broken batch
    def test_15_broken_batch_does_not_stop_others(self):
        bad = self.batch("BAD")
        (bad / "01.jpg").write_bytes(b"not a jpeg at all")
        broken_job = self.batch("JOB")
        (broken_job / "job.json").write_text("{ not json", encoding="utf-8")
        os.utime(broken_job / "job.json", ((LATER - dt.timedelta(hours=3)).timestamp(),) * 2)
        bad_v2 = self.batch("V2")
        (bad_v2 / "read.v2.json").write_text("{", encoding="utf-8")
        self.batch("GOOD")
        r = self.begin()
        run = r["runId"]
        self.assertEqual(sorted(b["batchId"] for b in r["pending"]), ["B-BAD", "B-GOOD"])
        self.assertEqual(r["noticesTotal"], 2)  # invalid job.json, unreadable read.v2.json: reported once
        s = self.intake("start", "--run", run, "--batch", "B-BAD")
        self.assertEqual((s["action"], s["state"]), ("skip", "FAILED"))
        self.intake("start", "--run", run, "--batch", "B-GOOD")
        self.read_vg(run, "B-GOOD", "01.jpg")
        self.nonsetting(run, "B-GOOD", "02.jpg")
        self.assertTrue(self.intake("finish", "--run", run, "--batch", "B-GOOD")["delivered"])
        rep = self.intake("end", "--run", run)
        self.assertEqual([x["batchId"] for x in rep["delivered"]], ["B-GOOD"])
        self.assertEqual([x["batchId"] for x in rep["needsAttention"]], ["B-BAD"])
        # notices are not repeated on the next run; the damaged batch backs off, then goes to review
        r2 = self.begin()
        self.assertEqual(r2, {"nothing": True, "doctor": "not due"})
        for i, mins in enumerate((30, 90, 200), start=2):
            env = {"SOC_INTAKE_NOW": (LATER + dt.timedelta(minutes=mins)).isoformat()}
            r = self.intake("begin", env=env)
            if "runId" not in r:
                break
            if any(b["batchId"] == "B-BAD" for b in r["pending"]):
                self.intake("start", "--run", r["runId"], "--batch", "B-BAD", env=env)
            self.intake("end", "--run", r["runId"], env=env)
        st = {b["batchId"]: b for b in self.intake("scan", "--json", env={"SOC_INTAKE_NOW": (LATER + dt.timedelta(hours=8)).isoformat()})["batches"]}
        self.assertEqual(st["B-BAD"]["state"], "NEEDS_REVIEW")

    # ------------------------------------------------------------ guards
    def test_16_guards(self):
        self.batch("G")
        run = self.begin()["runId"]
        self.intake("start", "--run", run, "--batch", "B-G")
        p = self.intake("v2", "--run", run, "--batch", "B-G", "calib", "set", code=2)
        self.assertIn("not allowed", p.stderr)
        p = self.intake("v2", "--run", run, "--batch", "B-G", "align", "01.jpg", "--corners", CORNERS, "--size", "1200x900", code=2)
        self.assertIn("calibration by a person", p.stderr)
        self.intake("start", "--run", "R-other", "--batch", "B-G", code=3)          # not the lock owner
        # MES_READ_FORMAT must be explicit
        cfg = J(self.tmp / "config.json")
        cfg["MES_READ_FORMAT"] = None
        (self.tmp / "config.json").write_text(json.dumps(cfg), encoding="utf-8")
        self.intake("end", "--run", run)
        r = self.intake("begin", code=1)
        self.assertIn("MES_READ_FORMAT", " ".join(r["problems"]))

    # ------------------------------------------------------------ 18. reviewUnsureInMes
    def unsure_on(self):
        cfg = J(self.tmp / "config.json")
        cfg["reviewUnsureInMes"] = True
        (self.tmp / "config.json").write_text(json.dumps(cfg), encoding="utf-8")

    def test_18_unsure_goes_to_the_mes_marked(self):
        self.unsure_on()
        # conflict: delivered with no value for the box, both candidates listed, marked unsure
        d = self.batch("UC")
        rp = d / "read.v2.json"
        self.v2("new", d)
        for ph in ("01.jpg", "02.jpg"):
            self.v2("page", rp, ph, "MOLD_EJECTOR")
        self.v2("add", rp, "01.jpg", "B1.MOLD.COUNT=5")
        self.v2("add", rp, "02.jpg", "B1.MOLD.COUNT=9")
        for ph in ("01.jpg", "02.jpg"):
            self.v2("skip", rp, ph, "--rest", "--reason", "empty on screen")
            self.v2("done", rp, ph)
        self.v2("finalize", rp)
        res = self.intake("deliver", "--batch", "B-UC")
        self.assertTrue(res["delivered"], res)
        self.assertTrue(any("conflict B1.MOLD.COUNT" in x for x in res["reviewInMes"]), res)
        v1 = J(d / "read.json")
        self.assertFalse([k for k in v1["record"]["machine_specific"] if k.endswith("@B1.MOLD.COUNT")])   # never picked
        self.assertEqual(sorted(c["value"] for c in v1["record"]["conflicts"][0]["candidates"]), ["5", "9"])
        self.assertTrue(any(u["field"].endswith("@B1.MOLD.COUNT") for u in v1["record"]["uncertain"]))
        # uncalibrated page: delivered, its values marked uncertain
        d = self.batch("UU")
        run = self.begin()["runId"]
        self.intake("start", "--run", run, "--batch", "B-UU")
        for ph in ("01.jpg", "02.jpg"):
            self.intake("checkpoint", "--run", run, "--batch", "B-UU", "--photo", ph, "--event", "start")
            self.intake("v2", "--run", run, "--batch", "B-UU", "page", ph, "CORE")
            self.intake("v2", "--run", run, "--batch", "B-UU", "align", ph, "--corners", CORNERS)
            self.intake("v2", "--run", run, "--batch", "B-UU", "add", ph, "B1.CORE.1_IN_DELAY=.20")
            self.intake("v2", "--run", run, "--batch", "B-UU", "skip", ph, "--rest", "--reason", "empty on screen")
            self.intake("checkpoint", "--run", run, "--batch", "B-UU", "--photo", ph, "--event", "done")
        res = self.intake("finish", "--run", run, "--batch", "B-UU")
        self.assertTrue(res["delivered"], res)
        self.intake("end", "--run", run)
        v1 = J(d / "read.json")
        k = next(k for k in v1["record"]["machine_specific"] if k.endswith("@B1.CORE.1_IN_DELAY"))
        self.assertEqual(v1["record"]["machine_specific"][k][2], "uncertain")
        self.assertTrue(any(u["field"] == "ms:" + k for u in v1["record"]["uncertain"]))

    def test_19_unsure_switch_keeps_the_hard_blocks(self):
        self.unsure_on()
        # another template version still blocks
        d = self.batch("TV")
        run = self.begin()["runId"]
        self.intake("start", "--run", run, "--batch", "B-TV")
        self.read_vg(run, "B-TV", "01.jpg")
        self.nonsetting(run, "B-TV", "02.jpg")
        r = J(d / "read.v2.json")
        r["templateVersion"] = "old"
        (d / "read.v2.json").write_text(json.dumps(r), encoding="utf-8")
        res = self.intake("finish", "--run", run, "--batch", "B-TV", code=2)
        self.assertTrue(any("template version" in b for b in res["blockers"]), res)
        self.assertFalse((d / "read.json").exists())
        self.intake("end", "--run", run)
        # a read.json already there is never replaced
        d = self.full_delivery("TWICE")
        res = self.intake("deliver", "--batch", "B-TWICE", code=2)
        self.assertTrue(any("already exists" in b for b in res["blockers"]), res)

    def test_17_skill_frontmatter_is_valid_yaml(self):
        try:
            import yaml
        except ImportError:
            self.skipTest("PyYAML not installed")
        files = [SKILL / "SKILL.md"]
        task = Path.home() / ".claude" / "scheduled-tasks" / "soc-photo-intake" / "SKILL.md"
        if task.exists():
            files.append(task)
        for f in files:
            text = f.read_text(encoding="utf-8")
            self.assertTrue(text.startswith("---\n"), f)
            meta = yaml.safe_load(text.split("---\n")[1])
            self.assertIsInstance(meta.get("description"), str, f)
            self.assertTrue(meta.get("name"), f)


if __name__ == "__main__":
    unittest.main()
