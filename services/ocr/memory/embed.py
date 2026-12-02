"""记忆向量化：bge-small-zh-v1.5（ONNX），本机运行，记忆文字不出本机（开题 5.5）。11 号分支 feat/memory。

    取 [CLS] 位置的输出再 L2 归一化（bge 的做法），512 维 float32。
    一次只算一句（不和别的句子一起补齐），onnxruntime 固定线程数：同一句话两次结果逐字节一致。
    依赖（onnxruntime、numpy）在第一次调用时才 import；模型目录由主进程在请求里给（modelDir）。
日志只记条数、耗时，不记文字。
"""
import base64
import os
import threading
import time

NAME = "bge-small-zh-v1.5"
DIM = 512
MAX_TOKENS = 512
THREADS = 1


class DepsMissing(Exception):
    pass


class ModelMissing(Exception):
    pass


_lock = threading.Lock()
_loaded = {}  # modelDir -> (session, tokenizer, np)


def _files(model_dir):
    return os.path.join(model_dir, "model.onnx"), os.path.join(model_dir, "vocab.txt")


def status(model_dir):
    """依赖和模型文件在不在（不加载）"""
    deps = True
    missing = []
    try:
        import numpy  # noqa: F401
        import onnxruntime  # noqa: F401
    except ImportError as e:
        deps = False
        missing.append(str(e))
    model = bool(model_dir) and all(os.path.isfile(p) for p in _files(model_dir))
    return {"deps": deps, "model": model, "name": NAME, "dim": DIM, "missing": missing, "loaded": model_dir in _loaded}


def _load(model_dir):
    with _lock:
        if model_dir in _loaded:
            return _loaded[model_dir]
        try:
            import numpy as np
            import onnxruntime as ort
        except ImportError as e:
            raise DepsMissing(str(e))
        onnx_path, vocab_path = _files(model_dir or "")
        if not model_dir or not os.path.isfile(onnx_path) or not os.path.isfile(vocab_path):
            raise ModelMissing("没找到向量模型（%s）" % (model_dir or "没给目录"))
        from memory.tokenizer import Tokenizer

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = THREADS
        opts.inter_op_num_threads = 1
        opts.log_severity_level = 3
        t0 = time.time()
        sess = ort.InferenceSession(onnx_path, sess_options=opts, providers=["CPUExecutionProvider"])
        tok = Tokenizer(vocab_path)
        _loaded[model_dir] = (sess, tok, np)
        import sys

        sys.stderr.write("[embed] 模型已加载，%.0f ms\n" % ((time.time() - t0) * 1000))
        return _loaded[model_dir]


def embed(texts, model_dir):
    """返回每句话的向量（numpy float32，已归一化）"""
    sess, tok, np = _load(model_dir)
    out = []
    for text in texts:
        ids = tok.encode(text if isinstance(text, str) else str(text), MAX_TOKENS)
        input_ids = np.array([ids], dtype=np.int64)
        feeds = {
            "input_ids": input_ids,
            "attention_mask": np.ones_like(input_ids),
            "token_type_ids": np.zeros_like(input_ids),
        }
        hidden = sess.run(["last_hidden_state"], feeds)[0]
        v = hidden[0, 0, :].astype(np.float32)
        n = float(np.linalg.norm(v))
        if n > 0:
            v = v / n
        out.append(v.astype("<f4"))
    return out


def embed_b64(texts, model_dir):
    vecs = embed(texts, model_dir)
    return [base64.b64encode(v.tobytes()).decode("ascii") for v in vecs]
