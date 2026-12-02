"""合成课表：画一张假课表，同时写出它的真值（8 号分支开发和测试用，SPEC-TT-1/2/4 拿到真图之前先用它）。

怎么用（要先装好 .venv，见 services/ocr/requirements.txt）
    .venv/bin/python services/ocr/tools/make_synthetic.py --out <目录> [--seed 1] [--count 12]

每张图出两个文件：<名字>.png（或 .jpg）和 <名字>.json（真值，格式同核对页保存的草稿）
    {"image": "g01", "kind": "grid", "periods": 10,
     "courses": [{"name", "teacher", "weekday", "startPeriod", "endPeriod", "weeksText", "room"}]}

四种样子（--kinds 选，默认全要，轮着来）
    grid        有表格线的截图：表头写法、上午 / 下午列、合并格子（连堂课）、一格两门（单双周）、长课程名折行
    photo       同样的表格画大一点，贴到桌面背景上，透视变形 + 光照不均 + 模糊 + 噪声 + JPEG，模拟手机拍照
    borderless  没有表格线，只有文字
    cards       没有表格线、每门课一张彩色圆角卡片（WakeUp、超级课程表这类 App 的截图）

同一个 seed 出的图和真值每次都一样（只用 random.Random(seed)，不用全局随机数）。
课程名、老师、教室都是编的；图里没有任何真实信息，但生成的图也不进 Git，用的时候现生成。
"""
import argparse
import json
import math
import os
import random
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

FONT_CANDIDATES = [
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/Library/Fonts/Arial Unicode.ttf",
    "C:/Windows/Fonts/msyh.ttc",
    "C:/Windows/Fonts/simhei.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
]

NAMES = [
    "高等数学A", "线性代数", "大学英语Ⅲ", "大学物理B", "概率论与数理统计", "数据结构", "操作系统",
    "计算机网络", "马克思主义基本原理概论", "毛泽东思想和中国特色社会主义理论体系概论", "中国近现代史纲要",
    "体育(三)", "形势与政策", "离散数学", "数字电路与逻辑设计", "软件工程导论", "大学物理实验",
    "C语言程序设计", "数据库系统原理", "电路分析基础", "思想道德与法治", "创新创业基础", "人工智能导论",
    "军事理论", "大学生心理健康教育", "工程制图", "复变函数与积分变换", "编译原理",
]
SURNAMES = list("王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘蒋蔡余杜叶程魏苏吕丁任沈")
GIVEN = list("伟芳娜敏静丽强磊军洋勇杰娟涛明超秀霞平刚桂英华建国文志红玉兰春燕梅鹏辉")
ROOM_STYLES = [
    lambda r: "教%d-%d%02d" % (r.randint(1, 6), r.randint(1, 5), r.randint(1, 30)),
    lambda r: "%s%d%02d" % (r.choice("ABCDE"), r.randint(1, 5), r.randint(1, 30)),
    lambda r: "%s-%d%02d" % (r.choice("ABCD"), r.randint(1, 5), r.randint(1, 30)),
    lambda r: "实验楼%d%02d" % (r.randint(1, 6), r.randint(1, 20)),
    lambda r: "%d-%d%02d" % (r.randint(1, 9), r.randint(1, 5), r.randint(1, 20)),
    lambda r: "第%s教学楼%d%02d" % (r.choice("一二三四"), r.randint(1, 5), r.randint(1, 20)),
    lambda r: "体育馆",
    lambda r: "图书馆%d楼报告厅" % r.randint(1, 5),
]
WEEKS_PLAIN = ["1-16周", "1-16周", "1-16周", "1-12周", "9-16周", "1-8周", "2-17周", "1-18周", "1-8,10-16周", "3-14周"]
WEEKS_PAIRS = [("1-15周(单)", "2-16周(双)"), ("1-16周(单)", "1-16周(双)"), ("1-8周", "9-16周"), ("1-7周", "9-16周")]
DAY_STYLES = [
    ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"],
    ["周一", "周二", "周三", "周四", "周五", "周六", "周日"],
    ["一", "二", "三", "四", "五", "六", "日"],
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
]
CN_NUM = "一二三四五六七八九十"
CARD_COLORS = [(126, 179, 231), (240, 151, 120), (130, 199, 160), (186, 150, 220), (245, 190, 95), (110, 196, 203), (233, 132, 166)]


def find_font():
    for f in FONT_CANDIDATES:
        if os.path.exists(f):
            return f
    raise SystemExit("找不到中文字体（试过：%s）" % ", ".join(FONT_CANDIDATES))


