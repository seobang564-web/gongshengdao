"""识别服务的单元测试（8 号分支）：切格、合并单元格的行跨度、照片透视校正、格内文字合并、确定性。

怎么跑（要先装好 .venv）
    .venv/bin/python -m unittest discover -s services/ocr/tests
Vitest 的 tests/import-python.test.ts 也会调这一句（有 .venv 时）。
用 tools/make_synthetic.py 现画合成课表，不读任何外部图片。
"""
import json
import os
import random
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tools"))

import cv2  # noqa: E402
import numpy as np  # noqa: E402

import make_synthetic  # noqa: E402
from timetable import grid, preprocess, recognize  # noqa: E402


def render(seed, kind="grid"):
    r = random.Random(seed)
    img, truth, periods = make_synthetic.render_table(r, make_synthetic.find_font(), kind)
    return np.ascontiguousarray(np.array(img)[:, :, ::-1]), truth, periods


def run_grid(img):
    img = preprocess.resize(img)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    return grid.detect(preprocess.binarize(gray))


class GridTest(unittest.TestCase):
    def test_rows_and_merged_cells(self):
        for seed in ("a", "b", "c"):
            img, truth, periods = render(seed)
            g = run_grid(img)
            self.assertGreaterEqual(len(g["cells"]), grid.MIN_CELLS, seed)
            # 表头一行 + 每节一行
            self.assertEqual(len(g["rowLines"]) - 1, periods + 1, seed)
            # 每门课所在的格子：行跨度 = 节次跨度（连堂课是合并格子）
            spans = {(c["row"][0], c["row"][1], c["col"][0]) for c in g["cells"]}
            for t in truth:
                found = [s for s in spans if s[0] == t["startPeriod"] and s[1] == t["endPeriod"]]
                self.assertTrue(found, "%s 第 %d-%d 节的格子没切出来" % (seed, t["startPeriod"], t["endPeriod"]))

    def test_borderless_fails_over(self):
        img, _, _ = render("d", "borderless")
        g = run_grid(img)
        self.assertLess(len(g["cells"]), grid.MIN_CELLS)


class PhotoTest(unittest.TestCase):
    def test_perspective_corrected(self):
        r = random.Random("photo")
        img, truth, periods = make_synthetic.render_table(r, make_synthetic.find_font(), "grid", 1.4)
        photo = make_synthetic.photo_effect(r, img)
        out, is_photo, warped, warnings = preprocess.correct(photo, "auto")
        self.assertTrue(warped)
        self.assertEqual(warnings, [])
        g = run_grid(out)
        self.assertEqual(len(g["rowLines"]) - 1, periods + 1)

    def test_screenshot_untouched(self):
        img, _, _ = render("e")
        out, is_photo, warped, _ = preprocess.correct(img, "auto")
        self.assertFalse(warped)
        self.assertEqual(out.shape, img.shape)


class MergeTest(unittest.TestCase):
    def test_blocks_to_lines(self):
        lines = recognize.merge_lines([
            {"text": "张三", "conf": 0.9, "box": [150, 40, 50, 20]},
            {"text": "高等数学", "conf": 1.0, "box": [10, 10, 80, 22]},
            {"text": "1-16周", "conf": 0.8, "box": [10, 41, 60, 20]},
        ])
        self.assertEqual([l["text"] for l in lines], ["高等数学", "1-16周 张三"])


class RecognizeTest(unittest.TestCase):
    def test_deterministic_and_chinese_path(self):
        img, _, _ = render("f")
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "课表 截图.png")  # 中文路径、带空格
            ok, buf = cv2.imencode(".png", img)
            buf.tofile(path)
            a = recognize.recognize({"path": path, "workDir": os.path.join(d, "w1")})
            b = recognize.recognize({"path": path, "workDir": os.path.join(d, "w2")})
            self.assertTrue(os.path.exists(os.path.join(d, "w1", "normalized.jpg")))
        for r in (a, b):
            r.pop("timing")
        self.assertEqual(json.dumps(a, ensure_ascii=False, sort_keys=True), json.dumps(b, ensure_ascii=False, sort_keys=True))
        self.assertEqual(a["method"], "grid")
        self.assertTrue(any(c["lines"] for c in a["cells"]))

    def test_bad_input(self):
        with self.assertRaises(ValueError):
            recognize.recognize({"path": "/不存在/的图.png"})


if __name__ == "__main__":
    unittest.main()
