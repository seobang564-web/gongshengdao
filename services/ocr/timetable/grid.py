"""切单元格（开题 3.2）：形态学提横竖线 → 网格 → 封闭区域就是单元格 → 行列跨度。

做法
    1. 二值图（线和字是白的）上，用宽 = 图宽 / 30 的水平长条做开运算，只剩横线；高 = 图高 / 30 的竖直长条留竖线。
       字的笔画比这短，开运算后就没了。
    2. 横线 | 竖线 = 网格。网格以外（线围起来的空白）按 4 连通分块，每块就是一个单元格；碰到图边的块是表格外面，丢掉。
    3. 所有单元格的上下边聚成「行线」、左右边聚成「列线」。合并单元格（连堂课）的上边落在第 i 条行线、
       下边落在第 j 条，它就占第 i … j−1 行——节次范围就是这么来的。

输出的行、列下标都是闭区间 [起, 止]；第 r 行在 rowLines[r] 和 rowLines[r+1] 之间。
"""
import cv2
import numpy as np

# 网格检测失败的界线：单元格少于这么多就走坐标聚类（开题 3.2、SPEC-TT-4）
MIN_CELLS = 20
# 行线 / 列线聚类的容差（像素，2000 宽的图上）
LINE_TOL = 10
MIN_CELL_W = 18
MIN_CELL_H = 14


def line_masks(binary):
    h, w = binary.shape
    hk = max(20, w // 30)
    vk = max(20, h // 30)
    horiz = cv2.morphologyEx(binary, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (hk, 1)))
    vert = cv2.morphologyEx(binary, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, vk)))
    # 线断开一两个像素（拍照、压缩）时接上；横线往两头多伸一点，和竖线接牢
    horiz = cv2.dilate(horiz, cv2.getStructuringElement(cv2.MORPH_RECT, (9, 3)))
    vert = cv2.dilate(vert, cv2.getStructuringElement(cv2.MORPH_RECT, (3, 9)))
    return horiz, vert


def _cluster(values, tol=LINE_TOL):
    """一串坐标聚成几条线，返回每簇的中位数（从小到大）"""
    vals = sorted(values)
    groups = []
    for v in vals:
        if groups and v - groups[-1][-1] <= tol:
            groups[-1].append(v)
        else:
            groups.append([v])
    return [int(round(float(np.median(g)))) for g in groups]


def _nearest(lines, v):
    return int(np.argmin([abs(l - v) for l in lines]))


def detect(binary):
    """返回 dict：mask（网格掩码，擦线用）、rowLines、colLines、cells（每格 box / row / col）"""
    h, w = binary.shape
    horiz, vert = line_masks(binary)
    mask = cv2.bitwise_or(horiz, vert)
    close_frame(mask, horiz, vert)
    free = cv2.bitwise_not(mask)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(free, connectivity=4)
    raw = []
    for i in range(1, n):
        x, y, cw, ch, area = (int(v) for v in stats[i])
        if x <= 0 or y <= 0 or x + cw >= w or y + ch >= h:
            continue  # 碰到图边：表格外面
        if cw < MIN_CELL_W or ch < MIN_CELL_H:
            continue  # 线交叉处的小碎块
        if cw * ch > 0.4 * w * h:
            continue
        if area < 0.6 * cw * ch:
            continue  # 不是方的（线没接上，漏成奇形怪状的一大块）
        raw.append((x, y, cw, ch))
    if not raw:
        return {"mask": mask, "rowLines": [], "colLines": [], "cells": []}

    # 单元格的边：块的边界往外扩到线的中间（线有几个像素粗，块的边和真正的线差半个线宽）
    ys = [y for (_, y, _, _) in raw] + [y + ch for (_, y, _, ch) in raw]
    xs = [x for (x, _, _, _) in raw] + [x + cw for (x, _, cw, _) in raw]
    # 一条线两边的块，边相差一个线宽，所以容差要比线宽大
    row_lines = _merge_edges(ys)
    col_lines = _merge_edges(xs)
    cells = []
    for (x, y, cw, ch) in sorted(raw, key=lambda b: (b[1], b[0])):
        r0, r1 = _nearest(row_lines, y), _nearest(row_lines, y + ch)
        c0, c1 = _nearest(col_lines, x), _nearest(col_lines, x + cw)
        if r1 <= r0 or c1 <= c0:
            continue
        cells.append({"box": [x, y, cw, ch], "row": [r0, r1 - 1], "col": [c0, c1 - 1]})
    # 同一个格子位置只留一个（理论上不会重）
    seen, uniq = set(), []
    for c in cells:
        key = (tuple(c["row"]), tuple(c["col"]))
        if key not in seen:
            seen.add(key)
            uniq.append(c)
    for c in uniq:
        c["id"] = "r%dc%d" % (c["row"][0], c["col"][0])
    uniq.sort(key=lambda c: (c["row"][0], c["col"][0]))
    return {"mask": mask, "rowLines": row_lines, "colLines": col_lines, "cells": uniq}


