"""Pack DAEDAL's CC0 .cube tables for the sRGB viewfinder. Pass both original ZIPs."""
from base64 import b64encode
from itertools import product
from math import floor
from pathlib import Path
import sys
from zipfile import ZipFile

profiles = ("Stock_250D", "Portrait_400", "Stock_500T", "Reversal_100",
            "Green_Forest", "Urban_Concrete", "Clean_Doc", "Nordic_Doc")
destination = Path(__file__).resolve().parents[1] / "src/assets/print-tables.b64"


def to_display(v):
    linear = v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4
    return linear ** (1 / 2.4)


def to_srgb(v):
    linear = max(0, min(1, v)) ** 2.4
    return 12.92 * linear if linear <= .0031308 else 1.055 * linear ** (1 / 2.4) - .055


def bake(text):
    lines = text.splitlines()
    size = int(next(line.split()[1] for line in lines if line.startswith("LUT_3D_SIZE")))
    rows = [tuple(map(float, line.split())) for line in lines if line[:1] in "0123456789-" and line.strip()]
    assert size == 33 and len(rows) == size ** 3
    table = bytearray()
    for g, b, r in product(range(17), repeat=3):
        coords = [to_display(c / 16) * (size - 1) for c in (r, g, b)]
        lo = [min(size - 2, floor(p)) for p in coords]
        frac = [p - i for p, i in zip(coords, lo)]
        rgb = [0., 0., 0.]
        for dr, dg, db in product(range(2), repeat=3):
            weight = ((frac[0] if dr else 1 - frac[0]) * (frac[1] if dg else 1 - frac[1])
                      * (frac[2] if db else 1 - frac[2]))
            entry = rows[(lo[0] + dr) + size * ((lo[1] + dg) + size * (lo[2] + db))]
            for c in range(3):
                rgb[c] += entry[c] * weight
        table.extend(round(to_srgb(v) * 255) for v in rgb)
        table.append(255)
    return table


if __name__ == "__main__":
    tables = {}
    for archive in sys.argv[1:]:
        with ZipFile(archive) as package:
            license_text = package.read(next(n for n in package.namelist() if n.endswith("/LICENSE.txt")))
            assert b"CC0 1.0" in license_text
            for name in profiles:
                member = next((n for n in package.namelist() if n.endswith("_" + name + ".cube")), None)
                if member:
                    tables[name] = bake(package.read(member).decode("utf-8-sig"))
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(b64encode(b"".join(tables[name] for name in profiles)) + b"\n")
