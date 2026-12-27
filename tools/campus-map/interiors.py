"""
Building interiors for the campus map: sprites for walls, floors and furniture, plus the room
templates that lay them out. Imported by generate.py, which owns the element catalogue and
the placement list.

Every interior is its own "area" (see the `areas` column): a small map with its own walkable
grid. Doors are placements with a target area/tile; stepping on one moves the player there.
"""
import math
import random

from PIL import Image, ImageDraw

T = 32
OUTLINE = (52, 44, 58)
WHITE = (250, 250, 246)
rng = random.Random(9)


def new(w_tiles, h_tiles, fill=(0, 0, 0, 0)):
    im = Image.new("RGBA", (w_tiles * T, h_tiles * T), fill)
    return im, ImageDraw.Draw(im)


def shade(c, k):
    return tuple(max(0, min(255, v + k)) for v in c[:3])


def speckle(d, box, base, amount=0.08, spread=8):
    x0, y0, x1, y1 = box
    for _ in range(int((x1 - x0) * (y1 - y0) * amount)):
        x = rng.randrange(x0, x1)
        y = rng.randrange(y0, y1)
        d.point((x, y), shade(base, rng.randint(-spread, spread)))


# --------------------------------------------------------------------------- floors

def floor_wood():
    im, d = new(1, 1, (196, 150, 96, 255))
    for row in range(4):
        y = row * 8
        d.line((0, y, 31, y), fill=(160, 116, 70))
        off = (row * 11) % 32
        d.line((off, y, off, y + 7), fill=(160, 116, 70))
        d.line((0, y + 4, 31, y + 4), fill=(206, 162, 108))
    speckle(d, (0, 0, 32, 32), (196, 150, 96), 0.05, 10)
    return im


def floor_tile(a=(226, 226, 220), b=(206, 208, 204)):
    """Checkerboard of 16 px ceramic tiles, each with a lit top-left edge, a shaded
    bottom-right edge and a little glaze speckle, separated by grout lines."""
    im, d = new(1, 1, a + (255,))
    for (x0, y0), c in (((0, 0), a), ((16, 0), b), ((0, 16), b), ((16, 16), a)):
        d.rectangle((x0, y0, x0 + 15, y0 + 15), fill=c)
        speckle(d, (x0 + 2, y0 + 2, x0 + 14, y0 + 14), c, 0.05, 5)
        d.line((x0 + 1, y0 + 1, x0 + 14, y0 + 1), fill=shade(c, 12))
        d.line((x0 + 1, y0 + 1, x0 + 1, y0 + 14), fill=shade(c, 12))
        d.line((x0 + 1, y0 + 15, x0 + 15, y0 + 15), fill=shade(c, -12))
        d.line((x0 + 15, y0 + 1, x0 + 15, y0 + 15), fill=shade(c, -12))
    grout = shade(b, -26)
    d.line((0, 0, 31, 0), fill=grout)
    d.line((0, 0, 0, 31), fill=grout)
    d.line((16, 0, 16, 31), fill=grout)
    d.line((0, 16, 31, 16), fill=grout)
    return im


def floor_carpet(c=(150, 48, 56)):
    im, d = new(1, 1, c + (255,))
    speckle(d, (0, 0, 32, 32), c, 0.25, 12)
    for x in range(0, 32, 8):
        d.point((x, 4), fill=shade(c, 30))
        d.point((x + 4, 12), fill=shade(c, 30))
    return im


def floor_concrete():
    im, d = new(1, 1, (176, 176, 170, 255))
    speckle(d, (0, 0, 32, 32), (176, 176, 170), 0.2, 9)
    d.line((0, 31, 31, 31), fill=(150, 150, 146))
    d.line((31, 0, 31, 31), fill=(150, 150, 146))
    return im


def floor_stage():
    im, d = new(1, 1, (112, 70, 44, 255))
    for y in range(0, 32, 8):
        d.line((0, y, 31, y), fill=(90, 54, 34))
    return im


def door_mat(kind):
    """Walk onto it to go through a door. 'in' lies outside a building, 'out' inside one."""
    im, d = new(1, 1)
    if kind == "in":
        d.rectangle((3, 8, 28, 29), fill=(120, 60, 50), outline=OUTLINE)
        d.rectangle((6, 11, 25, 26), fill=(160, 84, 70))
        for y in range(13, 26, 4):
            d.line((8, y, 23, y), fill=(140, 70, 60))
        d.polygon([(16, 12), (11, 18), (14, 18), (14, 24), (18, 24), (18, 18), (21, 18)], fill=(255, 228, 160))
    else:
        d.rectangle((2, 2, 29, 29), fill=(60, 140, 90), outline=OUTLINE)
        d.rectangle((5, 5, 26, 26), fill=(84, 176, 118))
        d.polygon([(16, 25), (10, 18), (14, 18), (14, 8), (18, 8), (18, 18), (22, 18)], fill=WHITE)
    return im


# --------------------------------------------------------------------------- walls

def wall_back(paint=(226, 222, 206)):
    """Back wall seen face-on: two tiles tall, plaster above a wooden dado."""
    im, d = new(1, 2)
    d.rectangle((0, 0, 31, 63), fill=paint)
    d.rectangle((0, 0, 31, 6), fill=shade(paint, -60))
    d.line((0, 7, 31, 7), fill=OUTLINE)
    d.rectangle((0, 44, 31, 63), fill=(150, 104, 66))
    d.line((0, 44, 31, 44), fill=(110, 72, 44))
    d.line((0, 47, 31, 47), fill=(180, 130, 86))
    for x in range(0, 32, 8):
        d.line((x, 48, x, 63), fill=(130, 88, 54))
    speckle(d, (0, 8, 32, 44), paint, 0.04, 6)
    return im


def wall_side():
    im, d = new(1, 1)
    d.rectangle((10, 0, 21, 31), fill=(190, 182, 164))
    d.rectangle((12, 0, 19, 31), fill=(214, 206, 188))
    d.line((10, 0, 10, 31), fill=OUTLINE)
    d.line((21, 0, 21, 31), fill=OUTLINE)
    return im


def wall_front():
    """Front wall seen from above (the room's bottom edge)."""
    im, d = new(1, 1)
    d.rectangle((0, 8, 31, 31), fill=(214, 206, 188))
    d.rectangle((0, 22, 31, 31), fill=(190, 182, 164))
    d.rectangle((0, 4, 31, 9), fill=(150, 104, 66))
    d.line((0, 4, 31, 4), fill=OUTLINE)
    d.line((0, 31, 31, 31), fill=OUTLINE)
    return im


# --------------------------------------------------------------------------- furniture

def desk():
    im, d = new(2, 1)
    d.rectangle((2, 24, 61, 30), fill=(0, 0, 0, 50))
    d.rectangle((2, 6, 61, 24), fill=(176, 126, 80), outline=OUTLINE)
    d.rectangle((4, 8, 59, 12), fill=(196, 146, 96))
    d.rectangle((5, 14, 20, 21), fill=WHITE, outline=(190, 190, 186))
    d.line((7, 16, 17, 16), fill=(120, 120, 130))
    d.line((7, 18, 14, 18), fill=(120, 120, 130))
    d.rectangle((44, 14, 56, 21), fill=(60, 60, 70), outline=OUTLINE)
    return im


