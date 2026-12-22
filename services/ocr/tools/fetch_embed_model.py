"""下载记忆向量化用的 bge-small-zh-v1.5（ONNX，fp32）。11 号分支 feat/memory。

来源
    Hugging Face 上的 Xenova/bge-small-zh-v1.5（BAAI/bge-small-zh-v1.5 的 ONNX 转换版；上游 BAAI 是 MIT 许可）。
    固定到一个提交（REVISION），大文件下完对 sha256，不对就删掉。连不上 huggingface.co 时换 hf-mirror.com。

放哪
    默认放仓库主目录的 .models/bge-small-zh-v1.5/（worktree 共用这一份，不进 Git）；也可以给参数指定目录。
        python3 services/ocr/tools/fetch_embed_model.py [目标目录]
    主进程按 GSD_EMBED_MODEL 环境变量或 app/main/embedder.ts（devEmbedModelDir）的顺序找它。

只用标准库。
"""
import hashlib
import os
import subprocess
import sys
import urllib.request

REPO = "Xenova/bge-small-zh-v1.5"
REVISION = "75c43b069aac4d136ba6bc1122f995fedcfd2781"
NAME = "bge-small-zh-v1.5"
# (仓库里的路径, 存成什么名字, sha256；小文件没有 LFS 校验值，下完记录到 manifest)
FILES = [
    ("onnx/model.onnx", "model.onnx", "69a0b846f4f116b5e6aabf9546ea6754d02264f3211a13a1bd69b31b8040749a"),
    ("vocab.txt", "vocab.txt", "45bbac6b341c319adc98a532532882e91a9cefc0329aa57bac9ae761c27b291c"),
    ("config.json", "config.json", None),
    ("tokenizer_config.json", "tokenizer_config.json", None),
]
HOSTS = ["https://huggingface.co", "https://hf-mirror.com"]


def default_dir():
    here = os.path.dirname(os.path.abspath(__file__))
    try:
        common = subprocess.check_output(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd=here, text=True).strip()
        root = os.path.dirname(common)
    except Exception:
        root = os.path.abspath(os.path.join(here, "..", "..", ".."))
    return os.path.join(root, ".models", NAME)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch(src, dst):
    last = None
    for host in HOSTS:
        url = "%s/%s/resolve/%s/%s" % (host, REPO, REVISION, src)
        try:
            tmp = dst + ".part"
            with urllib.request.urlopen(url, timeout=60) as r, open(tmp, "wb") as f:
                total = int(r.headers.get("Content-Length") or 0)
                got = 0
                while True:
                    chunk = r.read(1 << 20)
                    if not chunk:
                        break
                    f.write(chunk)
                    got += len(chunk)
                    if total > 5_000_000:
                        sys.stderr.write("\r  %s %.1f / %.1f MB" % (src, got / 1e6, total / 1e6))
            if total > 5_000_000:
                sys.stderr.write("\n")
            os.replace(tmp, dst)
            return host
        except Exception as e:  # 换下一个地址
            last = e
            sys.stderr.write("  %s 下载失败（%s），换下一个地址\n" % (host, e))
    raise RuntimeError("都下载失败：%s" % last)


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else default_dir()
    os.makedirs(out, exist_ok=True)
    manifest = {}
    for src, name, want in FILES:
        dst = os.path.join(out, name)
        if not (os.path.exists(dst) and (want is None or sha256(dst) == want)):
            host = fetch(src, dst)
            sys.stderr.write("  %s ← %s\n" % (name, host))
        got = sha256(dst)
        if want and got != want:
            os.remove(dst)
            raise SystemExit("%s 的 sha256 不对（%s），已删除" % (name, got))
        manifest[name] = {"sha256": got, "bytes": os.path.getsize(dst)}
    import json

    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump({"name": NAME, "repo": REPO, "revision": REVISION, "files": manifest}, f, ensure_ascii=False, indent=2)
    print(out)


if __name__ == "__main__":
    main()
