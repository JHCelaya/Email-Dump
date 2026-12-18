"""Draws EmailDump's placeholder icon at the sizes Chrome uses.

    python3 scripts/make_icons.py      (needs: pip install cairocffi)

An orange rounded square with a white envelope, plus a down arrow at the
larger sizes ("dump"). The 128 px store icon keeps 16 px of clear space on
each side, as the Chrome Web Store image guidelines ask. Swap these PNGs
for a real icon any time; the file names are what manifest.json uses.
"""
import math
import os
import cairocffi as cairo

ACCENT = (0xD9 / 255, 0x48 / 255, 0x0F / 255)
WHITE = (1, 1, 1)
OUT = os.path.join(os.path.dirname(__file__), '..', 'icons')


def rounded_rect(ctx, x, y, w, h, r):
    ctx.new_sub_path()
    ctx.arc(x + w - r, y + r, r, -math.pi / 2, 0)
    ctx.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    ctx.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
    ctx.arc(x + r, y + r, r, math.pi, 3 * math.pi / 2)
    ctx.close_path()


def draw(size):
    surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size)
    ctx = cairo.Context(surface)

    pad = 16 if size == 128 else max(1, round(size / 16))
    a = size - 2 * pad  # artwork square
    x0 = y0 = pad

    # Background tile
    rounded_rect(ctx, x0, y0, a, a, a * 0.22)
    ctx.set_source_rgb(*ACCENT)
    ctx.fill()

    with_arrow = size >= 48
    ew, eh = a * 0.64, a * 0.44
    ex = x0 + (a - ew) / 2
    ey = y0 + a * (0.20 if with_arrow else 0.28)

    # Envelope body
    rounded_rect(ctx, ex, ey, ew, eh, max(1, a * 0.05))
    ctx.set_source_rgb(*WHITE)
    ctx.fill()

    # Envelope flap: an orange V
    ctx.set_source_rgb(*ACCENT)
    ctx.set_line_width(max(1.2, a * 0.055))
    ctx.set_line_join(cairo.LINE_JOIN_ROUND)
    ctx.set_line_cap(cairo.LINE_CAP_ROUND)
    inset = ew * 0.08
    ctx.move_to(ex + inset, ey + eh * 0.16)
    ctx.line_to(ex + ew / 2, ey + eh * 0.58)
    ctx.line_to(ex + ew - inset, ey + eh * 0.16)
    ctx.stroke()

    if with_arrow:
        # Down arrow under the envelope
        cx = x0 + a / 2
        top = ey + eh + a * 0.07
        tip = y0 + a * 0.88
        ctx.set_source_rgb(*WHITE)
        ctx.set_line_width(a * 0.075)
        ctx.move_to(cx, top)
        ctx.line_to(cx, tip - a * 0.02)
        ctx.stroke()
        head = a * 0.12
        ctx.move_to(cx - head, tip - head)
        ctx.line_to(cx, tip)
        ctx.line_to(cx + head, tip - head)
        ctx.stroke()

    path = os.path.join(OUT, f'icon-{size}.png')
    surface.write_to_png(path)
    return path


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for s in (16, 32, 48, 128):
        print('wrote', os.path.relpath(draw(s)))
