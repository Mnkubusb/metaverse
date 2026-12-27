"""Hand corrections to the OSM campus, checked against Esri World Imagery (z18, 2025).

OSM traces each building as one outline, so the generator used to draw buildings with
courtyards (the CS/IT block, Amarkantak hostel) as solid slabs, and it paved the tree-filled
quadrangles of the academic block. These tables fix that, and give every building the roof
colour it has from the air (the academic block is whitewashed, the older blocks and hostels
have dark roofs).
"""

# Roof style per building (sign name): a sandstone, b red tile, c dark grey, d white, e blue sheet.
ROOF = {
    "CS/IT Block": "c",
    "Canteen": "b",
    "Main Building": "d",
    "Visvesvaraya Hall": "d",
    "Electrical Dept": "d",
    "Civil Dept": "c",
    "Electronics Dept": "c",
    "CS/IT Annexe": "e",
    "Mechanical Dept": "d",
    "Workshop": "c",
    "Mining Dept": "d",
    "Amarkantak Hostel": "c",
    "SVNS Hostel": "b",
    "Panchsheel Hostel": "c",
    "Girls Hostel": "c",
}
DEFAULT_ROOF = "d"

# Open courtyards traced from the imagery: (north, west, south, east) in degrees.
COURTYARDS = {
    "CS/IT Block": [
        (22.137413, 82.1287347, 22.1372739, 82.1289761),
        (22.1370255, 82.1286543, 22.1368168, 82.1288152),
        (22.1370304, 82.1288796, 22.1368019, 82.1290834),
    ],
}

# Buildings that are a ring of rooms around one courtyard: wing depth in tiles (3 m each).
RING_DEPTH = {"Amarkantak Hostel": 3}

# Named campus areas that are planted quadrangles, not paving.
QUADS = {"Civil Ground", "Electrical Quad", "Outdoor Gym"}

# Storeys per building; interiors get one area per floor joined by a stairwell. Only the main
# academic buildings have upper floors: the CS/IT annexe with its tall grid front three, the rest
# of them two. Everything else (hostels, canteen, workshop) has rooms on the ground floor only.
FLOORS = {
    "CS/IT Annexe": 3,
    **{name: 2 for name in ("CS/IT Block", "Main Building", "Visvesvaraya Hall", "Electrical Dept", "Civil Dept",
                            "Electronics Dept", "Mechanical Dept", "Mining Dept")},
}

# Names for buildings in osm/extra-buildings.json (machine-traced outlines OSM doesn't have),
# keyed by Overture id. Outlines sharing a name are joined into one building.
EXTRA = {
    "d90295a7-e69b-4cfd-a22c-15b34e7c995a": "Girls Hostel",  # the long block on the east side
    "f4dbc7e9-e48d-4aa3-8588-a8bfa09231c8": "Girls Hostel",
}
EXTRA_ROOF = "c"  # the traced buildings are dark-roofed from the air

# Outlines in extra-buildings.json that are not buildings from the air.
NOT_BUILDINGS = {
    "53ce0520-ebd1-4305-bafa-f02456f6292d",  # the round paved spot in Shubhash Garden (TRACED draws it)
    "0fb378c1-72a4-4566-a976-98c94920dfa6",  # the shed by the bike parking, 4 m off; TRACED has it in place
    "2bc2c010-a2f6-43bd-bc7a-a97d3e85f189",  # bare ground across the road from SVNS Hostel
}

