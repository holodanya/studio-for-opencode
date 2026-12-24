#!/usr/bin/env python3
"""
Zero-dependency icon generator for Studio for OpenCode.
Creates crisp dark-obsidian app icons:
  - assets/icon.png (512x512)
  - assets/tray.png (32x32)
  - assets/icon.ico (256x256 + 64x64 + 32x32 + 16x16 Windows ICO)
  - assets/icon.icns (macOS ICNS via `iconutil` when run on macOS)
"""
import math
import os
import shutil
import struct
import subprocess
import sys
import zlib

OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "assets"))
os.makedirs(OUT_DIR, exist_ok=True)


def write_png(path: str, width: int, height: int, rgba: bytes) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    rows = []
    stride = width * 4
    for y in range(height):
        rows.append(b"\x00" + rgba[y * stride : (y + 1) * stride])
    raw = b"".join(rows)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def dist_segment(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    c1 = vx * wx + vy * wy
    if c1 <= 0:
        return math.hypot(px - ax, py - ay)
    c2 = vx * vx + vy * vy
    if c2 <= c1:
        return math.hypot(px - bx, py - by)
    t = c1 / c2
    return math.hypot(px - (ax + t * vx), py - (ay + t * vy))


def render_icon(size: int) -> bytes:
    buf = bytearray(size * size * 4)
    # Rounded square SDF in normalized [-1, 1] space
    pad = 0.08
    half = 1.0 - pad
    radius = 0.42
    stroke_w = 0.105

    for y in range(size):
        ny = ((y + 0.5) / size) * 2.0 - 1.0
        for x in range(size):
            nx = ((x + 0.5) / size) * 2.0 - 1.0
            # Rounded box signed distance
            qx = abs(nx) - (half - radius)
            qy = abs(ny) - (half - radius)
            sd = math.hypot(max(qx, 0.0), max(qy, 0.0)) + min(max(qx, qy), 0.0) - radius

            aa = 2.0 / size
            alpha = max(0.0, min(1.0, (0.0 - sd) / aa + 0.5))
            if alpha <= 0.0:
                continue

            # Subtle obsidian graphite gradient background
            grad = max(0.0, min(1.0, (ny + 1.0) * 0.5))
            r = 18 + (11 - 18) * grad
            g = 22 + (13 - 22) * grad
            b = 34 + (19 - 34) * grad

            # Subtle inner blue glow near top-left
            glow = math.exp(-((nx + 0.35) ** 2 + (ny + 0.35) ** 2) * 1.6)
            r += 24 * glow
            g += 42 * glow
            b += 86 * glow

            # Crisp 1px-like inner rim border
            if -0.055 < sd < 0.0:
                rim = 1.0 - abs(sd + 0.025) / 0.03
                rim = max(0.0, min(1.0, rim))
                r = r * (1 - 0.55 * rim) + 64 * (0.55 * rim)
                g = g * (1 - 0.55 * rim) + 92 * (0.55 * rim)
                b = b * (1 - 0.55 * rim) + 148 * (0.55 * rim)

            # Glyph: chevron ">" and underscore "_"
            d1 = dist_segment(nx, ny, -0.44, -0.28, -0.04, 0.0)
            d2 = dist_segment(nx, ny, -0.44, 0.28, -0.04, 0.0)
            d_chev = min(d1, d2)
            d_bar = dist_segment(nx, ny, 0.08, 0.28, 0.48, 0.28)

            # Soft bloom behind glyph
            d_glyph = min(d_chev, d_bar)
            bloom = math.exp(-((d_glyph / 0.24) ** 2)) * 0.32
            r += 91 * bloom
            g += 140 * bloom
            b += 255 * bloom

            # Chevron solid fill (electric indigo-sky)
            chev_cov = max(0.0, min(1.0, (stroke_w - d_chev) / aa + 0.5))
            if chev_cov > 0:
                r = r * (1 - chev_cov) + 108 * chev_cov
                g = g * (1 - chev_cov) + 158 * chev_cov
                b = b * (1 - chev_cov) + 255 * chev_cov

            # Underscore fill (crisp ice-white)
            bar_cov = max(0.0, min(1.0, (stroke_w * 0.88 - d_bar) / aa + 0.5))
            if bar_cov > 0:
                r = r * (1 - bar_cov) + 235 * bar_cov
                g = g * (1 - bar_cov) + 242 * bar_cov
                b = b * (1 - bar_cov) + 255 * bar_cov

            idx = (y * size + x) * 4
            buf[idx] = max(0, min(255, int(r)))
            buf[idx + 1] = max(0, min(255, int(g)))
            buf[idx + 2] = max(0, min(255, int(b)))
            buf[idx + 3] = max(0, min(255, int(alpha * 255)))
    return bytes(buf)


def write_ico(path: str, png_entries: list[tuple[int, bytes]]) -> None:
    count = len(png_entries)
    header = struct.pack("<HHH", 0, 1, count)
    offset = 6 + count * 16
    dir_entries = []
    blobs = []
    for size, png_bytes in png_entries:
        w = 0 if size >= 256 else size
        h = 0 if size >= 256 else size
        dir_entries.append(struct.pack("<BBBBHHII", w, h, 0, 0, 1, 32, len(png_bytes), offset))
        blobs.append(png_bytes)
        offset += len(png_bytes)
    with open(path, "wb") as f:
        f.write(header + b"".join(dir_entries) + b"".join(blobs))


def write_icns(path: str, entries: list[tuple[bytes, bytes]]) -> None:
    chunks = []
    for ostype, png_bytes in entries:
        chunks.append(ostype + struct.pack(">I", len(png_bytes) + 8) + png_bytes)
    body = b"".join(chunks)
    with open(path, "wb") as f:
        f.write(b"icns" + struct.pack(">I", len(body) + 8) + body)


def render_png_bytes(size: int) -> bytes:
    rgba = render_icon(size)
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    rows = [b"\x00" + rgba[y * size * 4 : (y + 1) * size * 4] for y in range(size)]
    raw = b"".join(rows)
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def main() -> None:
    # Clean any stale iconset dir
    stale = os.path.join(OUT_DIR, "icon.iconset")
    if os.path.exists(stale):
        shutil.rmtree(stale)

    png_cache: dict[int, bytes] = {}
    for s in [16, 32, 48, 64, 128, 256, 512, 1024]:
        png_cache[s] = render_png_bytes(s)

    with open(os.path.join(OUT_DIR, "icon.png"), "wb") as f:
        f.write(png_cache[512])
    with open(os.path.join(OUT_DIR, "tray.png"), "wb") as f:
        f.write(png_cache[32])

    # Windows multi-resolution .ico
    write_ico(os.path.join(OUT_DIR, "icon.ico"), [(s, png_cache[s]) for s in [16, 32, 48, 64, 128, 256]])

    # macOS multi-resolution .icns (native PNG-backed Apple Icon Image format)
    write_icns(
        os.path.join(OUT_DIR, "icon.icns"),
        [
            (b"icp4", png_cache[16]),
            (b"icp5", png_cache[32]),
            (b"icp6", png_cache[64]),
            (b"ic07", png_cache[128]),
            (b"ic08", png_cache[256]),
            (b"ic09", png_cache[512]),
            (b"ic10", png_cache[1024]),
        ],
    )

    print("Generated Studio for OpenCode icons in", OUT_DIR)


if __name__ == "__main__":
    main()
