"""预处理（开题 3.2）：读图 → 照片做透视校正 → 缩放到宽 2000 → 灰度 → 自适应二值化。

坐标约定：后面所有坐标都在「校正 + 缩放后的图」（normalized.jpg）上，核对页左边显示的就是这张。
"""
import cv2
import numpy as np
from PIL import Image, ImageOps

TARGET_WIDTH = 2000
# 透视校正：四边形至少占整张图这么多
QUAD_MIN_AREA = 0.25
# 四边形的边和水平 / 竖直方向差这么多度以内、四个角也贴着整张图的角 → 当作已经是正的，不做变换
STRAIGHT_DEG = 1.5


def load(path):
    """读图，返回 BGR 的 uint8 数组。用 PIL 读：中文路径没问题（cv2.imread 在 Windows 上读不了中文路径），
    按 EXIF 转正（手机照片常带旋转标记），透明背景（PNG 截图）垫白。"""
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im)
        if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
            im = im.convert("RGBA")
            bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
            im = Image.alpha_composite(bg, im)
        rgb = np.array(im.convert("RGB"))
    return np.ascontiguousarray(rgb[:, :, ::-1])


def _order(pts):
    """四个点排成 左上、右上、右下、左下"""
    pts = pts.reshape(4, 2).astype(np.float32)
    s = pts.sum(axis=1)
    d = np.diff(pts, axis=1).ravel()
    return np.float32([pts[np.argmin(s)], pts[np.argmin(d)], pts[np.argmax(s)], pts[np.argmax(d)]])


def _edge_angles(q):
    """四条边相对水平 / 竖直方向的偏角（度）"""
    out = []
    for i in range(4):
        (x1, y1), (x2, y2) = q[i], q[(i + 1) % 4]
        a = abs(np.degrees(np.arctan2(y2 - y1, x2 - x1))) % 90
        out.append(min(a, 90 - a))
    return out


def find_quad(img):
    """找图里最大的四边形（纸张或表格外框）。找不到返回 None。"""
    h, w = img.shape[:2]
    k = 1000.0 / max(h, w)
    small = cv2.resize(img, (int(w * k), int(h * k)), interpolation=cv2.INTER_AREA) if k < 1 else img.copy()
    k = min(k, 1.0)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    gray = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(gray, 40, 120)
    edges = cv2.dilate(edges, np.ones((3, 3), np.uint8), iterations=2)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    area_img = small.shape[0] * small.shape[1]
    best = None
    for c in sorted(contours, key=cv2.contourArea, reverse=True)[:8]:
        peri = cv2.arcLength(c, True)
        approx = cv2.approxPolyDP(c, 0.02 * peri, True)
        if len(approx) != 4 or not cv2.isContourConvex(approx):
            continue
        if cv2.contourArea(approx) < QUAD_MIN_AREA * area_img:
            continue
        best = approx
        break
    if best is None:
        return None
    return _order(best) / k


def warp(img, quad):
    tl, tr, br, bl = quad
    wid = int(max(np.linalg.norm(tr - tl), np.linalg.norm(br - bl)))
    hei = int(max(np.linalg.norm(bl - tl), np.linalg.norm(br - tr)))
    dst = np.float32([[0, 0], [wid - 1, 0], [wid - 1, hei - 1], [0, hei - 1]])
    M = cv2.getPerspectiveTransform(quad.astype(np.float32), dst)
    return cv2.warpPerspective(img, M, (wid, hei), flags=cv2.INTER_CUBIC, borderValue=(255, 255, 255))


def correct(img, mode="auto"):
    """透视校正。返回 (图, photo, warped, 警告列表)。
    auto：找到不正的大四边形才变换；photo：找到四边形就变换；screenshot：不做。"""
    warnings = []
    if mode == "screenshot":
        return img, False, False, warnings
    h, w = img.shape[:2]
    quad = find_quad(img)
    if quad is None:
        if mode == "photo":
            warnings.append("照片里没找到表格的外框，没做透视校正")
        return img, mode == "photo", False, warnings
    if mode == "auto":
        angles = _edge_angles(quad)
        if max(angles) <= STRAIGHT_DEG:
            # 已经是正的：截图，或者拍得很正的照片。不变换（表格外的标题、备注留着也没关系）
            return img, False, False, warnings
    return warp(img, quad), True, True, warnings


def resize(img, width=TARGET_WIDTH):
    h, w = img.shape[:2]
    if w == width:
        return img
    k = width / float(w)
    interp = cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC
    return cv2.resize(img, (width, max(1, int(round(h * k)))), interpolation=interp)


def binarize(gray):
    """自适应阈值，反色（线和字是 255）。块 31（2000 宽的图上），常数 4：照片里光照不均、线很淡也留得住；
    多出来的噪点不要紧，后面只有够长的横竖线才会留下。"""
    return cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 31, 4)


def run(path, mode="auto"):
    """读图并预处理。返回 dict：color（缩放后彩图）、gray、binary、photo、warped、warnings、src_size"""
    img = load(path)
    src_size = [int(img.shape[1]), int(img.shape[0])]
    img, photo, warped, warnings = correct(img, mode)
    img = resize(img)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    return {
        "color": img,
        "gray": gray,
        "binary": binarize(gray),
        "photo": photo,
        "warped": warped,
        "warnings": warnings,
        "src_size": src_size,
    }
