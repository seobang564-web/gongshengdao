"""共生岛识别服务（骨架）。

做什么
    由 Electron 主进程拉起的 Python 子进程。ping / version 验证主进程和 Python 能互通；
    timetable.* 是课表识别（8 号分支，timetable/ 目录）；记忆向量化（11 号分支）以后在这里登记方法。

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
VERSION = "0.2.0"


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


if __name__ == "__main__":
    serve(SERVICE, VERSION)
