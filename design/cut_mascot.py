"""Cut Mikuro poses out of the two character sheets into transparent WebP files.

Usage: python design/cut_mascot.py   (run from the project root)
Background removal flood-fills the off-white sheet background from each crop's edges,
so white areas enclosed by outlines (the white cat's fur, shirts) are kept.
"""
from collections import deque
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "mikuro"

# (name, (left, top, right, bottom)) in sheet pixel coordinates (1536x1024).
# The full-body art overlaps the sheet lettering, so the standing "arms" pose stands in for it.
DARK = {
    "sheet": "design/mikuro-dark-sheet.webp",
    "background": (251, 249, 247),
    "seal": 0,
    "crops": {
        "smug": (895, 72, 1085, 270),
        "angry": (1120, 40, 1310, 270),
        "shocked": (1315, 40, 1530, 270),
        "proud": (880, 280, 1085, 495),
        "sleep": (1090, 295, 1300, 495),
        "laugh": (1305, 290, 1530, 495),
        "dizzy": (902, 500, 1090, 705),
        "confused": (1105, 505, 1305, 705),
        "cool": (1310, 495, 1530, 705),
        "arms": (548, 745, 700, 1012),
        "sit": (700, 785, 890, 1005),
        "lie": (900, 840, 1085, 1005),
        "laptop": (1085, 740, 1530, 1015),
    },
}
LIGHT = {
    "sheet": "design/mikuro-light-sheet.webp",
    "background": (253, 252, 250),
    # The white cat's fur touches the white sheet through small gaps in its outline:
    # grow the dark outline by this many pixels before flood-filling so the fill cannot leak in.
    "seal": 2,
    "crops": {
        "smug": (885, 62, 1085, 268),
        "angry": (1100, 40, 1305, 268),
        "shocked": (1310, 40, 1530, 268),
        "proud": (885, 270, 1090, 520),
        "laugh": (1095, 270, 1305, 520),
        "confused": (1310, 270, 1530, 520),
        "arms": (580, 430, 710, 785),
        "laptop": (930, 553, 1205, 745, 5),  # fifth value: wider seal for this crop
        "lie": (1210, 565, 1530, 745),
        "dizzy": (545, 800, 810, 1005),
        "sleep": (825, 805, 1145, 1005),
        "coins": (1145, 780, 1400, 1012),
    },
}


def background_mask(image, background, seal=0, tolerance=34):
    """True for pixels connected to the crop edge that are close to the sheet background."""
    width, height = image.size
    pixels = image.load()
    barrier = None
    if seal:
        dark = image.convert("L").point(lambda value: 255 if value < 150 else 0)
        barrier = dark.filter(ImageFilter.MaxFilter(seal * 2 + 1)).load()
    def is_bg(x, y):
        color = pixels[x, y]
        if barrier is not None and barrier[x, y]:
            return False
        return sum(abs(a - b) for a, b in zip(color[:3], background)) <= tolerance * 3 and min(color[:3]) > 200
    seen = bytearray(width * height)
    queue = deque()
    for x in range(width):
        queue.extend(((x, 0), (x, height - 1)))
    for y in range(height):
        queue.extend(((0, y), (width - 1, y)))
    while queue:
        x, y = queue.popleft()
        index = y * width + x
        if seen[index] or not is_bg(x, y):
            continue
        seen[index] = 1
        if x > 0: queue.append((x - 1, y))
        if x < width - 1: queue.append((x + 1, y))
        if y > 0: queue.append((x, y - 1))
        if y < height - 1: queue.append((x, y + 1))
    return seen


def cut(spec, box):
    seal = box[4] if len(box) > 4 else spec["seal"]
    crop = Image.open(ROOT / spec["sheet"]).convert("RGB").crop(box[:4])
    mask = background_mask(crop, spec["background"], seal)
    alpha = Image.new("L", crop.size, 255)
    alpha.putdata([0 if value else 255 for value in mask])
    # Soften the cut edge by a pixel so the outline does not look jagged.
    alpha = alpha.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(0.8))
    rgba = crop.convert("RGBA")
    rgba.putalpha(alpha)
    bbox = rgba.getbbox()
    return rgba.crop(bbox) if bbox else rgba


def main():
    for theme, spec in (("dark", DARK), ("light", LIGHT)):
        folder = OUT / theme
        folder.mkdir(parents=True, exist_ok=True)
        for name, box in spec["crops"].items():
            image = cut(spec, box)
            image.save(folder / f"{name}.webp", "WEBP", quality=90, method=6)
            print(theme, name, image.size)


if __name__ == "__main__":
    main()
