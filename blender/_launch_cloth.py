# 后台启动器：用 retarget_mixamo.py 的 preview 模式出 5 个动作的衣摆白模（输出到 动作预览_衣摆/，日志 cloth_stdout.txt）。用法同 _launch.py
import os, subprocess, bpy
B = os.path.dirname(os.path.abspath(__file__)) if "__file__" in dir() else LAUNCH_DIR
P = os.path.dirname(B)
env = dict(os.environ, GSD_OUT=os.path.join(P, "动作预览_衣摆"))
clips = ["Happy Walk", "Jogging", "Joyful Jump", "Waving", "Breathing Idle"]
proc = subprocess.Popen([bpy.app.binary_path, "-b", os.path.join(B, "gongshengdao_v4_anim.blend"), "-P",
                         os.path.join(B, "retarget_mixamo.py"), "--", "preview"] + clips,
                        stdout=open(os.path.join(P, "cloth_stdout.txt"), "w"), stderr=subprocess.STDOUT, env=env)
print("started", proc.pid)
