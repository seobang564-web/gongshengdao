"""共生岛识别服务（骨架）。

做什么
    由 Electron 主进程拉起的 Python 子进程。现在只有 ping 和 version 两个方法，用来验证
    主进程和 Python 能互通。课表识别（8 号分支）、记忆向量化（15 号分支）以后在这里登记方法。

怎么运行
    平时不用手动运行，主进程会拉起它。要单独试：
        echo '{"id":1,"method":"ping","params":{"echo":"你好"}}' | python3 services/ocr/main.py

输入 / 输出
    标准输入读请求，标准输出写响应，一行一条 JSON；日志写标准错误。协议见 rpc.py。
"""
import platform

from rpc import method, serve

SERVICE = "gsd-ocr"
VERSION = "0.1.0"


@method("ping")
def ping(params):
    """原样带回 echo，主进程用它确认一个来回是通的（也顺便验证中文没乱码）。"""
    return {"pong": True, "echo": params.get("echo")}


@method("version")
def version(params):
    return {"service": SERVICE, "version": VERSION, "python": platform.python_version()}


if __name__ == "__main__":
    serve(SERVICE, VERSION)
