"""课表识别：把一张图变成「格子和文字」（8 号分支）。文字是什么意思（星期、节次、课程名、周次…）由主进程的 TS 判断。

流程
    预处理（preprocess.py）→ 切格（grid.py）→ 把表格线涂白 → 整图 OCR 一次 → 文字块按中心点落进格子
    → 一个文字块明显跨了两个格子时，把这两个格子单独裁出来各认一遍 → 每格的文字块合并成行（开题 3.8 难点一）。
    单元格 < 20（无边框、线太淡）→ method = "cluster"：不分格，返回整图文字块，另外找彩色卡片（App 截图）。

为什么整图认一次而不是逐格裁出来认：整图一次快得多（几十个格子逐个认要十几秒），线擦掉以后文字块
几乎不会跨格；跨了的那几格再逐格认，结果和逐格认一样。

返回的 JSON 见 docs/04_Harness/课表导入说明.md（也在 app/shared/timetable-import/types.ts 的 Recognition 里）。
日志只记尺寸、格数、文字块数、耗时，不记识别出来的字。
"""
import os
import time

import cv2
import numpy as np

from . import engine, grid, preprocess
from rpc import log

VERSION = 1
# 一个文字块和不是它所在的格子重叠超过自身面积的这么多 → 跨格
STRADDLE = 0.25


def _center(b):
    x, y, w, h = b
    return x + w / 2.0, y + h / 2.0


def _inside(pt, box):
    x, y, w, h = box
    return x <= pt[0] < x + w and y <= pt[1] < y + h


def _overlap(a, b):
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    w = min(ax + aw, bx + bw) - max(ax, bx)
    h = min(ay + ah, by + bh) - max(ay, by)
    return max(0, w) * max(0, h)


def merge_lines(blocks):
    """同一格里的文字块合并成行：竖直方向重叠超过矮的那个一半的算同一行，行内按 x 排，
    间隔大于 0.8 个字高就加一个空格。行的置信度 = 按字数加权平均。"""
    rows = []
    for b in sorted(blocks, key=lambda b: (b["box"][1] + b["box"][3] / 2.0, b["box"][0])):
        x, y, w, h = b["box"]
        placed = False
        for row in rows:
            ry0, ry1 = row["y0"], row["y1"]
            ov = min(ry1, y + h) - max(ry0, y)
            if ov > 0.5 * min(h, ry1 - ry0):
                row["items"].append(b)
                row["y0"], row["y1"] = min(ry0, y), max(ry1, y + h)
                placed = True
                break
        if not placed:
            rows.append({"y0": y, "y1": y + h, "items": [b]})
    lines = []
    for row in sorted(rows, key=lambda r: r["y0"]):
        items = sorted(row["items"], key=lambda b: b["box"][0])
        text = ""
        prev = None
        for b in items:
            if prev is not None:
                gap = b["box"][0] - (prev["box"][0] + prev["box"][2])
                if gap > 0.8 * max(b["box"][3], prev["box"][3]):
                    text += " "
            text += b["text"]
            prev = b
        n = sum(len(b["text"]) for b in items) or 1
        conf = sum(b["conf"] * len(b["text"]) for b in items) / n
        x0 = min(b["box"][0] for b in items)
        y0 = min(b["box"][1] for b in items)
        x1 = max(b["box"][0] + b["box"][2] for b in items)
        y1 = max(b["box"][1] + b["box"][3] for b in items)
        lines.append({"text": text, "conf": round(conf, 4), "box": [x0, y0, x1 - x0, y1 - y0]})
    return lines


def _ocr_cell(clean, box, pad=8):
    """把一个格子裁出来单独认（四周垫白边，贴边的字也能检出来；矮的格子放大两倍，小字更好认）"""
    x, y, w, h = box
    crop = clean[y:y + h, x:x + w]
    crop = cv2.copyMakeBorder(crop, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=(255, 255, 255))
    k = 2 if h < 120 else 1
    if k > 1:
        crop = cv2.resize(crop, None, fx=k, fy=k, interpolation=cv2.INTER_CUBIC)
    out = engine.ocr(crop)
    for b in out:
        bx, by, bw, bh = b["box"]
        b["box"] = [int(bx / k) + x - pad, int(by / k) + y - pad, max(1, int(bw / k)), max(1, int(bh / k))]
    return out


def assign(cells, blocks, clean, binary=None):
    """文字块落进格子；跨格的格子单独重认。返回 (每格的文字块 dict, 没落进任何格子的块)"""
    owner = []
    redo = set()
    for b in blocks:
        c = _center(b["box"])
        idx = next((i for i, cell in enumerate(cells) if _inside(c, cell["box"])), None)
        owner.append(idx)
        if idx is None:
            continue
        area = max(1, b["box"][2] * b["box"][3])
        for j, cell in enumerate(cells):
            if j != idx and _overlap(b["box"], cell["box"]) > STRADDLE * area:
                redo.update((idx, j))
    per = {i: [] for i in range(len(cells))}
    loose = []
    for b, idx in zip(blocks, owner):
        if idx is None:
            loose.append(b)
        elif idx not in redo:
            per[idx].append(b)
    # 有墨迹却没认出字的格子（单独一个「一」「二」这种扁字，整图检测容易漏）：裁出来放大再认一遍
    for i, cell in enumerate(cells):
        if i in redo or per[i] or binary is None:
            continue
        x, y, w, h = cell["box"]
        ink = binary[y + 3:y + h - 3, x + 3:x + w - 3]
        if ink.size and float((ink > 0).mean()) > 0.004:
            redo.add(i)
    for i in sorted(redo):
        per[i] = _ocr_cell(clean, cells[i]["box"])
    return per, loose, len(redo)


