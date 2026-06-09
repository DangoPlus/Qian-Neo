from pathlib import Path
import subprocess

from PIL import Image, ImageDraw


ROOT = Path(__file__).resolve().parents[1]
ICON_DIR = ROOT / "build" / "icons"
ICONSET_DIR = ICON_DIR / "icon.iconset"


def rounded_rectangle_mask(size: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def make_icon(size: int) -> Image.Image:
    scale = size / 1024
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    mask = rounded_rectangle_mask(size, int(168 * scale))
    bg = Image.new("RGBA", (size, size), "#17131f")
    bg_draw = ImageDraw.Draw(bg)
    for y in range(size):
        blend = y / max(size - 1, 1)
        red = int(31 + 26 * blend)
        green = int(24 + 16 * blend)
        blue = int(50 + 30 * blend)
        bg_draw.line((0, y, size, y), fill=(red, green, blue, 255))
    image.paste(bg, (0, 0), mask)

    draw.rounded_rectangle(
        (int(96 * scale), int(108 * scale), int(928 * scale), int(916 * scale)),
        radius=int(126 * scale),
        outline=(186, 151, 255, 150),
        width=max(2, int(18 * scale)),
    )
    draw.ellipse(
        (int(218 * scale), int(208 * scale), int(806 * scale), int(796 * scale)),
        fill=(137, 99, 255, 255),
        outline=(214, 236, 255, 92),
        width=max(2, int(14 * scale)),
    )
    draw.ellipse(
        (int(348 * scale), int(338 * scale), int(676 * scale), int(666 * scale)),
        fill=(34, 29, 44, 255),
        outline=(66, 229, 211, 210),
        width=max(2, int(18 * scale)),
    )
    draw.ellipse(
        (int(454 * scale), int(444 * scale), int(570 * scale), int(560 * scale)),
        fill=(66, 229, 211, 255),
    )

    draw.rounded_rectangle(
        (int(620 * scale), int(154 * scale), int(702 * scale), int(590 * scale)),
        radius=int(34 * scale),
        fill=(250, 250, 255, 255),
    )
    draw.polygon(
        [
            (int(694 * scale), int(154 * scale)),
            (int(822 * scale), int(210 * scale)),
            (int(822 * scale), int(288 * scale)),
            (int(694 * scale), int(238 * scale)),
        ],
        fill=(250, 250, 255, 255),
    )
    draw.ellipse(
        (int(492 * scale), int(548 * scale), int(704 * scale), int(760 * scale)),
        fill=(250, 250, 255, 255),
    )

    draw.arc(
        (int(258 * scale), int(252 * scale), int(764 * scale), int(758 * scale)),
        start=205,
        end=330,
        fill=(66, 229, 211, 160),
        width=max(2, int(22 * scale)),
    )

    return image


def main() -> None:
    ICON_DIR.mkdir(parents=True, exist_ok=True)
    ICONSET_DIR.mkdir(parents=True, exist_ok=True)

    sizes = {
        "icon_16x16.png": 16,
        "icon_16x16@2x.png": 32,
        "icon_32x32.png": 32,
        "icon_32x32@2x.png": 64,
        "icon_128x128.png": 128,
        "icon_128x128@2x.png": 256,
        "icon_256x256.png": 256,
        "icon_256x256@2x.png": 512,
        "icon_512x512.png": 512,
        "icon_512x512@2x.png": 1024,
    }

    for name, size in sizes.items():
        make_icon(size).save(ICONSET_DIR / name)

    make_icon(1024).save(ICON_DIR / "1024x1024.png")
    make_icon(512).save(ICON_DIR / "512x512.png")
    make_icon(256).save(ICON_DIR / "256x256.png")
    make_icon(48).save(ICON_DIR / "48x48.png")
    make_icon(32).save(ICON_DIR / "32x32.png")
    make_icon(16).save(ICON_DIR / "16x16.png")
    make_icon(256).save(
        ICON_DIR / "icon.ico",
        sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    subprocess.run(["iconutil", "-c", "icns", str(ICONSET_DIR), "-o", str(ICON_DIR / "icon.icns")], check=True)


if __name__ == "__main__":
    main()
