"""Generate centered, safe-zone-padded Expo icons & splash PNGs from etl/raw/logo-source.png.

Separates foreground mark + violet dot cleanly from the #121213 dark background
using color unmixing so anti-aliased edges keep zero dark halo/fringe, trims to the
mark's tight bounding box (fixing asymmetric offsets), and exports:
  - assets/icon.png (1024x1024 opaque #121213 background, ~66% mark width)
  - assets/android-icon-foreground.png (1024x1024 transparent, max radius <= 275px)
  - assets/android-icon-monochrome.png (1024x1024 transparent, pure #FFFFFF same scale)
  - assets/splash-icon.png (1024x1024 transparent, ~560px centered mark)
  - assets/favicon.png (64x64 opaque #121213)
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

BG_HEX = "#121213"
BG_RGB = (18, 18, 19)
SIZE = 1024
FAVICON_SIZE = 64
ADAPTIVE_MAX_RADIUS_PX = 275.0


def extract_centered_tight_mark(source_path: Path) -> tuple[Image.Image, dict[str, Any]]:
    src = Image.open(source_path).convert("RGBA")
    arr = np.asarray(src, dtype=np.float32)

    # Sample 16x16 top-left corner for exact background RGB
    bg_rgb = np.median(arr[:16, :16, :3].reshape(-1, 3), axis=0)

    rgb = arr[:, :, :3]
    diff = rgb - bg_rgb[None, None, :]
    color_dist = np.linalg.norm(diff, axis=2)

    # First locate the tight bounding box of genuine foreground strokes (above JPEG noise floor)
    core_ys, core_xs = np.where(color_dist > 20.0)
    if len(core_xs) == 0 or len(core_ys) == 0:
        raise RuntimeError(f"No non-background foreground pixels detected in {source_path}")
    cx0 = max(0, int(core_xs.min()) - 4)
    cx1 = min(src.width, int(core_xs.max()) + 5)
    cy0 = max(0, int(core_ys.min()) - 4)
    cy1 = min(src.height, int(core_ys.max()) + 5)

    # Identify the violet center node (strongly blue-shifted vs gray/white strokes)
    violet_mask = (rgb[:, :, 2] - rgb[:, :, 0]) > 24.0
    violet_rgb = np.array([112.0, 82.0, 231.0], dtype=np.float32)

    # Pure white alpha from luminance above bg for the main geometric stroke
    lum = np.mean(rgb, axis=2)
    bg_lum = float(np.mean(bg_rgb))
    white_alpha = np.clip((lum - bg_lum) / max(255.0 - bg_lum, 1.0), 0.0, 1.0)

    # Smooth alpha for the violet dot against dark bg
    violet_diff = rgb - bg_rgb[None, None, :]
    violet_span = np.maximum(violet_rgb - bg_rgb, 1.0)
    violet_alpha = np.clip(violet_diff[:, :, 2] / violet_span[2], 0.0, 1.0)

    alpha = np.where(violet_mask, violet_alpha, white_alpha)

    # Suppress subtle dark-background JPEG noise (< 12 euclidean color distance)
    noise_gate = color_dist > 12.0
    alpha = np.where(noise_gate, alpha, 0.0)
    alpha = np.where(alpha < 0.03, 0.0, np.clip(alpha, 0.0, 1.0))

    src_alpha = arr[:, :, 3] / 255.0
    final_alpha = np.clip(alpha * src_alpha, 0.0, 1.0)

    rgba = np.zeros((arr.shape[0], arr.shape[1], 4), dtype=np.uint8)
    fg_rgb = np.where(
        violet_mask[:, :, None],
        violet_rgb[None, None, :],
        np.array([255.0, 255.0, 255.0], dtype=np.float32)[None, None, :],
    )
    rgba[:, :, :3] = np.where(final_alpha[:, :, None] > 0.0, np.rint(fg_rgb).astype(np.uint8), 0)
    rgba[:, :, 3] = np.rint(final_alpha * 255.0).astype(np.uint8)

    # Trim strictly to the core mark tight bounding box
    crop_rgba = rgba[cy0:cy1, cx0:cx1, :]
    ys, xs = np.where(crop_rgba[:, :, 3] > 12)
    x0 = cx0 + int(xs.min())
    x1 = cx0 + int(xs.max()) + 1
    y0 = cy0 + int(ys.min())
    y1 = cy0 + int(ys.max()) + 1
    tight_crop = Image.fromarray(rgba[y0:y1, x0:x1, :], mode="RGBA")

    return tight_crop, {
        "source_size": [src.width, src.height],
        "sampled_bg_rgb": [round(float(v), 2) for v in bg_rgb],
        "tight_bbox": [x0, y0, x1, y1],
        "tight_size": [x1 - x0, y1 - y0],
    }


def _place_centered_rgba(mark: Image.Image, target_w: int, target_h: int, canvas_size: int = SIZE) -> Image.Image:
    scaled = mark.resize((target_w, target_h), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    left = (canvas_size - target_w) // 2
    top = (canvas_size - target_h) // 2
    canvas.paste(scaled, (left, top), scaled)
    return canvas


def _max_radius_from_center(img_rgba: Image.Image) -> float:
    arr = np.asarray(img_rgba)
    ys, xs = np.where(arr[:, :, 3] > 5)  # alpha > ~0.02
    if len(xs) == 0:
        return 0.0
    cx = (img_rgba.width - 1) / 2.0
    cy = (img_rgba.height - 1) / 2.0
    dist_sq = (xs.astype(np.float64) - cx) ** 2 + (ys.astype(np.float64) - cy) ** 2
    return math.sqrt(float(dist_sq.max()))


def _compute_safe_zone_dimensions(mark: Image.Image, max_radius_px: float) -> tuple[int, int, float]:
    """Computes scaled (w, h) centered at (512, 512) whose max non-transparent radius <= max_radius_px."""
    arr = np.asarray(mark)
    ys, xs = np.where(arr[:, :, 3] > 5)
    cx = (mark.width - 1) / 2.0
    cy = (mark.height - 1) / 2.0
    raw_max_radius = math.sqrt(float(((xs - cx) ** 2 + (ys - cy) ** 2).max()))

    scale = (max_radius_px - 1.5) / raw_max_radius
    tw = max(1, int(round(mark.width * scale)))
    th = max(1, int(round(mark.height * scale)))

    # Verify post-LANCZOS discrete radius and shrink slightly if anti-aliasing adds 1px
    for _ in range(8):
        probe = _place_centered_rgba(mark, tw, th, SIZE)
        measured = _max_radius_from_center(probe)
        if measured <= max_radius_px:
            return tw, th, round(measured, 2)
        tw = max(1, tw - 4)
        th = max(1, int(round(tw * mark.height / mark.width)))

    return tw, th, round(_max_radius_from_center(_place_centered_rgba(mark, tw, th, SIZE)), 2)


def _corners_transparent(img_rgba: Image.Image) -> bool:
    arr = np.asarray(img_rgba)
    corners = [arr[0, 0, 3], arr[0, -1, 3], arr[-1, 0, 3], arr[-1, -1, 3]]
    return all(int(a) == 0 for a in corners)


def generate_all_icons(source_path: Path, assets_dir: Path) -> dict[str, Any]:
    assets_dir.mkdir(parents=True, exist_ok=True)
    mark, extract_info = extract_centered_tight_mark(source_path)

    # 1. Main app icon (1024x1024, opaque #121213, max dim ~676px / 66%)
    icon_scale = 676.0 / max(mark.width, mark.height)
    icon_w = max(1, int(round(mark.width * icon_scale)))
    icon_h = max(1, int(round(mark.height * icon_scale)))
    fg_main = _place_centered_rgba(mark, icon_w, icon_h, SIZE)
    bg_main = Image.new("RGBA", (SIZE, SIZE), BG_RGB + (255,))
    icon_img = Image.alpha_composite(bg_main, fg_main).convert("RGB")
    icon_path = assets_dir / "icon.png"
    icon_img.save(icon_path, format="PNG", optimize=True)

    # 2. Android adaptive foreground (1024x1024, transparent, max radius <= 275px)
    adapt_w, adapt_h, measured_radius = _compute_safe_zone_dimensions(
        mark, ADAPTIVE_MAX_RADIUS_PX
    )
    adaptive_fg = _place_centered_rgba(mark, adapt_w, adapt_h, SIZE)
    adaptive_fg_path = assets_dir / "android-icon-foreground.png"
    adaptive_fg.save(adaptive_fg_path, format="PNG", optimize=True)

    # 3. Android monochrome themed icon (1024x1024, pure white #FFFFFF, same safe-zone scale)
    mono_arr = np.asarray(adaptive_fg).copy()
    alpha_channel = mono_arr[:, :, 3]
    mono_arr[:, :, 0] = np.where(alpha_channel > 0, 255, 0)
    mono_arr[:, :, 1] = np.where(alpha_channel > 0, 255, 0)
    mono_arr[:, :, 2] = np.where(alpha_channel > 0, 255, 0)
    monochrome_img = Image.fromarray(mono_arr, mode="RGBA")
    monochrome_path = assets_dir / "android-icon-monochrome.png"
    monochrome_img.save(monochrome_path, format="PNG", optimize=True)

    # 4. Splash icon (1024x1024, transparent, ~560px centered mark)
    splash_scale = 560.0 / max(mark.width, mark.height)
    splash_w = max(1, int(round(mark.width * splash_scale)))
    splash_h = max(1, int(round(mark.height * splash_scale)))
    splash_img = _place_centered_rgba(mark, splash_w, splash_h, SIZE)
    splash_path = assets_dir / "splash-icon.png"
    splash_img.save(splash_path, format="PNG", optimize=True)

    # 5. Web favicon (64x64, opaque #121213)
    favicon_img = icon_img.resize((FAVICON_SIZE, FAVICON_SIZE), Image.Resampling.LANCZOS)
    favicon_path = assets_dir / "favicon.png"
    favicon_img.save(favicon_path, format="PNG", optimize=True)

    # Also update android-icon-background.png cleanly to #121213 in case anything inspects it
    bg_solid = Image.new("RGB", (SIZE, SIZE), BG_RGB)
    bg_solid.save(assets_dir / "android-icon-background.png", format="PNG", optimize=True)

    assert _corners_transparent(adaptive_fg), "adaptive foreground corners must be transparent"
    assert _corners_transparent(monochrome_img), "monochrome icon corners must be transparent"
    assert _corners_transparent(splash_img), "splash icon corners must be transparent"
    assert measured_radius <= ADAPTIVE_MAX_RADIUS_PX, f"Radius {measured_radius} > {ADAPTIVE_MAX_RADIUS_PX}"

    return {
        **extract_info,
        "adaptive_max_radius_px": measured_radius,
        "outputs": {
            "icon": {"path": str(icon_path), "size": list(icon_img.size), "mode": icon_img.mode},
            "android_foreground": {
                "path": str(adaptive_fg_path),
                "size": list(adaptive_fg.size),
                "mode": adaptive_fg.mode,
                "mark_size": [adapt_w, adapt_h],
                "corners_transparent": True,
            },
            "android_monochrome": {
                "path": str(monochrome_path),
                "size": list(monochrome_img.size),
                "mode": monochrome_img.mode,
                "corners_transparent": True,
            },
            "splash_icon": {
                "path": str(splash_path),
                "size": list(splash_img.size),
                "mode": splash_img.mode,
                "mark_size": [splash_w, splash_h],
                "corners_transparent": True,
            },
            "favicon": {"path": str(favicon_path), "size": list(favicon_img.size), "mode": favicon_img.mode},
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate centered Expo icon and splash PNGs.")
    parser.add_argument("--source", type=Path, default=Path("etl/raw/logo-source.png"))
    parser.add_argument("--assets-dir", type=Path, default=Path("assets"))
    args = parser.parse_args()

    summary = generate_all_icons(args.source, args.assets_dir)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