def close_frame(mask, horiz, vert, margin=12):
    """补外框：有的课表没画最外面一圈线，照片的外框线又常常淡、断，最外一行 / 一列的格子就会「漏」到表格外面
    被丢掉。按表格里横线、竖线的范围画一个矩形把表格围起来（原地改 mask）。
    贴着图边的「线」不算（照片校正后图边常有一条桌面的颜色，会被当成线）。"""
    h, w = mask.shape
    hz = horiz.copy()
    vt = vert.copy()
    for m in (hz, vt):
        m[:margin, :] = 0
        m[h - margin:, :] = 0
        m[:, :margin] = 0
        m[:, w - margin:] = 0
    # 只认表格的线：和至少两条另一方向的线相交。标题、表外的字里够长的一笔不算
    # （15 号 Windows 复测：微软雅黑的标题有一笔横画 83 px，外框被扩到标题上，多切出一行）
    hz, vt = _crossing(hz, vt), _crossing(vt, hz)
    ys = np.where(hz.any(axis=1))[0]
    xs = np.where(vt.any(axis=0))[0]
    if len(ys) < 2 or len(xs) < 2:
        return
    hx = np.where(hz.any(axis=0))[0]
    vy = np.where(vt.any(axis=1))[0]
    x0, x1 = int(min(xs[0], hx[0])), int(max(xs[-1], hx[-1]))
    y0, y1 = int(min(ys[0], vy[0])), int(max(ys[-1], vy[-1]))
    cv2.rectangle(mask, (x0, y0), (x1, y1), 255, 3)


def _crossing(lines, other, need=2):
    """lines 里和 other 的至少 need 段线相交（差 4 像素以内也算）的那些连通块"""
    n, labels, _, _ = cv2.connectedComponentsWithStats(lines, connectivity=8)
    if n <= 1:
        return lines
    m, olab = cv2.connectedComponents(cv2.dilate(other, np.ones((9, 9), np.uint8)), connectivity=8)
    keep = np.zeros(n, bool)
    hit = (labels > 0) & (olab > 0)
    pairs = np.unique(np.stack([labels[hit], olab[hit]], axis=1), axis=0) if hit.any() else np.zeros((0, 2), int)
    if len(pairs):
        ids, counts = np.unique(pairs[:, 0], return_counts=True)
        keep[ids[counts >= need]] = True
    keep[0] = False
    return np.where(keep[labels], lines, 0).astype(lines.dtype)


def _merge_edges(vals):
    """块的上边和它上面那块的下边隔着一条线（几个像素），聚成一条线"""
    return _cluster(vals, tol=LINE_TOL)


def erase_lines(color, mask):
    """把表格线涂白，免得 OCR 把竖线认成「1」「l」「|」"""
    m = cv2.dilate(mask, np.ones((3, 3), np.uint8))
    out = color.copy()
    out[m > 0] = (255, 255, 255)
    return out
