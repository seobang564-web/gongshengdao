"""OCR 引擎封装：RapidOCR（ONNX Runtime 推理 PaddleOCR 的 PP-OCR 模型），理由见 docs/03_ADR/ADR-010_课表识别引擎.md。

只有这个文件知道用的是哪个引擎；要换成 PaddleOCR 本体，改这里的 _load() 和 ocr() 就行。
第一次调用才 import（加载模型要几秒），服务启动不受影响；没装依赖时抛 DepsMissing。

确定性（SPEC-0-2）：固定线程数、不用方向分类、置信度保留 4 位小数，同一张图每次结果相同。
"""
import threading

THREADS = 4


class DepsMissing(Exception):
    """没装识别依赖（.venv 没建，或者 GSD_PYTHON 指到了别的 Python）"""


_engine = None
_lock = threading.Lock()


def _dist_version(mod):
    """模块没有 __version__（rapidocr）时看安装信息；打包版要在 spec 里 copy_metadata"""
    try:
        from importlib.metadata import version

        return version(mod)
    except Exception:
        return "?"


def deps():
    """依赖装没装、各是什么版本（timetable.deps 方法用，不加载模型）"""
    out = {"ok": True, "missing": [], "versions": {}}
    for mod, name in (("cv2", "opencv"), ("numpy", "numpy"), ("onnxruntime", "onnxruntime"), ("rapidocr", "rapidocr")):
        try:
            m = __import__(mod)
            out["versions"][name] = getattr(m, "__version__", None) or _dist_version(mod)
        except Exception:  # ImportError 或者装坏了
            out["ok"] = False
            out["missing"].append(name)
    return out


def _load():
    global _engine
    with _lock:
        if _engine is not None:
            return _engine
        try:
            from rapidocr import RapidOCR
        except ImportError as e:
            raise DepsMissing("没装 rapidocr：%s" % e)
        _engine = RapidOCR(
            params={
                "Global.use_cls": False,
                "Global.log_level": "warning",
                "Global.text_score": 0.3,  # 低置信度的字也要（核对页会标黄），不要直接丢掉
                "Global.max_side_len": 5000,  # 手机长截图放大到宽 2000 后很高，别再缩小
                "EngineConfig.onnxruntime.intra_op_num_threads": THREADS,
                "EngineConfig.onnxruntime.inter_op_num_threads": 1,
            }
        )
        return _engine


def warmup():
    """先把模型加载好（打开导入页时调，省得第一次识别多等几秒）"""
    import numpy as np

    eng = _load()
    eng(np.full((64, 64, 3), 255, np.uint8))
    return True


def ocr(img, offset=(0, 0)):
    """识别一张 BGR 图，返回 [{text, conf, box:[x,y,w,h]}]，坐标加上 offset，按 (y, x) 排序"""
    eng = _load()
    r = eng(img)
    out = []
    if r is None or r.boxes is None or r.txts is None:
        return out
    ox, oy = offset
    for box, text, score in zip(r.boxes, r.txts, r.scores):
        text = (text or "").strip()
        if not text:
            continue
        xs = [float(p[0]) for p in box]
        ys = [float(p[1]) for p in box]
        x0, y0 = int(round(min(xs))), int(round(min(ys)))
        x1, y1 = int(round(max(xs))), int(round(max(ys)))
        out.append({"text": text, "conf": round(float(score), 4), "box": [x0 + ox, y0 + oy, x1 - x0, y1 - y0]})
    out.sort(key=lambda b: (b["box"][1], b["box"][0]))
    return out
