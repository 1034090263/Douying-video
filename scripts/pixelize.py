"""像素风素材处理：把生成的图对齐到真正的像素网格、限制调色板。

  bg     public/images/<图集>/bg_*.png → 缩到 270x473 网格（BOX 取平均）、限 40 色，再按 4 倍最近邻放大回 1080x1890；
         视差遮罩 _m1/_m2 同样对齐网格（台阶状的硬边）
  props  prop_*.png（抠好的透明图）→ 缩到指定像素高度、限 16 色、透明度二值化、加 1px 深色描边（保存小图，渲染时 pixelated 放大）
  seq    从另一个图集（插画版）拿人物动作的关键帧当姿势参考，FLUX.2 klein 逐帧重画成像素画，抠图后缩到
         「成年人身高 = 100 像素」的网格；同一角色所有帧共用一套 24 色调色板，加描边；写出 seq_<角色>/seq.json

用法：
  ~/imggen/.venv/bin/python scripts/pixelize.py bg <图集>
  ~/imggen/.venv/bin/python scripts/pixelize.py props <图集> name=高度 ...
  ~/imggen/.venv/bin/python scripts/pixelize.py seq <图集> <源图集> <角色> <身高系数> <动作> [<动作> ...]
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
GRID = 4  # 1 个像素 = 4 个屏幕像素
EXTRA = __import__("os").environ.get("PIXEL_EXTRA", "")  # 额外要求（比如改衣服）
ADULT = 100  # 成年人身高（像素）：画面上 400px，和背景同样 4px 一格

REDRAW = (
    "Edit the image: redraw this character as a 16-bit retro pixel art sprite in the style of a 1990s SNES adventure game: "
    "clean large square pixels, flat colors, limited palette, crisp dark outline, simple pixel shading, no gradients, no anti-aliasing. "
    "Keep exactly the same pose, position, size, face, hairstyle, clothes and colors. Plain flat light gray background, no text."
)


def quant(img: Image.Image, colors: int, palette: Image.Image | None = None) -> Image.Image:
    """限色（不抖动，保持平涂）"""
    rgb = img.convert("RGB")
    q = rgb.quantize(palette=palette, dither=Image.Dither.NONE) if palette else rgb.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    return q.convert("RGB")


def outline(rgba: np.ndarray) -> np.ndarray:
    """透明像素里紧挨着不透明像素的一圈，涂成深色（像素画的 1px 描边）"""
    a = rgba[..., 3] > 0
    n = np.zeros_like(a)
    n[1:] |= a[:-1]
    n[:-1] |= a[1:]
    n[:, 1:] |= a[:, :-1]
    n[:, :-1] |= a[:, 1:]
    ring = n & ~a
    out = rgba.copy()
    lum = rgba[..., :3].mean(-1)
    dark = rgba[a][lum[a].argmin(), :3] if a.any() else np.array([20, 20, 30])
    out[ring, :3] = (dark * 0.6).astype(np.uint8)
    out[ring, 3] = 255
    return out


def snap_rgba(img: Image.Image, size, palette=None, colors=16, edge=True) -> np.ndarray:
    small = img.convert("RGBA").resize(size, Image.BOX)
    arr = np.asarray(small).copy()
    a = arr[..., 3] >= 128
    rgb = np.asarray(quant(Image.fromarray(arr[..., :3]), colors, palette)).copy()
    out = np.dstack([rgb, (a * 255).astype(np.uint8)])
    out[~a] = 0
    return outline(out) if edge else out


def do_bg(folder: Path):
    w, h = 1080 // GRID, round(1890 / GRID)
    for f in sorted(folder.glob("bg_*.png")):
        if f.stem.endswith(("_m1", "_m2")) or f.stem.startswith("raw_"):
            continue
        raw = folder / f"raw_{f.name}"
        if not raw.exists():
            f.rename(raw)
        src = Image.open(raw).convert("RGB").resize((1080, 1890))
        small = quant(src.resize((w, h), Image.BOX), 40)
        small.resize((w * GRID, h * GRID), Image.NEAREST).crop((0, 0, 1080, 1890)).save(f)
        for m in ("_m1", "_m2"):
            mf = folder / f"{f.stem}{m}.png"
            if mf.exists():
                mk = Image.open(mf).convert("L").resize((w, h), Image.BOX).point(lambda v: 255 if v >= 128 else 0)
                mk.resize((w * GRID, h * GRID), Image.NEAREST).crop((0, 0, 1080, 1890)).save(mf)
        print("背景", f.name, f"{w}x{h}")


def do_props(folder: Path, specs):
    for spec in specs:
        name, hh = spec.split("=")
        f = folder / f"prop_{name}.png"
        raw = folder / f"raw_prop_{name}.png"
        if not raw.exists():
            f.rename(raw)
        im = Image.open(raw).convert("RGBA")
        bbox = im.getbbox()
        im = im.crop(bbox)
        hh = int(hh)
        ww = max(1, round(im.width * hh / im.height))
        Image.fromarray(snap_rgba(im, (ww, hh))).save(f)
        print("道具", name, f"{ww}x{hh}")


def do_seq(folder: Path, src_set: str, cid: str, height: float, actions):
    sys.path.insert(0, str(Path(__file__).parent))
    from imagegen import Gen  # noqa: E402
    from rig import alpha_of  # noqa: E402

    src_dir = ROOT / "public" / "images" / src_set / f"seq_{cid}"
    meta_src = json.loads((src_dir / "seq.json").read_text())
    out_dir = folder / f"seq_{cid}"
    out_dir.mkdir(exist_ok=True)
    meta_f = out_dir / "seq.json"
    meta = json.loads(meta_f.read_text()) if meta_f.exists() else {}
    gen = None
    native = ADULT * height
    frames = {}
    for act in actions:
        m = meta_src[act]
        s = native / m["unit"]
        raws = []
        for ki in m["keys"]:
            fr = Image.open(src_dir / act / m["frames"][ki]).convert("RGBA")
            cached = out_dir / "_raw" / act / f"{ki:03d}.png"
            if cached.exists():  # 已经重画过：直接用（只重新对齐网格、重算调色板）
                raws.append(Image.open(cached).convert("RGBA"))
                continue
            W, H = (fr.width + 15) // 16 * 16, (fr.height + 15) // 16 * 16
            base = Image.new("RGB", (W, H), (217, 218, 220))
            base.paste(fr, (0, 0), fr)
            gen = gen or Gen()
            im = gen.image(REDRAW + (" " + EXTRA if EXTRA else ""), (W, H), 1, refs=[base]).convert("RGB").resize((W, H))
            a, _ = alpha_of(im)
            rgba = np.dstack([np.asarray(im), (a * 255).astype(np.uint8)])
            raws.append(Image.fromarray(rgba).crop((0, 0, fr.width, fr.height)))
            (out_dir / "_raw" / act).mkdir(parents=True, exist_ok=True)
            raws[-1].save(out_dir / "_raw" / act / f"{ki:03d}.png")  # 重画原图留着，以后改网格不用重画
            print(f"  {cid} {act} 关键帧 {ki}", flush=True)
        frames[act] = (raws, s, m)
    # 同一角色共用调色板：把所有帧缩小后拼在一起取 24 色
    smalls = []
    for raws, s, m in frames.values():
        for r in raws:
            sz = (max(1, round(r.width * s)), max(1, round(r.height * s)))
            smalls.append(np.asarray(r.resize(sz, Image.BOX)))
    px = np.concatenate([x[x[..., 3] >= 128][:, :3] for x in smalls])
    pal = Image.fromarray(px.reshape(1, -1, 3)).quantize(colors=24, method=Image.Quantize.MEDIANCUT)
    for act, (raws, s, m) in frames.items():
        d = out_dir / act
        d.mkdir(exist_ok=True)
        for f in d.glob("*.png"):
            f.unlink()
        names = []
        for i, r in enumerate(raws):
            sz = (max(1, round(r.width * s)), max(1, round(r.height * s)))
            Image.fromarray(snap_rgba(r, sz, palette=pal)).save(d / f"{i:02d}.png")
            names.append(f"{i:02d}.png")
        meta[act] = {"frames": names, "keys": list(range(len(names))), "w": sz[0], "h": sz[1], "ax": m["ax"] * s, "ay": m["ay"] * s, "unit": native, "loop": m["loop"]}
        print(f"{cid} {act}: {len(names)} 帧，{sz[0]}x{sz[1]}")
    meta_f.write_text(json.dumps(meta, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    mode, vid = sys.argv[1], sys.argv[2]
    folder = ROOT / "public" / "images" / vid
    if mode == "bg":
        do_bg(folder)
    elif mode == "props":
        do_props(folder, sys.argv[3:])
    else:
        do_seq(folder, sys.argv[3], sys.argv[4], float(sys.argv[5]), sys.argv[6:])
