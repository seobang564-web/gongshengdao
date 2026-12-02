"""共生岛识别服务（骨架）。

做什么
    由 Electron 主进程拉起的 Python 子进程。ping / version 验证主进程和 Python 能互通；
    timetable.* 是课表识别（8 号分支，timetable/ 目录）；embed.* 是记忆向量化（11 号分支，memory/ 目录，bge-small-zh）。

    课表识别要 .venv 里的依赖（services/ocr/requirements.txt）。依赖在第一次调用时才 import：
    没装依赖时服务照样能起来、ping 照样通，只有 timetable.recognize 报 deps_missing（SPEC-0-4）。

怎么运行
    平时不用手动运行，主进程会拉起它。要单独试：
        echo '{"id":1,"method":"ping","params":{"echo":"你好"}}' | python3 services/ocr/main.py

输入 / 输出
    标准输入读请求，标准输出写响应，一行一条 JSON；日志写标准错误。协议见 rpc.py。
"""
import platform

from rpc import method, serve

SERVICE = "gsd-ocr"
VERSION = "0.3.0"


@method("ping")
def ping(params):
    """原样带回 echo，主进程用它确认一个来回是通的（也顺便验证中文没乱码）。"""
    return {"pong": True, "echo": params.get("echo")}


@method("version")
def version(params):
    return {"service": SERVICE, "version": VERSION, "python": platform.python_version()}


class DepsMissingError(Exception):
    """rpc 把异常类名放进错误信息；主进程认 deps_missing 这个前缀"""


def _timetable():
    try:
        from timetable import recognize as rec
        from timetable import engine
    except ImportError as e:
        raise DepsMissingError("deps_missing: 没装课表识别的依赖（%s）" % e)
    return rec, engine


@method("timetable.deps")
def timetable_deps(params):
    """识别依赖装没装（不加载模型）"""
    try:
        from timetable import engine
    except ImportError as e:
        return {"ok": False, "missing": [str(e)], "versions": {}}
    return engine.deps()


@method("timetable.warmup")
def timetable_warmup(params):
    """预先加载 OCR 模型（打开导入页时调）"""
    rec, engine = _timetable()
    try:
        return {"ok": engine.warmup()}
    except engine.DepsMissing as e:
        raise DepsMissingError("deps_missing: %s" % e)


@method("timetable.recognize")
def timetable_recognize(params):
    """识别一张课表图：params = {path, workDir, mode}；结果格式见 timetable/recognize.py"""
    rec, engine = _timetable()
    try:
        return rec.recognize(params)
    except engine.DepsMissing as e:
        raise DepsMissingError("deps_missing: %s" % e)


def _embed():
    try:
        from memory import embed
    except ImportError as e:
        raise DepsMissingError("deps_missing: %s" % e)
    return embed


@method("embed.status")
def embed_status(params):
    """向量化的依赖、模型文件在不在：params = {modelDir}"""
    return _embed().status(params.get("modelDir"))


@method("embed.texts")
def embed_texts(params):
    """把几句话变成向量：params = {modelDir, texts: [...]}；返回 {model, dim, vectors: [base64 的 float32 小端]}"""
    embed = _embed()
    texts = params.get("texts")
    if not isinstance(texts, list) or not all(isinstance(t, str) for t in texts):
        raise ValueError("texts 要是字符串数组")
    if len(texts) > 64:
        raise ValueError("一次最多 64 句")
    try:
        vectors = embed.embed_b64(texts, params.get("modelDir"))
    except embed.DepsMissing as e:
        raise DepsMissingError("deps_missing: %s" % e)
    except embed.ModelMissing as e:
        raise ModelMissingError("model_missing: %s" % e)
    return {"model": embed.NAME, "dim": embed.DIM, "vectors": vectors}


class ModelMissingError(Exception):
    """主进程认 model_missing 这个前缀"""


if __name__ == "__main__":
    serve(SERVICE, VERSION)