def teacher(r):
    n = r.choice(SURNAMES) + "".join(r.choice(GIVEN) for _ in range(r.choice([1, 2, 2])))
    return n


def cn_period(n):
    return CN_NUM[n - 1] if n <= 10 else "十" + CN_NUM[n - 11]


def plan_courses(r, days, periods):
    """排一张不冲突的课表：每天若干门，多数两节连堂；偶尔一格两门（单双周）。返回 [(weekday, start, end, [course...])]"""
    blocks = []
    starts = [1, 3, 5, 7, 9] + ([11] if periods >= 12 else [])
    for d in range(1, days + 1):
        for s in starts:
            if s > periods or r.random() < 0.42:
                continue
            length = 2 if s + 1 <= periods else 1
            if r.random() < 0.12 and s + 2 <= periods and s in (1, 5, 9):
                length = 3
            if r.random() < 0.08:
                length = 1
            e = min(periods, s + length - 1)
            if any(b[0] == d and not (e < b[1] or s > b[2]) for b in blocks):
                continue
            if r.random() < 0.12 and e > s:  # 一格两门只放在连堂的大格子里，单节格子写不下
                w1, w2 = r.choice(WEEKS_PAIRS)
                items = [make_course(r, w1), make_course(r, w2)]
            else:
                items = [make_course(r, r.choice(WEEKS_PLAIN))]
            blocks.append((d, s, e, items))
    return blocks


def make_course(r, weeks):
    return {"name": r.choice(NAMES), "teacher": teacher(r), "weeksText": weeks, "room": r.choice(ROOM_STYLES)(r)}


def wrap(draw, text, font, width):
    """按字符折行，让每行宽度不超过 width"""
    lines, cur = [], ""
    for ch in text:
        if cur and draw.textlength(cur + ch, font=font) > width:
            lines.append(cur)
            cur = ch
        else:
            cur += ch
    if cur:
        lines.append(cur)
    return lines


def cell_lines(r, c, style):
    """一门课在格子里写成几行（不同学校写法不同）"""
    if style == 0:
        return [c["name"], c["teacher"], c["weeksText"], c["room"]]
    if style == 1:
        return [c["name"], "(%s)" % c["weeksText"], "%s %s" % (c["room"], c["teacher"])]
    if style == 2:
        return [c["name"], "{第%s}" % c["weeksText"], c["teacher"], c["room"]]
    return ["%s" % c["name"], "%s %s" % (c["weeksText"], c["room"]), c["teacher"]]