# What neither OSM nor the machine-traced data has, traced by hand from the imagery (z19):
# (lat, lon) corners. `sub="shelter"`: a sheet roof on posts, open all round.
# OSM's academic block lies 6.6 m north of the imagery while its roads and parking don't, so what
# belongs to those buildings (first two) is moved by as much and the rest is where the image has it.
TRACED = [
    {"what": "shed beside the CS/IT road", "sub": "shelter", "style": "e",
     "ring": [(22.13707, 82.129336), (22.137074, 82.12938), (22.136878, 82.129396), (22.136874, 82.12935)]},
    {"what": "blue annexe of Visvesvaraya Hall", "style": "e",
     "ring": [(22.136376, 82.130563), (22.136379, 82.130633), (22.136227, 82.130638), (22.136225, 82.130567)]},
    {"what": "dark shed south of the garden", "sub": "shelter", "style": "c",
     "ring": [(22.135932, 82.129629), (22.135938, 82.129811), (22.135893, 82.129814), (22.135886, 82.129629)]},
    {"what": "small shed by the bike parking", "sub": "shelter", "style": "e",
     "ring": [(22.135844, 82.129857), (22.13585, 82.129958), (22.135807, 82.129968), (22.135797, 82.129863)]},
    {"what": "shed at the edge of the ground", "sub": "shelter", "style": "e",
     "ring": [(22.135736, 82.129727), (22.135739, 82.129835), (22.135684, 82.129835), (22.135682, 82.129727)]},
    {"what": "long shed of the car park", "sub": "shelter", "style": "e",
     "ring": [(22.135879, 82.130182), (22.135886, 82.130224), (22.135679, 82.130343), (22.135662, 82.130298)]},
    {"what": "round paved spot in Shubhash Garden", "kind": "paver",
     "ring": [(22.136314 + 0.000045 * y, 82.129713 + 0.0000485 * x) for x, y in
              ((1, 0), (0.71, 0.71), (0, 1), (-0.71, 0.71), (-1, 0), (-0.71, -0.71), (0, -1), (0.71, -0.71))]},
    {"what": "path to it", "kind": "paver",
     "ring": [(22.136291, 82.129741), (22.136306, 82.129758), (22.136252, 82.129818), (22.136236, 82.129797)]},
]

# Roads OSM draws too straight or to one side: way id -> (index of a node, index of a later node,
# [(lat, lon), ...] to run through between the two).
COURSES = {
    882291961: (1, 2, [(22.13766, 82.129196), (22.1374, 82.129201), (22.137082, 82.129235),
                       (22.136874, 82.129268), (22.136726, 82.129305)]),  # bends round the shed by the CS/IT Block
    860103901: (13, 15, [(22.135448, 82.130387), (22.135559, 82.130309), (22.135702, 82.130205),
                         (22.135826, 82.130135)]),  # west of the car park's paving and shed
}

# ------------------------------------------------------------------ from pictures of the college
# Seen in videos people have put online (and on the scale model in the college's entrance hall).

# What a building looks like in 3D (apps/web/lib/world3d/looks.ts): `ledges` white with pairs of long
# red ledges, `porch` cream with red panels, a wide red porch and a domed tower, `grid` a tall concrete
# grid towards the garden and a chequered end wall, `worn` plain weathered plaster, `balconies`
# railed upper balconies, `fins` deep upright fins with green panels.
LOOK = {
    **{name: "ledges" for name in ("Main Building", "Electrical Dept", "Mechanical Dept", "Mining Dept")},
    "CS/IT Block": "porch",
    "CS/IT Annexe": "grid",
    "Electronics Dept": "worn",
    "Civil Dept": "worn",
    "SVNS Hostel": "worn",
    "Panchsheel Hostel": "balconies",
    "Amarkantak Hostel": "fins",
}

# Storeys to be seen from outside where there are more than have rooms (FLOORS).
SHOWS = {name: 2 for name in ("Panchsheel Hostel", "Amarkantak Hostel", "SVNS Hostel")}

# The college gate (lat, lon): where the road from the car park meets the public one, on the
# boundary wall. Two white pillars, an iron gate, and this board over it.
GATE = (22.135426, 82.130406)
GATE_BOARD = "शासकीय इंजीनियरिंग महाविद्यालय बिलासपुर"

# Doors that aren't in the middle of the longest south wall: (lat, lon) of the real one.
DOORS = {"CS/IT Block": (22.136666, 82.128874)}  # under the porch in the middle

# Ways in through a west wall, besides the door in a south wall (which INSIDE does away with).
FRONTS = {"Main Building": (22.136165, 82.13007)}  # the glass front at the corner by the garden

# The academic block has that one entrance: these joined buildings are entered from the corridor
# behind it, by doors in this order. (Boards and arrows to Electrical, Visvesvaraya Hall, Mechanical,
# Civil and the Workshop are seen along it; the rest are joined to it.) The CS/IT Block, the canteen
# and the hostels stand apart and keep their own doors.
INSIDE = {"Main Building": ["Electrical Dept", "Visvesvaraya Hall", "Mining Dept", "Mechanical Dept", "Civil Dept",
                            "Electronics Dept", "Workshop", "CS/IT Annexe"]}

# Fenced and hedged gardens, with the (lat, lon) of their gate.
HEDGED = {"Shubhash Garden": (22.136154, 82.13002)}  # across the road from the main entrance
GARDEN_BOARDS = {"Shubhash Garden": "सुभाष उद्यान"}  # over that gate
