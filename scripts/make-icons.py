#!/usr/bin/env python3
"""Draws the extension icons (16, 48, 128 px) into src/icons/. Needs cairocffi."""
import math
import pathlib

import cairocffi as cairo

OUT = pathlib.Path(__file__).resolve().parent.parent / "src" / "icons"
OUT.mkdir(parents=True, exist_ok=True)


def rounded(ctx, x, y, w, h, r):
    ctx.new_sub_path()
    ctx.arc(x + w - r, y + r, r, -math.pi / 2, 0)
    ctx.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    ctx.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
    ctx.arc(x + r, y + r, r, math.pi, 3 * math.pi / 2)
    ctx.close_path()


for size in (16, 48, 128):
    surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size)
    ctx = cairo.Context(surface)
    ctx.scale(size / 128, size / 128)

    # Background tile.
    rounded(ctx, 6, 6, 116, 116, 26)
    ctx.set_source_rgb(0.31, 0.32, 0.70)
    ctx.fill()

    # Three transcript lines.
    ctx.set_source_rgb(1, 1, 1)
    for y, width in ((34, 76), (56, 56), (78, 68)):
        rounded(ctx, 26, y, width, 12, 6)
        ctx.fill()

    # A small arrow that points down: export.
    ctx.set_line_width(10)
    ctx.set_line_cap(cairo.LINE_CAP_ROUND)
    ctx.set_line_join(cairo.LINE_JOIN_ROUND)
    ctx.move_to(96, 62)
    ctx.line_to(96, 100)
    ctx.move_to(82, 88)
    ctx.line_to(96, 102)
    ctx.line_to(110, 88)
    ctx.set_source_rgb(1.0, 0.82, 0.30)
    ctx.stroke()

    surface.write_to_png(str(OUT / f"{size}.png"))
    print(f"wrote {OUT / f'{size}.png'}")