def render_table(r, font_path, kind, scale=1.0):
    days = r.choice([5, 7, 7])
    periods = r.choice([10, 11, 12])
    day_style = r.choice(DAY_STYLES)
    group_col = kind != "cards" and r.random() < 0.5
    period_style = r.choice(["num", "cn", "time"])
    text_style = r.randrange(4)
    blocks = plan_courses(r, days, periods)

    s = scale
    head_h = int(70 * s)
    row_h = int(r.choice([86, 96, 108]) * s) if kind != "cards" else int(r.choice([110, 124]) * s)
    group_w = int(56 * s) if group_col else 0
    label_w = int((120 if period_style == "time" else 76) * s)
    col_w = int(r.choice([210, 230, 250]) * s) if kind != "cards" else int(150 * s)
    title_h = int(80 * s) if r.random() < 0.6 and kind != "cards" else int(20 * s)
    margin = int(24 * s)
    W = margin * 2 + group_w + label_w + col_w * days
    H = title_h + margin + head_h + row_h * periods + margin
    bg = (255, 255, 255) if kind != "cards" else (r.choice([245, 248, 250]),) * 3
    img = Image.new("RGB", (W, H), bg)
    d = ImageDraw.Draw(img)
    fsize = int(r.choice([19, 20, 22]) * s) if kind != "cards" else int(18 * s)
    font = ImageFont.truetype(font_path, fsize)
    fhead = ImageFont.truetype(font_path, int(22 * s))
    ftitle = ImageFont.truetype(font_path, int(30 * s))
    ink = (30, 30, 30)
    line_c = r.choice([(0, 0, 0), (90, 90, 90), (150, 150, 150)])
    lw = max(1, int(r.choice([1, 2, 2]) * s))

    x0 = margin + group_w + label_w
    y0 = title_h + margin + head_h
    if title_h > 30 * s:
        d.text((margin, int(20 * s)), "2026-2027学年第1学期 个人课表", font=ftitle, fill=ink)
    # 表头
    if kind == "grid":
        d.rectangle([margin, title_h + margin, W - margin, y0], fill=r.choice([(255, 255, 255), (235, 240, 248), (242, 242, 242)]))
    for i in range(days):
        t = day_style[i]
        tw = d.textlength(t, font=fhead)
        d.text((x0 + i * col_w + (col_w - tw) / 2, title_h + margin + (head_h - 26 * s) / 2), t, font=fhead, fill=ink)
    # 节次列
    for p in range(1, periods + 1):
        yy = y0 + (p - 1) * row_h
        if period_style == "num":
            labels = [str(p)]
        elif period_style == "cn":
            labels = ["第%s节" % cn_period(p)]
        else:
            labels = ["第%d节" % p, "%02d:%02d" % (8 + (p - 1) * 55 // 60, (p - 1) * 55 % 60)]
        for k, t in enumerate(labels):
            tw = d.textlength(t, font=font)
            d.text((margin + group_w + (label_w - tw) / 2, yy + row_h / 2 - fsize * len(labels) / 2 - 2 + k * (fsize + 4)), t, font=font, fill=ink)
    if group_col:
        groups = [("上午", 1, 4), ("下午", 5, 8), ("晚上", 9, periods)]
        for name, a, b in groups:
            ya, yb = y0 + (a - 1) * row_h, y0 + b * row_h
            for k, ch in enumerate(name):
                d.text((margin + (group_w - fsize) / 2, (ya + yb) / 2 - fsize + k * (fsize + 4)), ch, font=font, fill=ink)

    truth = []
    boxes = []
    for (wd, sp, ep, items) in blocks:
        bx = x0 + (wd - 1) * col_w
        by = y0 + (sp - 1) * row_h
        bw, bh = col_w, (ep - sp + 1) * row_h
        boxes.append((wd, sp, ep, bx, by, bw, bh))
        pad = int(10 * s)
        if kind == "cards":
            col = CARD_COLORS[r.randrange(len(CARD_COLORS))]
            d.rounded_rectangle([bx + 3 * s, by + 3 * s, bx + bw - 3 * s, by + bh - 3 * s], radius=int(10 * s), fill=col)
            tcol = (255, 255, 255)
        else:
            tcol = ink
        lines = []
        for c in items:
            truth.append(dict(c, weekday=wd, startPeriod=sp, endPeriod=ep))
            if kind == "cards":
                raw = [c["name"], "@" + c["room"], c["weeksText"], c["teacher"]]
            elif len(items) > 1:
                raw = cell_lines(r, c, 3)  # 两门挤一格时学校一般用紧凑的三行写法
            else:
                raw = cell_lines(r, c, text_style)
            for t in raw:
                lines.extend(wrap(d, t, font, bw - 2 * pad))
            if len(items) > 1 and c is items[0]:
                lines.append("")
        lh = fsize + int(6 * s)
        total = lh * len(lines)
        if total > bh - 2 * pad:  # 塞不下就缩小一点字
            k = (bh - 2 * pad) / total
            size2 = max(int(15 * s), int(fsize * k))  # 再小就认不出来了，真课表也不会这么小
            f2 = ImageFont.truetype(font_path, size2)
            lh = size2 + int(4 * s)
        else:
            f2 = font
        ty = by + (bh - lh * len(lines)) / 2
        for t in lines:
            if t:
                tw = d.textlength(t, font=f2)
                tx = bx + (bw - tw) / 2 if kind in ("cards", "borderless") or r.random() < 0.5 else bx + pad
                d.text((tx, ty), t, font=f2, fill=tcol)
            ty += lh

    if kind in ("grid", "photo"):
        left = margin
        top = title_h + margin
        right = x0 + days * col_w
        bottom = y0 + periods * row_h
        d.rectangle([left, top, right, bottom], outline=line_c, width=lw)
        d.line([left, y0, right, y0], fill=line_c, width=lw)
        for xx in [margin + group_w] if group_col else []:
            d.line([xx, top, xx, bottom], fill=line_c, width=lw)
        d.line([x0, top, x0, bottom], fill=line_c, width=lw)
        for i in range(1, days):
            d.line([x0 + i * col_w, top, x0 + i * col_w, bottom], fill=line_c, width=lw)
        # 横线：节次列每节一条；课程区按格子画（合并格子里面不画）
        occupied = {}
        for (wd, sp, ep, bx, by, bw, bh) in boxes:
            for p in range(sp, ep):
                occupied[(wd, p)] = True  # p 和 p+1 之间的线不画
        for p in range(1, periods):
            yy = y0 + p * row_h
            d.line([margin + group_w, yy, x0, yy], fill=line_c, width=lw)
            if group_col and p in (4, 8):
                d.line([margin, yy, margin + group_w, yy], fill=line_c, width=lw)
            for i in range(days):
                if not occupied.get((i + 1, p)):
                    d.line([x0 + i * col_w, yy, x0 + (i + 1) * col_w, yy], fill=line_c, width=lw)
    return img, truth, periods


def photo_effect(r, img):
    """贴到桌面上、透视变形、光照不均、模糊、噪声"""
    a = np.array(img)[:, :, ::-1].astype(np.float32)
    h, w = a.shape[:2]
    m = int(max(w, h) * 0.12)
    canvas = np.zeros((h + 2 * m, w + 2 * m, 3), np.float32)
    desk = np.array([r.randint(60, 120), r.randint(80, 140), r.randint(110, 170)], np.float32)
    canvas[:] = desk
    canvas[m:m + h, m:m + w] = a
    H, W = canvas.shape[:2]
    j = lambda k: r.uniform(-k, k)
    src = np.float32([[m, m], [m + w, m], [m + w, m + h], [m, m + h]])
    k = 0.07
    dst = np.float32([
        [m + j(k * w), m + j(k * h)], [m + w + j(k * w), m + j(k * h)],
        [m + w + j(k * w), m + h + j(k * h)], [m + j(k * w), m + h + j(k * h)],
    ])
    M = cv2.getPerspectiveTransform(src, dst)
    warped = cv2.warpPerspective(canvas, M, (W, H), borderValue=desk.tolist())
    # 光照：一个方向的渐变 + 一块暗斑
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    ang = r.uniform(0, math.pi * 2)
    grad = (np.cos(ang) * xx / W + np.sin(ang) * yy / H)
    grad = 0.78 + 0.22 * (grad - grad.min()) / (grad.max() - grad.min() + 1e-6)
    cx, cy = r.uniform(0, W), r.uniform(0, H)
    spot = 1 - 0.18 * np.exp(-(((xx - cx) / (W * 0.3)) ** 2 + ((yy - cy) / (H * 0.3)) ** 2))
    warped *= (grad * spot)[:, :, None]
    warped = cv2.GaussianBlur(warped, (0, 0), r.uniform(0.6, 1.2))
    noise = np.random.default_rng(r.randrange(1 << 30)).normal(0, 4, warped.shape)
    warped = np.clip(warped + noise, 0, 255).astype(np.uint8)
    # 手机照片一般比截图大：缩到长边 2400 左右
    s = 2400 / max(W, H)
    warped = cv2.resize(warped, (int(W * s), int(H * s)), interpolation=cv2.INTER_AREA)
    return warped


def make_one(r, font_path, kind, name, out):
    scale = 1.0 if kind != "photo" else 1.4
    img, truth, periods = render_table(r, font_path, "grid" if kind == "photo" else kind, scale)
    if kind == "photo":
        arr = photo_effect(r, img)
        path = os.path.join(out, name + ".jpg")
        cv2.imwrite(path, arr, [cv2.IMWRITE_JPEG_QUALITY, 88])
    else:
        # 截图常见的尺寸：有的比较小（宽 1000 多），识别前会放大到 2000
        if r.random() < 0.4:
            k = r.uniform(0.6, 0.8)
            img = img.resize((int(img.width * k), int(img.height * k)), Image.LANCZOS)
        path = os.path.join(out, name + ".png")
        img.save(path)
    with open(os.path.join(out, name + ".json"), "w", encoding="utf-8") as f:
        json.dump({"image": name, "kind": kind, "periods": periods, "courses": truth}, f, ensure_ascii=False, indent=1)
    return path


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--count", type=int, default=12)
    ap.add_argument("--kinds", default="grid,photo,borderless,cards")
    a = ap.parse_args(argv)
    os.makedirs(a.out, exist_ok=True)
    font = find_font()
    kinds = a.kinds.split(",")
    prefix = {"grid": "g", "photo": "p", "borderless": "b", "cards": "c"}
    n = {}
    for i in range(a.count):
        kind = kinds[i % len(kinds)]
        n[kind] = n.get(kind, 0) + 1
        r = random.Random("%d-%d" % (a.seed, i))
        path = make_one(r, font, kind, "%s%02d" % (prefix[kind], n[kind]), a.out)
        sys.stderr.write("生成 %s\n" % path)


if __name__ == "__main__":
    main()
