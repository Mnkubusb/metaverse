"""Hand corrections to the OSM campus, checked against Esri World Imagery (z18, 2025).

OSM traces each building as one outline, so the generator used to draw buildings with
courtyards (the CS/IT block, Amarkantak hostel) as solid slabs, and it paved the tree-filled
quadrangles of the academic block. These tables fix that, and give every building the roof
colour it has from the air (the academic block is whitewashed, the older blocks and hostels
have dark roofs).
"""

# Roof style per building (sign name): a sandstone, b red tile, c dark grey, d white.
ROOF = {
    "CS/IT Block": "c",
    "Canteen": "b",
    "Main Building": "d",
    "Visvesvaraya Hall": "d",
    "Electrical Dept": "d",
    "Civil Dept": "c",
    "Electronics Dept": "c",
    "CS/IT Annexe": "d",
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
# academic building has upper floors: its CS/IT side three, the rest of it two. Everything
# else (hostels, canteen, workshop, the CS/IT annexe shed) is single-storey.
FLOORS = {
    "CS/IT Block": 3,
    **{name: 2 for name in ("Main Building", "Visvesvaraya Hall", "Electrical Dept", "Civil Dept",
                            "Electronics Dept", "Mechanical Dept", "Mining Dept")},
}

# Names for buildings in osm/extra-buildings.json (machine-traced outlines OSM doesn't have),
# keyed by Overture id. Outlines sharing a name are joined into one building.
EXTRA = {
    "d90295a7-e69b-4cfd-a22c-15b34e7c995a": "Girls Hostel",  # the long block on the east side
    "f4dbc7e9-e48d-4aa3-8588-a8bfa09231c8": "Girls Hostel",
}
EXTRA_ROOF = "c"  # the traced buildings are dark-roofed from the air
