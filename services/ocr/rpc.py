"""识别服务的通信层：标准输入输出上的 JSON Lines（一行一条 JSON）。

怎么用
    from rpc import method, serve

    @method("ping")
    def ping(params):
        return {"pong": True}

    serve(service="gsd-ocr", version="0.1.0")

协议（主进程那一头在 app/main/ocr-bridge.ts）
    启动后先发一行    {"event": "ready", "service": ..., "version": ..., "python": ..., "protocol": 1}
    请求              {"id": 1, "method": "ping", "params": {...}}
    成功              {"id": 1, "ok": true, "result": {...}}
    失败              {"id": 1, "ok": false, "error": {"code": "...", "message": "..."}}
    标准输入关闭（主进程退出或主动停止）时，服务自己退出。

错误码
    bad_request       这一行不是合法的请求（不是 JSON、缺 id 或 method）
    method_not_found  没有这个方法
    internal          方法执行时抛了异常（完整 traceback 写到标准错误）

标准输出只走协议：启动时把 1 号文件描述符换成标准错误，所以 print() 和第三方库
（PaddleOCR 启动时会打印一堆东西）的输出都进日志，不会混进协议把主进程搞糊涂。

日志写标准错误，主进程收下来写进 ocr-YYYY-MM-DD.log。不要打印图片内容和识别出来的课表全文，
只打印大小、数量、耗时（docs/04_Harness/日志规范.md 第 3 节）。

只用标准库，Python 3.9 及以上。
"""
import json
import os
import platform
import sys
import traceback

PROTOCOL = 1

_handlers = {}
_out = None  # 协议专用的输出，serve() 里建


def method(name):
    """把一个函数登记成可以被主进程调用的方法。函数收一个 params（dict），返回能转成 JSON 的值。"""

    def deco(fn):
        if name in _handlers:
            raise ValueError("方法重名：" + name)
        _handlers[name] = fn
        return fn

    return deco


def log(msg):
    """写一行日志（标准错误）。"""
    sys.stderr.write(str(msg) + "\n")
    sys.stderr.flush()


def _send(obj):
    # ensure_ascii=False：中文原样发，省得两头转义；两头都固定用 UTF-8
    _out.write(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n")
    _out.flush()


def _take_over_stdout():
    """留一份真正的标准输出给协议用，再把 1 号文件描述符指到标准错误。"""
    global _out
    sys.stdout.flush()
    _out = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
    os.dup2(2, 1)
    sys.stdout = sys.stderr


def _handle(line):
    try:
        req = json.loads(line)
    except ValueError as e:
        _send({"id": None, "ok": False, "error": {"code": "bad_request", "message": "不是合法的 JSON：%s" % e}})
        return
    if not isinstance(req, dict) or "id" not in req or not isinstance(req.get("method"), str):
        rid = req.get("id") if isinstance(req, dict) else None
        _send({"id": rid, "ok": False, "error": {"code": "bad_request", "message": "请求要有 id 和 method"}})
        return
    rid, name = req["id"], req["method"]
    fn = _handlers.get(name)
    if fn is None:
        _send({"id": rid, "ok": False, "error": {"code": "method_not_found", "message": "没有这个方法：" + name}})
        return
    try:
        result = fn(req.get("params") or {})
        _send({"id": rid, "ok": True, "result": result})
    except Exception as e:  # 一个请求出错不能让整个服务退出
        log("[rpc] 方法 %s 出错：\n%s" % (name, traceback.format_exc()))
        _send({"id": rid, "ok": False, "error": {"code": "internal", "message": "%s: %s" % (type(e).__name__, e)}})


def serve(service, version):
    """发 ready，然后一行一行处理请求，直到标准输入关闭。"""
    # Windows 上标准输入默认按系统编码（中文系统是 GBK）读，这里固定成 UTF-8
    stdin = open(0, "r", encoding="utf-8", newline="\n", closefd=False)
    _take_over_stdout()
    _send(
        {
            "event": "ready",
            "service": service,
            "version": version,
            "python": platform.python_version(),
            "protocol": PROTOCOL,
        }
    )
    log("[rpc] %s %s 已启动，Python %s，方法 %d 个" % (service, version, platform.python_version(), len(_handlers)))
    for line in stdin:
        line = line.strip()
        if line:
            _handle(line)
    log("[rpc] 标准输入已关闭，退出")
