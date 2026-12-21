# -*- mode: python ; coding: utf-8 -*-
"""识别服务的 PyInstaller 配置（15 号分支）。在 Windows 上：

    .venv\\Scripts\\pyinstaller services\\ocr\\gsd-ocr.spec --noconfirm --distpath build\\ocr-dist --workpath build\\ocr-work

出 build/ocr-dist/gsd-ocr/gsd-ocr.exe（onedir：不用每次启动解压，也比 onefile 少被杀毒软件误报），
electron-builder 把整个文件夹放进安装目录的 resources/ocr（electron-builder.yml 的 extraResources）。

- 带上 rapidocr 包里的 PP-OCR 模型（models/*.onnx）和配置（*.yaml）：没有它们 rapidocr 会去网上下载（ADR-010）。
- rapidocr 的推理后端按配置动态 import：只要 onnxruntime 这一个，别的（paddle、torch、openvino……）不打进来。
- 控制台程序（console=True）：主进程用标准输入输出和它说话，Electron 拉起时不会弹黑窗口（windowsHide）。
- bge-small-zh 向量模型不在这里，主进程在请求里给模型目录（resources/models）。
"""
from PyInstaller.utils.hooks import collect_data_files, collect_submodules, copy_metadata

HERE = SPECPATH  # services/ocr

skip = ("rapidocr.inference_engine.paddle", "rapidocr.inference_engine.pytorch", "rapidocr.inference_engine.openvino",
        "rapidocr.inference_engine.mnn", "rapidocr.inference_engine.tensorrt")
hidden = [m for m in collect_submodules("rapidocr") if not m.startswith(skip)]
hidden += ["timetable.recognize", "timetable.engine", "timetable.grid", "timetable.preprocess", "memory.embed", "memory.tokenizer",
           "cv2", "numpy", "onnxruntime"]

a = Analysis(
    [HERE + "/main.py"],
    pathex=[HERE],
    binaries=[],
    datas=collect_data_files("rapidocr", includes=["**/*.onnx", "**/*.yaml", "**/*.txt"]) + copy_metadata("rapidocr"),
    hiddenimports=hidden,
    excludes=["tkinter", "matplotlib", "IPython", "pytest", "torch", "paddle", "openvino", "tensorrt", "MNN"],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="gsd-ocr", console=True, upx=False)
coll = COLLECT(exe, a.binaries, a.datas, name="gsd-ocr", upx=False)