def pc_desk():
    im, d = new(2, 1)
    d.rectangle((2, 24, 61, 30), fill=(0, 0, 0, 50))
    d.rectangle((2, 8, 61, 26), fill=(210, 210, 204), outline=OUTLINE)
    for x in (8, 38):
        d.rectangle((x, 2, x + 18, 16), fill=(40, 44, 52), outline=OUTLINE)
        d.rectangle((x + 2, 4, x + 16, 14), fill=(60, 140, 200))
        d.rectangle((x + 4, 6, x + 9, 7), fill=(200, 230, 255))
        d.rectangle((x + 7, 16, x + 11, 19), fill=(60, 60, 70))
        d.rectangle((x + 2, 20, x + 16, 23), fill=(90, 90, 100), outline=OUTLINE)
    return im


def chair(color=(70, 100, 170)):
    im, d = new(1, 1)
    d.ellipse((7, 24, 25, 30), fill=(0, 0, 0, 50))
    d.rectangle((8, 4, 23, 14), fill=color, outline=OUTLINE)
    d.rectangle((7, 14, 24, 23), fill=shade(color, 30), outline=OUTLINE)
    for x in (8, 22):
        d.rectangle((x, 23, x + 1, 28), fill=(50, 50, 56))
    return im


def seat_row():
    """Three auditorium seats."""
    im, d = new(3, 1)
    for i in range(3):
        x = i * 32 + 4
        d.rectangle((x, 24, x + 23, 29), fill=(0, 0, 0, 50))
        d.rectangle((x, 3, x + 23, 14), fill=(150, 40, 50), outline=OUTLINE)
        d.rectangle((x - 1, 14, x + 24, 23), fill=(178, 52, 62), outline=OUTLINE)
        d.line((x + 2, 16, x + 21, 16), fill=(130, 34, 44))
    return im


def bench_long():
    """Classroom bench with desk."""
    im, d = new(3, 1)
    d.rectangle((2, 25, 93, 30), fill=(0, 0, 0, 50))
    d.rectangle((2, 4, 93, 14), fill=(170, 118, 74), outline=OUTLINE)
    d.rectangle((4, 6, 91, 8), fill=(196, 146, 96))
    d.rectangle((3, 17, 92, 25), fill=(146, 98, 58), outline=OUTLINE)
    for x in (6, 48, 86):
        d.rectangle((x, 25, x + 2, 29), fill=(60, 60, 64))
    return im


def bookshelf():
    im, d = new(2, 2)
    d.rectangle((1, 2, 62, 62), fill=(120, 78, 46), outline=OUTLINE)
    colors = [(200, 60, 60), (60, 110, 200), (60, 160, 90), (230, 190, 60), (160, 80, 180), (240, 240, 230)]
    for row in range(3):
        y0 = 6 + row * 18
        d.rectangle((4, y0, 59, y0 + 14), fill=(80, 50, 30))
        x = 5
        while x < 57:
            w = rng.choice((3, 4, 5))
            h = rng.choice((10, 12, 13))
            d.rectangle((x, y0 + 14 - h, x + w, y0 + 13), fill=rng.choice(colors), outline=OUTLINE)
            x += w + 2
        d.line((3, y0 + 15, 60, y0 + 15), fill=(160, 112, 70))
    return im


def cupboard(color=(120, 128, 140)):
    im, d = new(1, 2)
    d.rectangle((2, 2, 29, 62), fill=color, outline=OUTLINE)
    d.line((16, 4, 16, 60), fill=OUTLINE)
    d.rectangle((12, 30, 13, 36), fill=(230, 230, 230))
    d.rectangle((18, 30, 19, 36), fill=(230, 230, 230))
    d.rectangle((4, 4, 27, 8), fill=shade(color, 30))
    return im


def bed(sheet=(90, 150, 210)):
    im, d = new(1, 2)
    d.rectangle((1, 2, 30, 62), fill=(150, 104, 66), outline=OUTLINE)
    d.rectangle((3, 4, 28, 12), fill=(140, 90, 56))
    d.rectangle((4, 6, 27, 16), fill=WHITE, outline=(200, 200, 196))
    d.rectangle((3, 18, 28, 58), fill=sheet, outline=shade(sheet, -50))
    d.rectangle((3, 18, 28, 24), fill=shade(sheet, 40))
    for y in range(30, 56, 8):
        d.line((5, y, 26, y), fill=shade(sheet, -20))
    return im


def hospital_bed():
    im = bed((236, 236, 240))
    d = ImageDraw.Draw(im)
    d.rectangle((12, 36, 19, 43), fill=(220, 50, 50))
    d.rectangle((14, 34, 17, 45), fill=(220, 50, 50))
    return im


def counter(w=3):
    im, d = new(w, 1)
    W = w * T
    d.rectangle((0, 26, W - 1, 31), fill=(0, 0, 0, 50))
    d.rectangle((0, 2, W - 1, 26), fill=(186, 140, 90), outline=OUTLINE)
    d.rectangle((1, 3, W - 2, 9), fill=(214, 170, 116))
    d.rectangle((0, 14, W - 1, 26), fill=(150, 104, 66))
    for x in range(10, W - 6, 22):
        d.rectangle((x, 16, x + 12, 24), fill=(130, 88, 54), outline=OUTLINE)
    return im


def table_round():
    im, d = new(2, 2)
    d.ellipse((6, 14, 57, 58), fill=(0, 0, 0, 50))
    d.ellipse((4, 6, 59, 50), fill=(196, 150, 96), outline=OUTLINE)
    d.ellipse((10, 10, 53, 44), fill=(214, 170, 116))
    d.rectangle((18, 20, 44, 34), fill=(230, 230, 60), outline=(200, 190, 40))
    d.ellipse((26, 22, 36, 32), fill=(240, 240, 236), outline=(180, 180, 176))
    return im


def canteen_table():
    im, d = new(3, 1)
    d.rectangle((2, 26, 93, 31), fill=(0, 0, 0, 50))
    d.rectangle((2, 4, 93, 26), fill=(226, 226, 220), outline=OUTLINE)
    d.rectangle((4, 6, 91, 10), fill=WHITE)
    for x in (12, 44, 72):
        d.ellipse((x, 12, x + 12, 22), fill=(240, 240, 236), outline=(180, 180, 176))
        d.ellipse((x + 3, 15, x + 9, 19), fill=(230, 170, 70))
    return im


