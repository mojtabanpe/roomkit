#!/usr/bin/env python3
"""Build the PWA and Android launcher icons from the official master lockup.

Source: `brand/roomkit-logo.png` (the stacked mark + wordmark). Only the mark
(the top band) is used, the same cut as `tools/build-logo-assets.py`.

Outputs:
  apps/web/public/icons/icon-<size>.png           PWA "any" icons (transparent)
  apps/web/public/icons/maskable-<size>.png       PWA "maskable" icons (safe zone)
  apps/web/public/icons/apple-touch-icon.png      iOS home screen (opaque)
  native/roomkit/android/app/src/main/res/...       Android launcher + adaptive icon

Run from the repo root:  python3 tools/build-app-icons.py
"""

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "brand" / "roomkit-logo.png"
WEB = ROOT / "apps" / "web" / "public" / "icons"
ANDROID_RES = ROOT / "native" / "roomkit" / "android" / "app" / "src" / "main" / "res"

# Opaque backdrop for maskable / launcher icons: the site's light surface.
BACKGROUND = (250, 248, 255, 255)  # #faf8ff, matches <meta name="theme-color">
ALPHA_FLOOR = 8

PWA_SIZES = (48, 72, 96, 128, 144, 152, 192, 256, 384, 512)
MASKABLE_SIZES = (192, 512)
# Legacy launcher icon (48dp) and adaptive foreground (108dp) per density.
DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}


def mark() -> Image.Image:
    master = Image.open(SRC).convert("RGBA")
    alpha = master.getchannel("A")
    rows = [
        y
        for y in range(master.height)
        if alpha.crop((0, y, master.width, y + 1)).getextrema()[1] > ALPHA_FLOOR
    ]
    # The first run of inked rows is the mark; a transparent band follows it.
    end = rows[0]
    while end + 1 in rows:
        end += 1
    band = master.crop((0, rows[0], master.width, end + 1))
    return band.crop(band.getbbox())


def place(logo: Image.Image, size: int, fill: float, bg=None) -> Image.Image:
    """`logo` centred in a `size` square, its longer side `fill` of the square."""
    canvas = Image.new("RGBA", (size, size), bg or (0, 0, 0, 0))
    scale = size * fill / max(logo.size)
    scaled = logo.resize(
        (round(logo.width * scale), round(logo.height * scale)), Image.LANCZOS
    )
    canvas.alpha_composite(
        scaled, ((size - scaled.width) // 2, (size - scaled.height) // 2)
    )
    return canvas


def save(image: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, optimize=True)


def main() -> None:
    logo = mark()
    for size in PWA_SIZES:
        save(place(logo, size, 0.88), WEB / f"icon-{size}.png")
    # Maskable: everything inside the 80% safe circle (W3C), so ~0.6 of the side.
    for size in MASKABLE_SIZES:
        save(place(logo, size, 0.6, BACKGROUND), WEB / f"maskable-{size}.png")
    save(place(logo, 180, 0.76, BACKGROUND).convert("RGB"), WEB / "apple-touch-icon.png")

    if ANDROID_RES.parent.exists():
        for name, factor in DENSITIES.items():
            legacy = round(48 * factor)
            save(
                place(logo, legacy, 0.72, BACKGROUND),
                ANDROID_RES / f"mipmap-{name}" / "ic_launcher.png",
            )
            # Adaptive foreground: 108dp canvas, logo kept inside the 66dp safe zone.
            fg = round(108 * factor)
            save(
                place(logo, fg, 0.56),
                ANDROID_RES / f"mipmap-{name}" / "ic_launcher_foreground.png",
            )
            # Splash logo (launch_background.xml centres it at its own size).
            save(
                place(logo, round(96 * factor), 1.0),
                ANDROID_RES / f"drawable-{name}" / "splash_logo.png",
            )

    print(f"icons written to {WEB.relative_to(ROOT)}"
          + (f" and {ANDROID_RES.relative_to(ROOT)}" if ANDROID_RES.parent.exists() else ""))


if __name__ == "__main__":
    main()