def find_cards(color):
    """彩色卡片（无边框的 App 课表）：饱和度高的大块、近似矩形。返回 [[x,y,w,h]]，按 (y, x) 排"""
    hsv = cv2.cvtColor(color, cv2.COLOR_BGR2HSV)
    mask = ((hsv[:, :, 1] > 50) & (hsv[:, :, 2] > 60)).astype(np.uint8) * 255
    # 卡片之间只隔几个像素，不能做大的闭运算（会粘成一片）；卡片里的白字是内部的洞，只取外轮廓就不受影响
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5)))
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    h, w = mask.shape
    out = []
    for c in contours:
        x, y, cw, ch = cv2.boundingRect(c)
        if cw < 40 or ch < 30 or cw * ch > 0.3 * w * h:
            continue
        if cv2.contourArea(c) < 0.8 * cw * ch:
            continue
        out.append([int(x), int(y), int(cw), int(ch)])
    out.sort(key=lambda b: (b[1], b[0]))
    return out


def _cards_layout(cells, cards):
    """彩色卡片课表：卡片的边缘也会被当成「线」切出格子，但这些格子几乎都在卡片里面，
    表头、节次、空格子都不是格子——这种情况按卡片走聚类。有表格线的课表即使课程格涂了底色，
    表头、节次列、空格子也都是格子，落在卡片里的比例远低于 70%。"""
    if len(cards) < 4:
        return False
    if not cells:
        return True
    inside = sum(1 for c in cells if any(_inside(_center(c["box"]), k) for k in cards))
    return inside >= 0.7 * len(cells)


def _write_jpg(path, img):
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 88])
    if not ok:
        raise RuntimeError("写 normalized.jpg 失败")
    buf.tofile(path)  # tofile 支持中文路径


def recognize(params):
    path = params.get("path")
    work_dir = params.get("workDir")
    mode = params.get("mode") or "auto"
    if not isinstance(path, str) or not os.path.isfile(path):
        raise ValueError("图片不存在")
    if mode not in ("auto", "photo", "screenshot"):
        raise ValueError("mode 只能是 auto / photo / screenshot")

    t0 = time.time()
    pre = preprocess.run(path, mode)
    t1 = time.time()
    g = grid.detect(pre["binary"])
    cards = find_cards(pre["color"])
    # 先定走哪条路：只有按表格线走时才把线涂白（彩色卡片的边也会被当成线，涂了会擦掉卡片外面的节次文字）
    method = "grid" if len(g["cells"]) >= grid.MIN_CELLS and not _cards_layout(g["cells"], cards) else "cluster"
    clean = grid.erase_lines(pre["color"], g["mask"]) if method == "grid" else pre["color"]
    t2 = time.time()
    blocks = engine.ocr(clean)
    warnings = list(pre["warnings"])

    cells_out, loose = [], []
    redo = 0
    if method == "grid":
        # 只看字的墨迹：表格线（连同边上几个像素）去掉
        text_ink = cv2.bitwise_and(pre["binary"], cv2.bitwise_not(cv2.dilate(g["mask"], np.ones((5, 5), np.uint8))))
        per, loose, redo = assign(g["cells"], blocks, clean, text_ink)
        for i, cell in enumerate(g["cells"]):
            cells_out.append({
                "id": cell["id"],
                "box": cell["box"],
                "row": cell["row"],
                "col": cell["col"],
                "lines": merge_lines(per[i]),
            })
    else:
        loose = blocks
    if method == "grid":
        cards = []
    t3 = time.time()

    h, w = pre["color"].shape[:2]
    image = {"file": None, "width": int(w), "height": int(h), "photo": pre["photo"], "warped": pre["warped"],
             "srcWidth": pre["src_size"][0], "srcHeight": pre["src_size"][1]}
    if isinstance(work_dir, str) and work_dir:
        os.makedirs(work_dir, exist_ok=True)
        _write_jpg(os.path.join(work_dir, "normalized.jpg"), pre["color"])
        image["file"] = "normalized.jpg"

    timing = {
        "preprocessMs": int((t1 - t0) * 1000),
        "gridMs": int((t2 - t1) * 1000),
        "ocrMs": int((t3 - t2) * 1000),
    }
    log("[timetable] %dx%d photo=%s warped=%s method=%s cells=%d blocks=%d redo=%d cards=%d %s" % (
        w, h, pre["photo"], pre["warped"], method, len(g["cells"]), len(blocks), redo, len(cards), timing))
    return {
        "version": VERSION,
        "image": image,
        "method": method,
        "grid": {"rowLines": g["rowLines"], "colLines": g["colLines"], "cellCount": len(g["cells"])},
        "cells": cells_out,
        "blocks": loose,
        "cards": cards,
        "warnings": warnings,
        "timing": timing,
    }
