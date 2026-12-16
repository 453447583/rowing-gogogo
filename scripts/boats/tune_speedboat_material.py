# -*- coding: utf-8 -*-
"""赤焰号精致版：压住展示台/赛道上船壳的白色粉尘状高光。

源 GLB 带 metallicRoughness 贴图（metallicFactor=1）+ 法线图，Blender 导入时
金属度被拉满，追尾/展示台的点光会在细碎法线上打出一片白点。旧版赛艇是
metallicFactor=0 / roughness=0.9 / 无法线图，观感干净。这里只改 GLB 材质系数，
不动几何、UV、贴图、id/物理/特效。

用法：python scripts/boats/tune_speedboat_material.py [glb路径]
"""
import json
import struct
import sys

path = sys.argv[1] if len(sys.argv) > 1 else "D:/3Dgame - 副本/public/models/boat_speedboat.glb"

with open(path, "rb") as f:
    header = f.read(12)
    if header[:4] != b"glTF":
        raise SystemExit("not a GLB")
    chunks = []
    while True:
        head = f.read(8)
        if len(head) < 8:
            break
        size, ctype = struct.unpack("<II", head)
        data = f.read(size)
        chunks.append([ctype, data])

for chunk in chunks:
    if chunk[0] != 0x4E4F534A:  # JSON
        continue
    doc = json.loads(chunk[1].decode("utf-8"))
    for mat in doc.get("materials", []):
        pbr = mat.setdefault("pbrMetallicRoughness", {})
        pbr["metallicFactor"] = 0.0
        pbr["roughnessFactor"] = 0.9
        if "normalTexture" in mat:
            mat["normalTexture"]["scale"] = 0.25
        print("tuned", mat.get("name", "material"), "metallic=0 roughness=0.9 normalScale=0.25")
    raw = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    raw += b" " * ((4 - len(raw) % 4) % 4)
    chunk[1] = raw

out = bytearray(header)
body = b"".join(struct.pack("<II", len(c[1]), c[0]) + c[1] for c in chunks)
out += body
struct.pack_into("<I", out, 8, len(out))
with open(path, "wb") as f:
    f.write(out)
print("written", path, len(out))
