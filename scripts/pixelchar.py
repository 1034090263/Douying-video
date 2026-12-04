"""模型生成像素人物：代码画的姿势草稿（src/PixelGuide.tsx）→ FLUX.2 klein 照着草稿重画成精致像素画 → 抠图、对齐像素网格。

  每个角色：外形参数（theme.guideCast，决定草稿的颜色、发型、身形）+ 一句外貌描述 + 要做的动作。
  动作的每一帧都是一张草稿；草稿已经定好姿势、位置、大小，模型只负责画好看（不加第二张参考图，否则姿势会塌回站姿）。
  同一角色所有帧共用一套调色板、统一 1px 描边；原生分辨率 = 草稿 ÷ 7（成年人约 100 像素高）。
  输出 public/images/<图集>/seq_<角色>/<动作>/NN.png 与 seq.json。

用法：~/imggen/.venv/bin/python scripts/pixelchar.py <视频> <图集> [角色 ...]
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from pixelize import snap_rgba  # noqa: E402
from rig import alpha_of  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
GS = 7  # 草稿放大倍数（src/PixelGuide.tsx 的 GUIDE_SCALE）
PROMPT = ("Redraw this rough pixel figure as a polished, detailed 16-bit pixel art character sprite in the style of a 1990s SNES adventure game: {desc}. "
          "Keep exactly the same pose, position, size, proportions and colors, strict side view facing right. Clean pixel shading, dark 1-pixel outline, "
          "natural face profile with nose and chin, no anti-aliasing. Plain flat light gray background, no text.")
PROMPT_LIE = PROMPT.replace("strict side view facing right", "lying motionless on the floor, seen from the side")

# 动作 → 各帧草稿参数
FRAMES = {
    "stand": [{"pose": "stand"}],  # 只要一张：两张分别重画的站姿来回切会抖
    "walk": [{"pose": "walk", "phase": i * 1.0472} for i in range(6)],
    "sit": [{"pose": "sit"}],
    "write": [{"pose": "write"}, {"pose": "write", "nudge": 1}],
    "shock": [{"pose": "shock", "k": 3}, {"pose": "shock", "k": 9}, {"pose": "shock", "k": 30}],
    "hold": [{"pose": "hold", "from": "stand", "t": 0.5}, {"pose": "hold"}],
    "crouch": [{"pose": "crouch", "from": "stand", "t": 0.5}, {"pose": "crouch"}],
    "think": [{"pose": "think", "from": "stand", "t": 0.5}, {"pose": "think"}],
    "smoke": [{"pose": "smoke", "from": "stand", "t": 0.5}, {"pose": "smoke"}],
    "down": [{"pose": "down", "from": "stand", "t": 0.5}, {"pose": "down"}],
    "dead": [{"pose": "stand", "lie": True}],
}


def main():
    vid, imgset = sys.argv[1], sys.argv[2]
    only = set(sys.argv[3:])
    script = json.loads((ROOT / "videos" / vid / "pixelcast.json").read_text())
    folder = ROOT / "public" / "images" / imgset
    from imagegen import Gen  # noqa: E402

    gen = None
    for cid, c in script.items():
        if only and cid not in only:
            continue
        spec, desc, acts = c["spec"], c["desc"], c["acts"]
        out = folder / f"seq_{cid}"
        out.mkdir(parents=True, exist_ok=True)
        guides = Path(f"/tmp/pixelchar/{cid}")
        guides.mkdir(parents=True, exist_ok=True)
        raws = {}
        for act in acts:
            raws[act] = []
            for i, fr in enumerate(FRAMES[act]):
                props = {"spec": spec, **{k: v for k, v in fr.items() if k not in ("breath", "nudge")}}
                g = guides / f"{act}_{i}.png"
                subprocess.run(["npx", "remotion", "still", "src/index.ts", "PixelGuide", str(g), "--props", json.dumps(props), "--log=error"], cwd=ROOT, check=True)
                cache = out / "_raw" / f"{act}_{i}.png"
                if cache.exists():
                    im = Image.open(cache).convert("RGB")
                else:
                    gen = gen or Gen()
                    p = (PROMPT_LIE if fr.get("lie") else PROMPT).format(desc=desc)
                    im = gen.image(p, (1024, 1024), 1 + i, refs=[Image.open(g).convert("RGB")])
                    cache.parent.mkdir(exist_ok=True)
                    im.save(cache)
                a, _ = alpha_of(im)
                raws[act].append((np.dstack([np.asarray(im), (a * 255).astype(np.uint8)]), fr))
            print(f"  {cid} {act}: {len(raws[act])} 帧", flush=True)
        # 共用调色板
        smalls = [np.asarray(Image.fromarray(r).resize((1024 // GS, 1024 // GS), Image.BOX)) for lst in raws.values() for r, _ in lst]
        px = np.concatenate([x[x[..., 3] >= 128][:, :3] for x in smalls])
        pal = Image.fromarray(px.reshape(1, -1, 3)).quantize(colors=28, method=Image.Quantize.MEDIANCUT)
        meta = {}
        N = 1024 // GS
        for act, lst in raws.items():
            d = out / act
            d.mkdir(exist_ok=True)
            for f in d.glob("*.png"):
                f.unlink()
            names = []
            for i, (r, fr) in enumerate(lst):
                arr = snap_rgba(Image.fromarray(r), (N, N), palette=pal)
                Image.fromarray(arr).save(d / f"{i:02d}.png")
                names.append(f"{i:02d}.png")
            ax, ay = 512 / GS, 990 / GS
            if act == "dead":
                ys, xs = np.where(arr[..., 3] > 0)
                ax, ay = float(xs.mean()), float(ys.max())
            meta[act] = {"frames": names, "keys": list(range(len(names))), "w": N, "h": N, "ax": ax, "ay": ay, "unit": 100 * spec["height"], "loop": act == "walk"}  # 只有走路循环，其他动作播完停住
        # 模型重画时人物往往比草稿大：按重画后的实际轮廓量身高（unit）和脚底（ay）
        def bbox(act, i=0):
            a = np.asarray(Image.open(out / act / meta[act]["frames"][i]))[..., 3] > 0
            ys, xs = np.where(a)
            return ys.min(), ys.max()
        if "stand" in meta:
            t, b = bbox("stand")
            for act, v in meta.items():
                v["unit"] = float(b - t + 1)
                if act != "dead":
                    v["ay"] = float(bbox(act)[1])
        (out / "seq.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1))
        print(f"{cid}: {list(meta)}", flush=True)


if __name__ == "__main__":
    main()
