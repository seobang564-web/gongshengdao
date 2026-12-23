# 合成自测：夜景 A1_idle、C3_fire_loop 各渲 2 帧（50% 分辨率、16 采样）再做一次部分合成，日志 ct_render.txt / ct_compose.txt，跑完写 ct_done.txt
import bpy, subprocess, os
H = os.path.dirname(os.path.abspath(__file__)); BL = bpy.app.binary_path
subprocess.run([BL, "-b", os.path.join(H, "island_night.blend"), "-P", os.path.join(H, "scripts/render_island.py"), "--", "all", "--pct", "50", "--samples", "16", "--frames", "1-2", "--clips", "A1_idle,C3_fire_loop"], stdout=open(os.path.join(H, "ct_render.txt"), "w"), stderr=subprocess.STDOUT)
subprocess.run([BL, "-b", "-P", os.path.join(H, "scripts/compose_island.py"), "--", "night", "--partial"], stdout=open(os.path.join(H, "ct_compose.txt"), "w"), stderr=subprocess.STDOUT)
open(os.path.join(H, "ct_done.txt"), "w").write("done")