def whiteboard(w=3):
    im, d = new(w, 1)
    W = w * T
    d.rectangle((2, 4, W - 3, 28), fill=(140, 140, 136), outline=OUTLINE)
    d.rectangle((5, 7, W - 6, 25), fill=WHITE)
    d.line((9, 11, 40, 11), fill=(40, 80, 200))
    d.line((9, 15, 58, 15), fill=(200, 40, 40))
    d.line((9, 19, 30, 19), fill=(40, 40, 40))
    d.rectangle((W // 2 - 6, 26, W // 2 + 6, 28), fill=(80, 80, 84))
    return im


def blackboard(w=3):
    im, d = new(w, 1)
    W = w * T
    d.rectangle((2, 4, W - 3, 28), fill=(120, 80, 50), outline=OUTLINE)
    d.rectangle((5, 7, W - 6, 25), fill=(34, 78, 54))
    d.line((9, 11, 40, 11), fill=(230, 230, 220))
    d.line((9, 15, 62, 15), fill=(230, 230, 220))
    d.line((9, 19, 36, 19), fill=(240, 230, 120))
    d.rectangle((W // 2 - 6, 26, W // 2 + 6, 28), fill=(220, 220, 210))
    return im


def window_in():
    im, d = new(1, 1)
    d.rectangle((4, 6, 27, 26), fill=(170, 210, 240), outline=OUTLINE)
    d.rectangle((6, 8, 25, 24), fill=(140, 190, 230))
    d.line((16, 6, 16, 26), fill=OUTLINE)
    d.line((4, 16, 27, 16), fill=OUTLINE)
    d.rectangle((8, 10, 11, 12), fill=(220, 240, 255))
    d.rectangle((2, 26, 29, 28), fill=(214, 206, 188), outline=OUTLINE)
    return im


def poster(color):
    im, d = new(1, 1)
    d.rectangle((6, 6, 25, 27), fill=color, outline=OUTLINE)
    d.rectangle((9, 9, 22, 16), fill=shade(color, 60))
    d.line((9, 20, 22, 20), fill=WHITE)
    d.line((9, 23, 18, 23), fill=WHITE)
    return im


def clock():
    im, d = new(1, 1)
    d.ellipse((7, 7, 25, 25), fill=WHITE, outline=OUTLINE, width=2)
    d.line((16, 16, 16, 10), fill=OUTLINE, width=2)
    d.line((16, 16, 20, 16), fill=OUTLINE)
    return im


def plant():
    im, d = new(1, 1)
    d.ellipse((8, 25, 24, 31), fill=(0, 0, 0, 50))
    d.rectangle((11, 20, 21, 29), fill=(176, 90, 60), outline=OUTLINE)
    for (x, y) in [(16, 10), (10, 14), (22, 14), (13, 6), (19, 6)]:
        d.ellipse((x - 5, y - 4, x + 5, y + 4), fill=(60, 150, 70), outline=(40, 110, 50))
    return im


def water_cooler():
    im, d = new(1, 1)
    d.rectangle((9, 14, 23, 30), fill=(200, 204, 210), outline=OUTLINE)
    d.rectangle((10, 2, 22, 14), fill=(150, 200, 240), outline=OUTLINE)
    d.rectangle((12, 4, 15, 9), fill=(220, 240, 255))
    d.rectangle((14, 17, 18, 20), fill=(60, 120, 200))
    return im


def podium():
    im, d = new(1, 1)
    d.rectangle((6, 4, 25, 30), fill=(120, 78, 46), outline=OUTLINE)
    d.rectangle((8, 6, 23, 10), fill=(160, 112, 70))
    d.rectangle((12, 14, 19, 20), fill=(60, 60, 70))
    return im


def lathe():
    im, d = new(2, 2)
    d.rectangle((2, 50, 61, 61), fill=(0, 0, 0, 50))
    d.rectangle((2, 20, 61, 56), fill=(70, 110, 90), outline=OUTLINE)
    d.rectangle((4, 22, 59, 28), fill=(90, 140, 112))
    d.rectangle((6, 8, 20, 22), fill=(110, 114, 120), outline=OUTLINE)
    d.rectangle((20, 12, 46, 18), fill=(190, 190, 186), outline=OUTLINE)
    d.rectangle((46, 6, 58, 22), fill=(110, 114, 120), outline=OUTLINE)
    d.ellipse((10, 34, 18, 42), fill=(220, 60, 50), outline=OUTLINE)
    d.ellipse((24, 34, 32, 42), fill=(60, 180, 90), outline=OUTLINE)
    for x in range(40, 58, 6):
        d.rectangle((x, 36, x + 2, 50), fill=(50, 80, 66))
    return im


def workbench():
    im, d = new(2, 1)
    d.rectangle((2, 24, 61, 30), fill=(0, 0, 0, 50))
    d.rectangle((2, 6, 61, 24), fill=(140, 104, 64), outline=OUTLINE)
    d.rectangle((4, 8, 59, 12), fill=(170, 130, 84))
    d.rectangle((8, 14, 14, 20), fill=(120, 124, 130), outline=OUTLINE)
    d.line((18, 15, 30, 15), fill=(200, 200, 196), width=2)
    d.rectangle((40, 13, 54, 21), fill=(200, 60, 50), outline=OUTLINE)
    return im


def lab_bench():
    im, d = new(3, 1)
    d.rectangle((2, 24, 93, 30), fill=(0, 0, 0, 50))
    d.rectangle((2, 6, 93, 24), fill=(60, 64, 70), outline=OUTLINE)
    d.rectangle((4, 8, 91, 11), fill=(90, 96, 104))
    for x in (12, 46, 70):
        d.rectangle((x, 12, x + 6, 20), fill=(190, 230, 250), outline=OUTLINE)
        d.rectangle((x + 1, 16, x + 5, 19), fill=rng.choice([(90, 200, 120), (230, 120, 80), (120, 120, 240)]))
    d.rectangle((26, 12, 40, 21), fill=(110, 114, 120), outline=OUTLINE)
    return im


def med_cabinet():
    im = cupboard((236, 236, 240))
    d = ImageDraw.Draw(im)
    d.rectangle((13, 10, 18, 21), fill=(220, 50, 50))
    d.rectangle((10, 13, 21, 18), fill=(220, 50, 50))
    return im


def sofa():
    im, d = new(2, 1)
    d.rectangle((2, 24, 61, 30), fill=(0, 0, 0, 50))
    d.rectangle((2, 4, 61, 14), fill=(90, 70, 130), outline=OUTLINE)
    d.rectangle((2, 14, 61, 26), fill=(118, 96, 160), outline=OUTLINE)
    d.line((31, 15, 31, 25), fill=(90, 70, 130))
    d.rectangle((2, 12, 8, 26), fill=(100, 80, 140), outline=OUTLINE)
    d.rectangle((55, 12, 61, 26), fill=(100, 80, 140), outline=OUTLINE)
    return im


def tv():
    im, d = new(2, 1)
    d.rectangle((6, 4, 57, 28), fill=(30, 30, 36), outline=OUTLINE)
    d.rectangle((9, 7, 54, 25), fill=(60, 120, 180))
    d.rectangle((12, 10, 30, 14), fill=(200, 230, 255))
    return im


def reception():
    im, d = new(3, 1)
    im2 = counter(3)
    im.alpha_composite(im2)
    d.rectangle((38, 4, 58, 11), fill=(30, 98, 72), outline=WHITE)
    d.rectangle((40, 6, 56, 7), fill=WHITE)
    return im


def rack():
    """Server / network rack."""
    im, d = new(1, 2)
    d.rectangle((3, 2, 28, 62), fill=(40, 44, 52), outline=OUTLINE)
    for y in range(6, 58, 7):
        d.rectangle((6, y, 25, y + 4), fill=(70, 76, 88))
        d.point((8, y + 2), fill=(80, 240, 120))
        d.point((11, y + 2), fill=(240, 180, 60))
    return im


def stairs():
    im, d = new(2, 2)
    d.rectangle((2, 2, 61, 61), fill=(160, 160, 154), outline=OUTLINE)
    for y in range(6, 60, 8):
        d.rectangle((4, y, 59, y + 5), fill=(200, 200, 194))
        d.line((4, y + 6, 59, y + 6), fill=(120, 120, 116))
    d.rectangle((2, 2, 4, 61), fill=(110, 72, 44))
    d.rectangle((59, 2, 61, 61), fill=(110, 72, 44))
    return im


def stair_mat(up):
    """One walkable tile of a staircase: lit treads with an arrow showing which way it goes."""
    im, d = new(1, 1, (150, 150, 146, 255))
    for y in range(0, 32, 8):
        d.rectangle((0, y, 31, y + 5), fill=(196, 196, 190))
        d.line((0, y + 6, 31, y + 6), fill=(112, 112, 108))
    d.rectangle((0, 0, 1, 31), fill=(110, 72, 44))
    d.rectangle((30, 0, 31, 31), fill=(110, 72, 44))
    c = (60, 140, 90) if up else (190, 110, 50)
    if up:
        d.polygon([(16, 6), (9, 15), (13, 15), (13, 25), (19, 25), (19, 15), (23, 15)], fill=c, outline=OUTLINE)
    else:
        d.polygon([(16, 26), (9, 17), (13, 17), (13, 7), (19, 7), (19, 17), (23, 17)], fill=c, outline=OUTLINE)
    return im


def locker():
    im, d = new(1, 1)
    d.rectangle((3, 2, 28, 30), fill=(80, 130, 180), outline=OUTLINE)
    d.line((16, 4, 16, 28), fill=OUTLINE)
    for x in (6, 19):
        d.rectangle((x, 6, x + 6, 8), fill=(60, 100, 150))
        d.rectangle((x, 10, x + 6, 12), fill=(60, 100, 150))
    return im


def dumbbells():
    im, d = new(2, 1)
    d.rectangle((2, 20, 61, 28), fill=(120, 80, 50), outline=OUTLINE)
    for x in (8, 28, 46):
        d.rectangle((x, 8, x + 12, 12), fill=(60, 60, 70), outline=OUTLINE)
        d.rectangle((x - 3, 5, x, 15), fill=(40, 40, 46), outline=OUTLINE)
        d.rectangle((x + 12, 5, x + 15, 15), fill=(40, 40, 46), outline=OUTLINE)
    return im


def cinema_screen(w=9, h=5):
    """Screen on the back wall, close to 16:9; watch parties play inside it (the web client lays
    the video over the inner rectangle: 8 px in from the sides and top, 14 px up from the bottom)."""
    im, d = new(w, h)
    W, H = w * T, h * T
    d.rectangle((0, 0, W - 1, H - 1), fill=(24, 22, 28), outline=OUTLINE)
    d.rectangle((4, 4, W - 5, H - 11), fill=(48, 46, 54))
    d.rectangle((8, 8, W - 9, H - 15), fill=(14, 16, 22))
    for x in range(0, W, 6):  # curtain fringe along the bottom
        d.rectangle((x, H - 9, x + 3, H - 1), fill=(150, 30, 40))
    d.rectangle((0, 0, 3, H - 1), fill=(150, 30, 40))
    d.rectangle((W - 4, 0, W - 1, H - 1), fill=(150, 30, 40))
    return im


def cinema_step():
    """Stepped carpet row in front of a row of seats: a lit nosing strip with aisle LEDs."""
    im, d = new(1, 1, (92, 22, 34, 255))
    speckle(d, (0, 0, 32, 32), (92, 22, 34), 0.18, 8)
    d.rectangle((0, 26, 31, 31), fill=(64, 14, 24))
    d.line((0, 26, 31, 26), fill=(150, 60, 70))
    for x in (6, 22):
        d.point((x, 29), fill=(255, 214, 120))
    return im


def exit_sign():
    im, d = new(1, 1)
    d.rectangle((2, 8, 29, 20), fill=(30, 140, 70), outline=OUTLINE)
    d.text((5, 9), "EXIT", fill=WHITE)
    return im


def wall_sconce():
    im, d = new(1, 1)
    d.polygon([(10, 12), (22, 12), (19, 22), (13, 22)], fill=(214, 170, 90), outline=OUTLINE)
    d.ellipse((12, 6, 20, 14), fill=(255, 226, 150))
    return im


def projection_window():
    """The projection booth's port in the back wall of the hall."""
    im, d = new(2, 1)
    d.rectangle((6, 6, 57, 25), fill=(30, 30, 36), outline=OUTLINE)
    d.rectangle((10, 10, 25, 21), fill=(250, 240, 200))
    d.rectangle((38, 10, 53, 21), fill=(60, 70, 90))
    return im


def popcorn_counter():
    im, d = new(4, 1)
    d.rectangle((0, 6, 127, 31), fill=(176, 40, 46), outline=OUTLINE)
    d.rectangle((2, 6, 125, 11), fill=(232, 210, 120))
    for x in (12, 40):
        d.rectangle((x, 0, x + 16, 10), fill=(250, 250, 240), outline=OUTLINE)
        for k in range(4):
            d.ellipse((x + 2 + k * 3, 0, x + 6 + k * 3, 4), fill=(250, 230, 150))
    d.rectangle((76, 0, 92, 10), fill=(80, 60, 50), outline=OUTLINE)  # drinks machine
    d.rectangle((100, 2, 118, 10), fill=(60, 140, 200), outline=OUTLINE)
    return im


def shop_front(colour, sign):
    """A mall shop: shutter frame, lit window display, coloured sign band."""
    im, d = new(3, 2)
    d.rectangle((0, 0, 95, 63), fill=(206, 206, 210), outline=OUTLINE)
    d.rectangle((0, 0, 95, 14), fill=colour)
    d.text((8, 2), sign, fill=WHITE)
    d.rectangle((6, 20, 89, 58), fill=(230, 238, 246), outline=OUTLINE)
    for x in (14, 40, 66):
        d.rectangle((x, 30, x + 14, 52), fill=shade(colour, 30), outline=OUTLINE)
    return im


def ticket_counter():
    im, d = new(4, 1)
    d.rectangle((0, 4, 127, 31), fill=(150, 104, 66), outline=OUTLINE)
    for x in (6, 38, 70, 102):
        d.rectangle((x, 0, x + 20, 12), fill=(150, 200, 230), outline=OUTLINE)
        d.rectangle((x + 4, 14, x + 16, 20), fill=(240, 236, 220))
    return im


def departure_board():
    im, d = new(4, 1)
    d.rectangle((0, 2, 127, 29), fill=(20, 20, 24), outline=OUTLINE)
    rows = ["12409 GONDWANA  2", "18237 CG EXPRES 4", "12069 JANSHATAB 1"]
    for k, t in enumerate(rows):
        d.text((4, 3 + k * 8), t, fill=(250, 190, 40))
    return im


def idol():
    """Goddess murti in the sanctum: red chunari, gold crown, marigold garland, oil lamps."""
    im, d = new(2, 2)
    d.rectangle((4, 34, 59, 62), fill=(200, 170, 120), outline=OUTLINE)  # pedestal
    d.rectangle((6, 36, 57, 40), fill=(226, 196, 140))
    d.polygon([(32, 6), (14, 30), (14, 40), (50, 40), (50, 30)], fill=(200, 30, 40), outline=OUTLINE)
    d.ellipse((24, 10, 40, 26), fill=(40, 30, 30), outline=OUTLINE)
    d.polygon([(22, 12), (32, 0), (42, 12)], fill=(240, 196, 60), outline=OUTLINE)
    for k in range(7):
        a = math.radians(200 + k * 23)
        d.ellipse((32 + math.cos(a) * 14 - 3, 28 + math.sin(a) * 10 - 3, 32 + math.cos(a) * 14 + 3, 28 + math.sin(a) * 10 + 3),
                  fill=(250, 150, 30))
    for x in (8, 52):
        d.ellipse((x - 3, 44, x + 3, 50), fill=(250, 220, 90), outline=OUTLINE)
    return im


def temple_bell():
    im, d = new(1, 1)
    d.line((16, 0, 16, 10), fill=OUTLINE, width=2)
    d.pieslice((6, 8, 26, 30), 180, 360, fill=(222, 178, 64), outline=OUTLINE)
    d.rectangle((6, 18, 26, 21), fill=(222, 178, 64), outline=OUTLINE)
    return im


def diya_row():
    im, d = new(2, 1)
    d.rectangle((2, 20, 61, 26), fill=(150, 104, 66), outline=OUTLINE)
    for x in range(8, 60, 10):
        d.ellipse((x - 4, 14, x + 4, 22), fill=(190, 110, 60), outline=OUTLINE)
        d.ellipse((x - 2, 6, x + 2, 14), fill=(255, 200, 60))
    return im


def railing():
    im, d = new(1, 1)
    d.rectangle((0, 12, 31, 15), fill=(196, 160, 60), outline=OUTLINE)
    d.rectangle((2, 15, 4, 31), fill=(150, 120, 50))
    d.rectangle((27, 15, 29, 31), fill=(150, 120, 50))
    return im


# --------------------------------------------------------------------------- catalogue

def wall_white():
    """The corridor's back wall: cream above, whitewashed below, a dark stone skirting."""
    im, d = new(1, 2)
    d.rectangle((0, 0, 31, 63), fill=(246, 242, 232))
    d.rectangle((0, 0, 31, 6), fill=(190, 186, 174))
    d.line((0, 7, 31, 7), fill=OUTLINE)
    d.rectangle((0, 8, 31, 40), fill=(238, 230, 200))
    d.rectangle((0, 57, 31, 63), fill=(96, 108, 106))
    return im


def floor_stone():
    """Dark grey stone slabs, a little uneven in colour."""
    im, d = new(1, 1, (112, 118, 120, 255))
    for x, y, c in ((0, 0, (106, 113, 116)), (16, 0, (120, 125, 126)), (0, 16, (118, 123, 124)), (16, 16, (108, 115, 119))):
        d.rectangle((x, y, x + 15, y + 15), fill=c)
        d.line((x, y + 15, x + 15, y + 15), fill=(92, 97, 100))
        d.line((x + 15, y, x + 15, y + 15), fill=(92, 97, 100))
    return im


def floor_court():
    """The courtyard's stone paving, open to the sky."""
    im, d = new(1, 1, (168, 164, 152, 255))
    for x0, y0, x1, y1, c in ((0, 0, 17, 10, (176, 172, 160)), (18, 0, 31, 13, (162, 158, 148)), (0, 11, 11, 31, (160, 157, 146)),
                              (12, 14, 31, 22, (174, 170, 158)), (12, 23, 31, 31, (166, 163, 152))):
        d.rectangle((x0, y0, x1, y1), fill=c, outline=(136, 133, 122))
    return im


def corridor_line():
    """The cream line painted along both sides of the corridor."""
    im, d = new(1, 1)
    d.rectangle((0, 14, 31, 17), fill=(222, 214, 192))
    return im


def emblem_wall():
    im, d = new(3, 2)
    d.rectangle((6, 6, 89, 60), fill=(240, 212, 198), outline=(176, 60, 48))
    cx, cy, red = 48, 32, (190, 52, 42)
    pts = []
    for i in range(48):
        a, k = i / 48 * math.tau, 23 if i % 4 < 2 else 19
        pts.append((cx + math.cos(a) * k, cy + math.sin(a) * k))
    d.line(pts + pts[:2], fill=red, width=2)
    d.line((37, 38, 59, 38, 41, 31, 37, 38), fill=red, width=1)
    d.line((48, 37, 48, 20), fill=red, width=2)
    d.rectangle((41, 43, 55, 45), fill=red)
    return im


def jali():
    """A window of cast lattice with daylight behind it."""
    im, d = new(2, 2)
    d.rectangle((3, 6, 60, 60), fill=(236, 234, 226), outline=(170, 168, 160))
    for r, y in enumerate(range(9, 56, 9)):
        for x in range(7 + (r % 2) * 5, 54, 10):
            d.polygon([(x + 3, y), (x + 6, y + 4), (x + 3, y + 8), (x, y + 4)], fill=(150, 200, 214))
    return im


def room_door():
    """A brown door in a dark frame under its board (row 0 is left for the board)."""
    im, d = new(2, 2)
    d.rectangle((12, 20, 51, 63), fill=(70, 60, 54))
    for x in (15, 33):
        d.rectangle((x, 23, x + 15, 63), fill=(140, 84, 50), outline=(96, 56, 34))
        d.rectangle((x + 3, 27, x + 12, 40), outline=(112, 66, 40))
        d.rectangle((x + 3, 45, x + 12, 59), outline=(112, 66, 40))
    d.rectangle((29, 42, 30, 47), fill=(214, 184, 96))
    d.rectangle((33, 42, 34, 47), fill=(214, 184, 96))
    return im


def extinguisher():
    im, d = new(1, 1)
    d.rectangle((12, 8, 20, 28), fill=(198, 40, 36), outline=OUTLINE)
    d.rectangle((14, 4, 18, 8), fill=(40, 40, 44))
    d.line((18, 6, 23, 10), fill=(40, 40, 44), width=2)
    d.rectangle((13, 14, 19, 19), fill=WHITE)
    return im


def pillar_red():
    im, d = new(1, 2)
    d.ellipse((4, 56, 28, 63), fill=(0, 0, 0, 50))
    d.rectangle((8, 0, 23, 60), fill=(158, 54, 56), outline=(110, 34, 38))
    d.line((11, 1, 11, 59), fill=(186, 84, 82))
    d.rectangle((8, 56, 23, 60), fill=(200, 196, 186), outline=(110, 34, 38))
    return im


def palm_pot():
    im, d = new(1, 2)
    d.ellipse((7, 57, 25, 63), fill=(0, 0, 0, 50))
    for a in range(200, 341, 20):
        dx, dy = math.cos(math.radians(a)), math.sin(math.radians(a))
        mid, tip = (16 + dx * 11, 46 + dy * 24), (16 + dx * 15, 46 + dy * 16)
        d.line(((16, 48), mid, tip), fill=(46, 116, 56), width=3)
        d.line(((16, 48), mid), fill=(86, 160, 76))
    d.polygon([(9, 46), (23, 46), (21, 61), (11, 61)], fill=(70, 150, 144), outline=(38, 96, 94))
    return im


def model_case():
    """The scale model of the college under glass."""
    im, d = new(2, 1)
    d.rectangle((3, 14, 60, 30), fill=(176, 116, 62), outline=(110, 68, 36))
    d.rectangle((4, 2, 59, 14), fill=(176, 206, 200), outline=(90, 100, 100))
    d.rectangle((7, 9, 56, 13), fill=(74, 122, 90))
    for x, w in ((10, 12), (25, 5), (33, 14), (50, 4)):
        d.rectangle((x, 6, x + w, 10), fill=(238, 234, 222), outline=(150, 146, 136))
    return im


def steel_bench():
    im, d = new(2, 1)
    for x in (3, 23, 43):
        d.rectangle((x, 6, x + 17, 17), fill=(176, 182, 188), outline=(90, 96, 102))
        d.rectangle((x, 18, x + 17, 23), fill=(204, 208, 212), outline=(90, 96, 102))
    d.line((6, 24, 6, 30), fill=(90, 96, 102), width=2)
    d.line((57, 24, 57, 30), fill=(90, 96, 102), width=2)
    return im


def catalogue(element):
    """Registers every interior element through generate.py's element() helper."""
    element("floor-wood", floor_wood(), "floor", False)
    element("floor-tile", floor_tile(), "floor", False)
    element("floor-tile-blue", floor_tile((214, 226, 236), (190, 206, 222)), "floor", False)
    element("floor-carpet", floor_carpet(), "floor", False)
    element("floor-carpet-green", floor_carpet((56, 120, 80)), "floor", False)
    element("floor-concrete", floor_concrete(), "floor", False)
    element("floor-stage", floor_stage(), "floor", False)
    element("door-in", door_mat("in"), "floor", False)
    element("door-out", door_mat("out"), "floor", False)
    element("stairs-up", stair_mat(True), "floor", False)
    element("stairs-down", stair_mat(False), "floor", False)

    element("in-wall-back", wall_back(), "wall", True)
    element("in-wall-back-blue", wall_back((206, 222, 232)), "wall", True)
    element("in-wall-back-pink", wall_back((236, 216, 214)), "wall", True)
    element("in-wall-back-grey", wall_back((200, 200, 196)), "wall", True)
    element("in-wall-side", wall_side(), "wall", True)
    element("in-wall-front", wall_front(), "wall", True)
    element("bookshelf", bookshelf(), "wall", True)
    element("cupboard", cupboard(), "wall", True)
    element("bed", bed(), "wall", True)
    element("bed-green", bed((110, 180, 120)), "wall", True)
    element("hospital-bed", hospital_bed(), "wall", True)
    element("counter", counter(), "wall", True)
    element("reception", reception(), "wall", True)
    element("lathe", lathe(), "wall", True)
    element("workbench", workbench(), "wall", True)
    element("lab-bench", lab_bench(), "wall", True)
    element("med-cabinet", med_cabinet(), "wall", True)
    element("rack", rack(), "wall", True)
    element("stairs", stairs(), "wall", True)
    element("locker", locker(), "wall", True)

    element("desk", desk(), "objects", True)
    element("pc-desk", pc_desk(), "objects", True)
    element("chair", chair(), "objects", True)
    element("chair-red", chair((170, 60, 60)), "objects", True)
    element("seat-row", seat_row(), "objects", True)
    element("bench-long", bench_long(), "objects", True)
    element("table-round", table_round(), "objects", True)
    element("canteen-table", canteen_table(), "objects", True)
    element("plant", plant(), "objects", True)
    element("water-cooler", water_cooler(), "objects", True)
    element("podium", podium(), "objects", True)
    element("sofa", sofa(), "objects", True)
    element("dumbbells", dumbbells(), "objects", True)

    element("whiteboard", whiteboard(), "topObjects", False)
    element("blackboard", blackboard(), "topObjects", False)
    element("window-in", window_in(), "topObjects", False)
    element("poster-blue", poster((60, 110, 200)), "topObjects", False)
    element("poster-red", poster((200, 60, 60)), "topObjects", False)
    element("poster-green", poster((40, 140, 90)), "topObjects", False)
    element("clock", clock(), "topObjects", False)
    element("tv", tv(), "topObjects", False)

    element("cinema-screen", cinema_screen(18, 9), "topObjects", False)
    element("floor-cinema", floor_carpet((92, 22, 34)), "floor", False)
    element("cinema-step", cinema_step(), "floor", False)
    element("exit-sign", exit_sign(), "topObjects", False)
    element("wall-sconce", wall_sconce(), "topObjects", False)
    element("projection-window", projection_window(), "topObjects", False)
    element("projector-screen", cinema_screen(5, 3), "topObjects", False)
    element("popcorn-counter", popcorn_counter(), "wall", True)
    element("shop-food", shop_front((200, 70, 50), "FOOD COURT"), "topObjects", False)
    element("shop-fashion", shop_front((150, 60, 160), "FASHION"), "topObjects", False)
    element("shop-games", shop_front((50, 120, 200), "GAME ZONE"), "topObjects", False)
    element("shop-books", shop_front((40, 140, 90), "BOOKS"), "topObjects", False)
    element("ticket-counter", ticket_counter(), "wall", True)
    element("departure-board", departure_board(), "topObjects", False)
    element("idol", idol(), "wall", True)
    element("temple-bell", temple_bell(), "topObjects", False)
    element("diya-row", diya_row(), "objects", True)
    element("railing", railing(), "objects", True)

    # the Main Building's hall and corridor, from a walk through it on video
    element("in-wall-back-white", wall_white(), "wall", True)
    element("floor-stone", floor_stone(), "floor", False)
    element("floor-court", floor_court(), "floor", False)
    element("corridor-line", corridor_line(), "floor", False)
    element("emblem-wall", emblem_wall(), "topObjects", False)
    element("jali", jali(), "topObjects", False)
    element("room-door", room_door(), "topObjects", False)
    element("extinguisher", extinguisher(), "topObjects", False)
    element("pillar-red", pillar_red(), "objects", True)
    element("palm-pot", palm_pot(), "objects", True)
    element("model-case", model_case(), "objects", True)
    element("steel-bench", steel_bench(), "objects", True)


# --------------------------------------------------------------------------- rooms

class Room:
    """
    One interior area. `put` places elements in it; the exit is the pair of tiles at the bottom that
    lead back outside (the spawn is just above them). The floor and walls are placed first, as a few
    big tiled elements rather than one per tile, to keep the number of placements down.
    """

    def __init__(self, area_id, name, w, h, floor="floor-tile", wall="in-wall-back", put=None, tiled=None, exit=True,
                 exit_x=None, windows=True):
        self.id = area_id
        self.name = name
        self.w, self.h = w, h
        self._put = put
        self.exit_x = w // 2 - 1 if exit_x is None else exit_x  # exit mats at exit_x and exit_x + 1 on the bottom row
        self.spawn = (self.exit_x, h - 2)
        self.put(tiled(floor, w, h), 0, 0)
        self.put(tiled(wall, w, 2), 0, 0)
        if exit:
            self.put(tiled("in-wall-front", self.exit_x, 1), 0, h - 1)
            self.put(tiled("in-wall-front", w - self.exit_x - 2, 1), self.exit_x + 2, h - 1)
        else:  # upper floors: a solid front wall, the only way out is the stairs
            self.put(tiled("in-wall-front", w, 1), 0, h - 1)
        self.put(tiled("in-wall-side", 1, h - 3), 0, 2)
        self.put(tiled("in-wall-side", 1, h - 3), w - 1, 2)
        if not windows:
            return
        # windows and a clock along the back wall
        for x in range(3, w - 3, 4):
            self.put("window-in", x, 0)
        self.put("clock", w - 2, 0)

    def put(self, key, x, y, to=None):
        self._put(key, x, y, self.id, to)

    def exits(self, to_area, to_x, to_y):
        for x in (self.exit_x, self.exit_x + 1):
            self.put("door-out", x, self.h - 1, (to_area, to_x, to_y))

    def area_def(self):
        return {"id": self.id, "name": self.name, "width": self.w, "height": self.h,
                "spawnX": self.spawn[0], "spawnY": self.spawn[1], "ground": "dark"}


# Room layout rules (checked by generate.py's validate()):
#   rows 0-1 are the back wall, so furniture starts at row 2; the bottom row is the front wall
#   with the exit in the middle, and the spawn is just above it, so keep rows h-3 and h-2 clear.
#   Seats need a free tile next to them; every walkable tile must be reachable from the spawn.

def classroom(r, board="blackboard"):
    """Rows of bench-desks facing a board, a teacher's desk, lockers at the back."""
    r.put(board, r.w // 2 - 1, 0)
    r.put("poster-blue", 1, 0)
    r.put("poster-green", r.w - 3, 0)
    r.put("desk", r.w // 2 - 1, 2)
    r.put("chair-red", r.w // 2 - 1, 3)
    for y in range(5, r.h - 3, 2):
        for x in range(2, r.w - 4, 4):
            r.put("bench-long", x, y)
    r.put("notice-board", r.w - 3, 2)
    r.put("locker", 1, 2)
    r.put("plant", 1, r.h - 2)
    r.put("water-cooler", r.w - 2, r.h - 2)


def computer_lab(r):
    r.put("whiteboard", r.w // 2 - 1, 0)
    r.put("poster-blue", 2, 0)
    r.put("rack", r.w - 2, 2)
    r.put("rack", r.w - 3, 2)
    r.put("notice-board", 1, 2)
    for y in range(4, r.h - 4, 3):
        for x in range(2, r.w - 3, 3):
            r.put("pc-desk", x, y)
            r.put("chair", x, y + 1)
    r.put("plant", 1, r.h - 2)
    r.put("water-cooler", r.w - 2, r.h - 2)


def dept(r):
    """A department: classroom on the left, computer lab on the right, lockers in between."""
    mid = r.w // 2
    r.put("blackboard", 2, 0)
    r.put("whiteboard", mid + 3, 0)
    r.put("desk", 2, 2)
    r.put("chair-red", 2, 3)
    r.put("notice-board", 6, 2)
    for y in range(5, r.h - 3, 2):
        for x in (1, 5):
            r.put("bench-long", x, y)
    for y in range(2, r.h - 3):
        if y % 3 == 2:
            r.put("locker", mid, y)
    for y in range(3, r.h - 4, 3):
        for x in range(mid + 2, r.w - 2, 3):
            r.put("pc-desk", x, y)
            r.put("chair", x, y + 1)
    r.put("rack", r.w - 2, 2)
    r.put("water-cooler", r.w - 2, r.h - 2)
    r.put("plant", 1, r.h - 2)


def library(r):
    r.put("poster-green", 1, 0)
    r.put("reception", 1, 2)
    for x in range(5, r.w - 2, 3):
        r.put("bookshelf", x, 2)
    for y in range(5, r.h - 4, 3):
        r.put("bookshelf", 1, y)
        r.put("bookshelf", r.w - 3, y)
        for x in range(5, r.w - 6, 4):
            r.put("desk", x, y)
            r.put("chair", x, y + 1)
            r.put("chair", x + 1, y + 1)
    r.put("notice-board", r.w - 4, r.h - 3)
    r.put("plant", 1, r.h - 2)
    r.put("water-cooler", r.w - 2, r.h - 2)


def hostel(r):
    """A hostel floor: rooms (bed + cupboard + desk) along the back, common room below."""
    n = (r.w - 2) // 4
    for i in range(n):
        x = 1 + i * 4
        r.put("bed" if i % 2 else "bed-green", x, 2)
        r.put("cupboard", x + 1, 2)
        r.put("desk", x + 2, 2)
        r.put("chair", x + 2, 3)
    r.put("poster-red", 2, 0)
    r.put("poster-blue", r.w - 4, 0)
    # common room: TV on the wall, sofas, a table and some weights
    y = r.h - 5
    r.put("tv", 1, y - 1)
    r.put("sofa", 1, y + 1)
    r.put("sofa", 4, y + 1)
    r.put("table-round", r.w - 6, y - 1)
    r.put("chair", r.w - 7, y)
    r.put("chair", r.w - 4, y)
    r.put("dumbbells", r.w - 3, y + 2)
    r.put("notice-board", r.w // 2 - 1, y - 1)
    r.put("water-cooler", 1, r.h - 2)
    r.put("plant", r.w - 2, r.h - 2)


def canteen(r):
    r.put("poster-red", 1, 0)
    r.put("poster-green", 5, 0)
    r.put("tv", r.w - 4, 0)
    r.put("counter", 1, 2)
    r.put("counter", 4, 2)
    r.put("water-cooler", r.w - 2, 2)
    for y in range(4, r.h - 4, 3):
        for x in range(1, r.w - 3, 5):
            r.put("canteen-table", x, y)
            r.put("chair-red", x, y + 1)
            r.put("chair-red", x + 2, y + 1)
    r.put("plant", r.w - 2, r.h - 2)


def admin(r):
    r.put("poster-blue", 1, 0)
    r.put("poster-green", r.w - 3, 0)
    r.put("reception", r.w // 2 - 1, 2)
    r.put("cupboard", 1, 2)
    r.put("cupboard", 2, 2)
    r.put("cupboard", r.w - 3, 2)
    r.put("cupboard", r.w - 2, 2)
    for y in range(5, r.h - 4, 3):
        for x in (1, r.w - 3):
            r.put("desk", x, y)
            r.put("chair", x, y + 1)
    r.put("table-round", r.w // 2 - 1, 5)
    r.put("sofa", r.w // 2 - 3, 8)
    r.put("sofa", r.w // 2 + 1, 8)
    r.put("notice-board", r.w // 2 - 1, r.h - 4)
    r.put("plant", 1, r.h - 2)
    r.put("plant", r.w - 2, r.h - 2)


def auditorium(r):
    # stage along the back wall, rows of seats facing it with a centre aisle
    for y in (2, 3):
        for x in range(1, r.w - 1):
            r.put("floor-stage", x, y)
    r.put("podium", r.w // 2, 2)
    r.put("projector-screen", r.w // 2 - 2, 0)
    r.put("poster-red", 2, 0)
    r.put("poster-blue", r.w - 3, 0)
    r.put("plant", 1, 3)
    r.put("plant", r.w - 2, 3)
    for y in range(5, r.h - 3, 2):
        for x in (1, 5, r.w - 8, r.w - 4):
            r.put("seat-row", x, y)


def workshop(r):
    r.put("whiteboard", 2, 0)
    r.put("poster-red", 6, 0)
    for x in range(1, r.w - 2, 3):
        r.put("lathe", x, 2)
    for y in range(6, r.h - 4, 3):
        for x in range(2, r.w - 3, 4):
            r.put("workbench", x, y)
    r.put("locker", 1, r.h - 4)
    r.put("notice-board", r.w - 3, r.h - 4)
    r.put("water-cooler", 1, r.h - 2)


def dispensary(r):
    r.put("poster-red", r.w // 2, 0)
    r.put("reception", 1, 2)
    r.put("med-cabinet", r.w - 2, 2)
    r.put("med-cabinet", r.w - 3, 2)
    for x in range(1, r.w - 2, 3):
        r.put("hospital-bed", x, 5)
    r.put("chair", 2, r.h - 3)
    r.put("chair", 4, r.h - 3)
    r.put("plant", r.w - 2, r.h - 2)
    r.put("water-cooler", r.w - 3, r.h - 2)


def cinema(r):
    """Full multiplex auditorium: a wall-to-wall screen above a low stage, a rail in front of it,
    rows of red seats in three blocks with two aisles, lit steps, exit signs and sconces on the
    walls, and the projection port in the back wall. Every seat row has a free row behind it."""
    sw = min(18, r.w - 4)
    sx = (r.w - sw) // 2
    r.put("cinema-screen", sx, 0)
    for x in range(1, r.w - 1):
        for y in range(2, 10):
            r.put("floor-stage", x, y)
        r.put("railing", x, 10)
    for x in (1, r.w - 2):
        r.put("exit-sign", x, 0)
    for x in range(3, sx - 1, 3):
        r.put("wall-sconce", x, 1)
        r.put("wall-sconce", r.w - 1 - x, 1)
    blocks = [(2, sx - 1), (sx + 1, sx + sw - 1), (sx + sw + 1, r.w - 2)]  # left, centre, right; aisles between
    for y in range(12, r.h - 3, 2):
        for x0, x1 in blocks:
            for x in range(x0, x1 - 2, 3):
                r.put("seat-row", x, y)
        for x in range(1, r.w - 1):
            r.put("cinema-step", x, y - 1)
    r.put("projection-window", r.w // 2 - 1, r.h - 1)


def mall(r):
    """Mall floor: shops along the back wall, a popcorn counter, food court tables."""
    shops = ["shop-food", "shop-fashion", "shop-games", "shop-books"]
    for k, x in enumerate(range(1, r.w - 3, 4)):
        r.put(shops[k % len(shops)], x, 0)
    r.put("popcorn-counter", 1, 3)
    for y in range(6, r.h - 4, 3):
        for x in range(2, r.w - 4, 5):
            r.put("table-round", x, y)
            r.put("chair-red", x - 1, y + 1)
            r.put("chair-red", x + 2, y + 1)
    r.put("plant", 1, r.h - 2)
    r.put("plant", r.w - 2, r.h - 2)


def station(r):
    """Waiting hall: ticket counters, departure board, rows of benches, a tea stall counter."""
    r.put("departure-board", r.w // 2 - 2, 0)
    r.put("ticket-counter", 1, 2)
    r.put("ticket-counter", 5, 2)
    r.put("counter", r.w - 4, 2)
    for y in range(5, r.h - 3, 2):
        for x in range(2, r.w - 4, 4):
            r.put("bench-long", x, y)
    r.put("water-cooler", r.w - 2, r.h - 2)
    r.put("notice-board", r.w - 4, r.h - 4)


def temple(r):
    """Garbhagriha: the goddess on the back wall, bells, lamps, a railing for the queue."""
    r.put("idol", r.w // 2 - 1, 2)
    for x in (r.w // 2 - 4, r.w // 2 + 3):
        r.put("temple-bell", x, 2)
        r.put("diya-row", x - 1, 4)
    for x in range(2, r.w - 2):
        if abs(x - r.w // 2) > 1:
            r.put("railing", x, 6)
    r.put("plant", 1, r.h - 2)
    r.put("plant", r.w - 2, r.h - 2)


HALL = 14        # the entrance hall's width
DOOR_EVERY = 5   # tiles of corridor for each door
CORRIDOR_H = 12  # wall 2, doormats 1, corridor 3, pillars 1, courtyard 4, front wall 1


def corridor_size(doors):
    return HALL + doors * DOOR_EVERY + 1, CORRIDOR_H


def corridor_door(i):
    """x of the i-th door along the corridor (2 wide)."""
    return HALL + i * DOOR_EVERY + 1


def corridor(r, doors, tiled):
    """The entrance hall (the college's emblem between lattice windows, the model of the campus, the
    stairs) and right of it a veranda with a row of doors, red pillars and palms along a courtyard."""
    mid, end = HALL // 2, r.w - 1
    r.put(tiled("floor-court", end - HALL, r.h - 8), HALL, 7)
    for y in (3, 5):
        r.put(tiled("corridor-line", end - 1, 1), 1, y)
    r.put("emblem-wall", mid - 2, 0)
    r.put("jali", mid - 4, 0)
    r.put("jali", mid + 1, 0)
    r.put("poster-blue", 1, 0)
    r.put("poster-red", 2, 0)
    r.put("model-case", mid - 1, 2)
    for x in (mid - 3, mid + 2):
        r.put("palm-pot", x, 1)
    r.put("notice-board", HALL - 3, 1)
    for y in (r.h - 5, r.h - 3):
        r.put("palm-pot", HALL - 1, y - 1)
    r.put("palm-pot", 1, r.h - 3)
    for i in range(doors):
        x = HALL + i * DOOR_EVERY
        r.put("pillar-red", x, 5)
        r.put("palm-pot", x + 2, 5)
        if i % 2:
            r.put("extinguisher", x, 1)
        elif x + 4 < end:
            r.put("steel-bench", x + 3, 2)
    r.put("pillar-red", end - 1, 5)


TEMPLATES = {
    "classroom": classroom,
    "cinema": cinema,
    "mall": mall,
    "station": station,
    "temple": temple,
    "lab": computer_lab,
    "dept": dept,
    "library": library,
    "hostel": hostel,
    "canteen": canteen,
    "admin": admin,
    "auditorium": auditorium,
    "workshop": workshop,
    "dispensary": dispensary,
}
