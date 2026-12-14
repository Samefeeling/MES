"""End-to-end test of the v2 reader steps on a synthetic HMI photo.

A Batt1 VALVE GATE 1 screen is drawn from the template with a known value in
every box, then photographed in software (perspective, tilt, keystone, JPEG)
into a batch folder with job.json. The test runs the helper the way the skill
does (new → page → align → calib → overlay → cells → add → validate →
finalize → revise) and checks that every box is cut from the right place of
the straightened screen and that its region maps back onto the photo.

No production photo or value is used. Run:  python -m unittest discover -s tests
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SKILL = HERE.parent
TOOL = SKILL / "scripts" / "soc_v2.py"
sys.path.insert(0, str(SKILL / "scripts"))

try:
    from PIL import Image, ImageDraw, ImageFilter, ImageStat
except ImportError:  # pragma: no cover
    Image = None

import soc_v2_image as img  # noqa: E402

SCREEN = (1200, 900)
PRESS, PAGE = "Batt1", "VALVE_GATE_1"
BLOCK_RECT = [80, 120, 1040, 700]            # where the grid sits on the screen
PHOTO_SIZE = (2200, 1650)
CORNERS = [(310, 260), (1890, 170), (1960, 1420), (250, 1510)]  # TL TR BR BL on the photo


def run(*args, ok=True, env=None):
    p = subprocess.run([sys.executable, "-I", str(TOOL), *map(str, args)], capture_output=True, text=True, env=env)
    if ok and p.returncode != 0:
        raise AssertionError(f"{args}: exit {p.returncode}\n{p.stdout}\n{p.stderr}")
    return p


@unittest.skipIf(Image is None, "Pillow not installed")
class SyntheticPhoto(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix="soc-v2-test-"))
        cls.env = {**os.environ, "SOC_V2_WORK": str(cls.tmp / "work"), "SOC_PMDSOC_ROOT": str(cls.tmp / "PMDSOC")}
        cls.cal_dir = SKILL / "assets" / "calibration" / PRESS
        cls.cal_file = cls.cal_dir / f"{PAGE}.json"
        cls.cal_backup = cls.cal_file.read_bytes() if cls.cal_file.exists() else None
        if cls.cal_file.exists():
            cls.cal_file.unlink()
        cls.others = [f for f in cls.cal_dir.glob("*.json")] if cls.cal_dir.exists() else []
        cls.batch = cls.tmp / "PMDSOC" / "Photos" / "999" / PRESS / "2026-12-14 TEST"
        cls.batch.mkdir(parents=True)
        t = json.loads((SKILL / "assets" / "hmi_templates.json").read_text(encoding="utf-8"))
        cls.page = next(p for p in t["machines"][PRESS]["pages"] if p["pageId"] == PAGE)
        cls.truth_rects = img.box_rects(cls.page, {"blocks": [{"block": 0, "rect": BLOCK_RECT}]})
        cls.values = {k: f"{i * 1.1:.2f}" for i, k in enumerate(sorted(cls.truth_rects), 1)}
        screen = Image.new("RGB", SCREEN, (198, 208, 225))
        d = ImageDraw.Draw(screen)
        f = img._font(26)
        for k, (x, y, w, h) in cls.truth_rects.items():
            d.rectangle([x + 4, y + 4, x + w - 4, y + h - 4], fill=(246, 248, 252), outline=(23, 36, 106), width=2)
            d.text((x + 12, y + h / 2 - 14), cls.values[k], fill=(23, 36, 106), font=f)
        d.text((20, 30), "VALVE GATE1", fill=(0, 0, 0), font=img._font(40))
        cls.screen = screen
        # "photograph" it: photo pixel -> screen pixel
        h = img.homography(CORNERS, [(0, 0), (SCREEN[0], 0), SCREEN, (0, SCREEN[1])])
        photo = screen.transform(PHOTO_SIZE, Image.PERSPECTIVE, h, Image.BICUBIC, fillcolor=(60, 60, 60))
        photo = photo.filter(ImageFilter.GaussianBlur(0.6))
        photo.save(cls.batch / "01.jpg", quality=85)
        (cls.batch / "job.json").write_text(json.dumps({"schema": 1, "batchId": "TEST-V2", "die": "999", "press": PRESS, "takenAt": "2026-12-14T08:00:00", "photos": 1}), encoding="utf-8")
        cls.read = cls.batch / "read.v2.json"

    @classmethod
    def tearDownClass(cls):
        if cls.cal_file.exists():
            cls.cal_file.unlink()
        if cls.cal_backup is not None:
            cls.cal_file.write_bytes(cls.cal_backup)
        if cls.cal_dir.exists() and not any(cls.cal_dir.iterdir()):
            cls.cal_dir.rmdir()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def test_pipeline(self):
        e = self.env
        # PMDSOC access
        doc = run("doctor", env=e, ok=False)
        self.assertIn("OK    PMDSOC folder", doc.stdout)
        self.assertIn("OK    write in a batch folder", doc.stdout)
        self.assertNotIn("soc-v2-write-test", " ".join(os.listdir(self.batch)))
        plan = run("plan", "--press", PRESS, env=e)
        self.assertIn("TEST-V2", plan.stdout)
        # 1-2 machine and page
        run("new", self.batch, env=e)
        run("page", self.read, "01.jpg", PAGE, env=e)
        # 3 straighten (no calibration yet: canvas given for the press's first page)
        run("grid", self.read, "01.jpg", env=e)
        corners = ",".join(f"{x},{y}" for x, y in CORNERS)
        run("align", self.read, "01.jpg", "--corners", corners, "--size", f"{SCREEN[0]}x{SCREEN[1]}", env=e)
        wd = Path(e["SOC_V2_WORK"]) / "TEST-V2"
        self.assertTrue((wd / "01.screen.png").exists())
        self.assertFalse(any(p.suffix == ".png" for p in self.batch.iterdir()), "work images must not go next to the photos")
        # 4 calibration from the straightened screen, overlay, check
        run("calib", "set", PRESS, PAGE, "--screen", f"{SCREEN[0]}x{SCREEN[1]}", "--block", "0", "--rect", ",".join(map(str, BLOCK_RECT)), env=e)
        run("overlay", self.read, "01.jpg", env=e)
        self.assertEqual(run("finalize", self.read, env=e).returncode, 0)  # empty reading is valid …
        run("revise", self.read, "--reason", "test: reopen", env=e)  # … and reopens with a revision kept
        self.assertTrue((self.batch / "read.v2.rev1.json").exists())
        run("calib", "check", PRESS, PAGE, "--by", "test", env=e)
        # straightening error: every box cut from the straightened photo looks like the drawn box
        scr = Image.open(wd / "01.screen.png").convert("RGB")
        worst = 0.0
        for k, (x, y, w, h) in self.truth_rects.items():
            a = scr.crop((x, y, x + w, y + h)).convert("L")
            b = self.screen.crop((x, y, x + w, y + h)).convert("L")
            diff = ImageStat.Stat(Image.eval(Image.merge("L", [a]), lambda v: v)).mean[0] - ImageStat.Stat(b).mean[0]
            worst = max(worst, abs(diff))
            from PIL import ImageChops
            md = ImageStat.Stat(ImageChops.difference(a, b)).mean[0]
            self.assertLess(md, 18, f"{k}: straightened box differs from the drawn box (mean diff {md:.1f})")
        # 5 cells: one labelled tile per box
        out = run("cells", self.read, "01.jpg", env=e).stdout
        idx = json.loads((wd / "01.cells.json").read_text(encoding="utf-8"))
        ids = [i for s in idx["sheets"] for i in s["ids"]]
        self.assertEqual(sorted(ids), sorted(self.truth_rects))
        self.assertIn("cells-1.png", out)
        # readings get the box's region on the photo
        obs = [f"{k}={v}" for k, v in sorted(self.values.items())]
        run("add", self.read, "01.jpg", *obs, env=e)
        r = json.loads(self.read.read_text(encoding="utf-8"))
        hfw = img.homography([(0, 0), (SCREEN[0], 0), SCREEN, (0, SCREEN[1])], CORNERS)
        for o in r["observations"]:
            x, y, w, h = self.truth_rects[o["cellId"]]
            cx, cy = img.apply_h(hfw, x + w / 2, y + h / 2)
            rx, ry, rw, rh = o["region"]
            self.assertTrue(rx <= cx <= rx + rw and ry <= cy <= ry + rh, f"{o['cellId']}: region {o['region']} misses the box centre {cx:.0f},{cy:.0f}")
        v = run("validate", self.read, env=e)
        self.assertIn("0 errors", v.stdout)
        self.assertNotIn("draft", v.stdout)
        # 7 snapshot: closed, edits refused, a correction keeps the closed version
        run("finalize", self.read, "--by", "test", env=e)
        self.assertEqual(run("add", self.read, "01.jpg", "B1.VG.HYD=1", "--replace", env=e, ok=False).returncode, 1)
        run("revise", self.read, "--reason", "test correction", env=e)
        self.assertTrue((self.batch / "read.v2.rev2.json").exists())
        # a second start never overwrites
        self.assertEqual(run("new", self.batch, env=e, ok=False).returncode, 1)
        run("new", self.batch, "--force", env=e)
        self.assertTrue((self.batch / "read.v2.old1.json").exists())

    def test_corner_order_checked(self):
        with self.assertRaises(SystemExit):
            img.parse_corners("0,0,100,100,100,0,0,100")  # crossed


if __name__ == "__main__":
    unittest.main()
