import * as THREE from 'three';
import type { BuiltBuilding } from './buildings';
import { emblemTexture } from './fronts';
import { MeshBuilder, hash2 } from './geometry';
import { Materials } from './materials';
import type { BuiltWorld } from './scene';
import { signTexture } from './signs';
import type { PlacedElement } from './types';

const ROW = 1.2;          // a tile row of wall art is this tall on the wall
const WALL_H = 2.5;

export interface BuiltInterior extends BuiltWorld {
  /** corners of each watch-party screen's picture, for laying the video over it */
  screens: Map<string, THREE.Vector3[]>;
  /** corners of every computer monitor's picture: a shared screen shows on all of them too */
  monitors: THREE.Vector3[][];
  /** part of it is a courtyard, under the sky */
  open: boolean;
}

const FLOORS: Record<string, { colour: string; grout: string; gloss: number } | { tex: string; tint: number }> = {
  tile: { colour: '#ddd8cb', grout: '#b9b3a4', gloss: 0.32 },
  'tile-blue': { colour: '#c9d9e6', grout: '#a7bccb', gloss: 0.3 },
  concrete: { tex: 'concrete', tint: 0xb9b7b0 },
  stone: { colour: '#747b7d', grout: '#5a6063', gloss: 0.38 },
  court: { colour: '#b9b4a4', grout: '#8d8878', gloss: 0.95 },
  wood: { tex: 'wood', tint: 0xf2c896 },
  carpet: { tex: 'plaster2', tint: 0x7c3038 },
  cinema: { tex: 'plaster2', tint: 0x4a1f27 },
};
const WALL_TINT: Record<string, number> = { blue: 0xd3e2ee, pink: 0xf1d9d6, grey: 0xd2d3d4, white: 0xfffae6 };

const tileTextures = new Map<string, THREE.CanvasTexture>();
/** Frees the GPU copies of the floor-tile textures (they upload again when next drawn). */
export const releaseTileTextures = () => tileTextures.forEach((t) => t.dispose());
/** Vitrified floor tiles: four to a map tile, each a slightly different shade, thin grout lines. */
function tileTexture(colour: string, grout: string) {
  const key = colour + grout;
  let t = tileTextures.get(key);
  if (t) return t;
  const n = 4, cell = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n * cell;
  const g = c.getContext('2d')!;
  g.fillStyle = grout;
  g.fillRect(0, 0, c.width, c.height);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    g.fillStyle = colour;
    g.fillRect(x * cell + 2, y * cell + 2, cell - 4, cell - 4);
    g.fillStyle = `rgba(${hash2(x, y, 3) < 0.5 ? '255,255,255' : '0,0,0'},${0.03 + hash2(x, y, 5) * 0.06})`;
    g.fillRect(x * cell + 2, y * cell + 2, cell - 4, cell - 4);
    for (let k = 0; k < 26; k++) { // speckle
      g.fillStyle = `rgba(90,80,70,${0.05 + hash2(k, x * 7 + y, 9) * 0.1})`;
      g.fillRect(x * cell + 4 + hash2(k, x + y * 5, 11) * (cell - 10), y * cell + 4 + hash2(k, x * 3 + y, 13) * (cell - 10), 2, 2);
    }
  }
  t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  tileTextures.set(key, t);
  return t;
}

/** A room, rebuilt in 3D from the same placements the 2D view draws. */
export function buildInterior(width: number, height: number, elements: PlacedElement[], mats: Materials): BuiltInterior {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const screens = new Map<string, THREE.Vector3[]>();
  const monitors: THREE.Vector3[][] = [];
  const loader = new THREE.TextureLoader();
  const sprites = new Map<string, THREE.Texture>();
  const sprite = (img: string) => {
    let t = sprites.get(img);
    if (!t) {
      t = loader.load(img);
      t.colorSpace = THREE.SRGBColorSpace;
      t.magFilter = THREE.NearestFilter;
      sprites.set(img, t);
      disposables.push(t);
    }
    return t;
  };
  const mesh = (geo: THREE.BufferGeometry, m: THREE.Material, cast = true) => {
    const o = new THREE.Mesh(geo, m);
    o.castShadow = cast;
    o.receiveShadow = true;
    group.add(o);
    disposables.push(geo);
    return o;
  };
  /** An upright picture (the element's own art) on a plane facing south. */
  const picture = (img: string, x0: number, x1: number, y0: number, y1: number, z: number, lit = 0) => {
    const m = new THREE.MeshStandardMaterial({ map: sprite(img), alphaTest: 0.5, roughness: 0.7, side: THREE.DoubleSide, emissive: lit ? 0xffffff : 0x000000, emissiveMap: lit ? sprite(img) : null, emissiveIntensity: lit });
    disposables.push(m);
    const o = mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), m, false);
    o.position.set((x0 + x1) / 2, (y0 + y1) / 2, z);
    return o;
  };
  /** The element's art laid flat on the floor (door mats, stair markings, the stage). */
  const decal = (img: string, e: PlacedElement, y = 0.012) => {
    const m = new THREE.MeshStandardMaterial({ map: sprite(img), roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    disposables.push(m);
    const geo = new THREE.PlaneGeometry(e.w, e.h);
    geo.rotateX(-Math.PI / 2);
    const o = mesh(geo, m, false);
    o.position.set(e.x + e.w / 2, y, e.y + e.h / 2);
  };

  const wood = new MeshBuilder(), woodDark = new MeshBuilder(), metal = new MeshBuilder(), white = new MeshBuilder(), dark = new MeshBuilder();
  const blue = new MeshBuilder(), red = new MeshBuilder(), purple = new MeshBuilder(), green = new MeshBuilder(), screenGlow = new MeshBuilder();
  const steel = new MeshBuilder(), terracotta = new MeshBuilder(), sky = new MeshBuilder(), linen = new MeshBuilder(), bedGreen = new MeshBuilder();
  const wallBuilders = new Map<number, MeshBuilder>(), dado = new Map<number, MeshBuilder>(), skirting = new MeshBuilder(), kerb = new MeshBuilder();
  const wallOf = (map: Map<number, MeshBuilder>, c: number) => { let b = map.get(c); if (!b) { b = new MeshBuilder(); map.set(c, b); } return b; };

  // the back wall's face: wall art is hung relative to it
  const back = elements.find((e) => e.kind.startsWith('in-wall-back'));
  const wallZ = back ? back.y + back.h : 2;
  const tallest = Math.max(0, ...elements.filter((e) => e.layer === 'topObjects' && e.y + e.h > wallZ).map((e) => 0.45 + e.h * 0.62 + 0.35));
  const wallH = Math.max(WALL_H, tallest);
  const wallTint = WALL_TINT[back?.kind.split('-')[3] ?? ''] ?? 0xece3cf;
  const whitewashed = !!back?.kind.startsWith('in-wall-back-white');
  const dadoTint = whitewashed ? 0xffffff : new THREE.Color(wallTint).multiplyScalar(0.72).getHex();
  const court = elements.find((e) => e.kind.startsWith('floor-court')) ?? null;
  const maroon = new MeshBuilder(), fronds = new MeshBuilder(), teal = new MeshBuilder(), cream = new MeshBuilder(), plaster = new MeshBuilder();
  const maroonPaint = mats.surface('plaster', { tint: 0xc4494e, roughness: 0.8, normalScale: 0.5 }), limewash = mats.surface('plaster', { tint: 0xf0d9cc, roughness: 0.9, normalScale: 0.5 });
  const pillars: BuiltBuilding[] = [];
  const leaves: [number, number, number][] = [];
  const tallThings = new MeshBuilder(); // shelves and cupboards: unseen copies the camera treats as walls
  // staircases: the tiles that lead up, and the ones that lead down, each as one block
  const leadsTo = (x: number) => elements.find((e) => e.kind === 'door-in' && e.x === x && e.y === wallZ)?.label;
  const block = (kind: string) => {
    const tiles = elements.filter((e) => e.kind === kind);
    return tiles.length ? { x0: Math.min(...tiles.map((t) => t.x)), x1: Math.max(...tiles.map((t) => t.x + 1)), z0: Math.min(...tiles.map((t) => t.y)), z1: Math.max(...tiles.map((t) => t.y + 1)) } : null;
  };
  const up = block('stairs-up'), down = block('stairs-down');
  const STEP_RUN = 0.2, STEP_RISE = 0.125;

  for (const e of elements) {
    const k = e.kind;
    const x0 = e.x, x1 = e.x + e.w, zc = e.y + e.h - 0.5, cx = e.x + e.w / 2;
    if (k.startsWith('floor-') && e.w > 1) {
      const kind = k.replace(/^floor-/, '').replace(/-\d+x\d+$/, '');
      const spec = FLOORS[kind] ?? FLOORS.tile!;
      // the floor, with an opening where a staircase goes down through it
      const fb = new MeshBuilder();
      const well = down && down.x0 >= e.x && down.x1 <= e.x + e.w && down.z0 >= e.y && down.z1 <= e.y + e.h ? down : null;
      fb.cap([[e.x, e.y], [e.x + e.w, e.y], [e.x + e.w, e.y + e.h], [e.x, e.y + e.h]],
        well ? [[[well.x0, well.z0], [well.x1, well.z0], [well.x1, well.z1], [well.x0, well.z1]]] : [], e === court ? 0.015 : 0, 'tex' in spec ? 3 : 2);
      const geo = fb.build();
      let m: THREE.Material;
      if ('tex' in spec) m = mats.surface(spec.tex, { tint: spec.tint, roughness: spec.tex === 'wood' ? 0.45 : 1 });
      else {
        m = new THREE.MeshStandardMaterial({ map: tileTexture(spec.colour, spec.grout), roughness: spec.gloss, metalness: 0.05, envMapIntensity: 0.7 });
        disposables.push(m);
      }
      mesh(geo, m, false);
    } else if (k === 'stairs-up' || k === 'stairs-down') {
      // built as real flights below
    } else if (k.startsWith('corridor-line')) {
      cream.box(x0, 0, e.y + 0.46, x1, 0.008, e.y + 0.54);
    } else if (e.layer === 'floor') {
      decal(e.img, e, k === 'floor-stage' ? 0.016 : 0.012);
    } else if (k.startsWith('in-wall-back')) {
      wallOf(wallBuilders, wallTint).box(x0, 0.95, e.y + e.h - 0.3, x1, wallH, e.y + e.h, 3);
      wallOf(dado, dadoTint).box(x0, 0, e.y + e.h - 0.3, x1, 0.95, e.y + e.h + 0.012, 3);
      skirting.box(x0, 0, e.y + e.h, x1, 0.1, e.y + e.h + 0.03);
      if (!whitewashed) woodDark.box(x0, 0.95, e.y + e.h, x1, 1.0, e.y + e.h + 0.03);
    } else if (k.startsWith('in-wall-side')) {
      const left = e.x < width / 2;
      const a = left ? x1 - 0.3 : x0, b = left ? x1 : x0 + 0.3;
      wallOf(wallBuilders, wallTint).box(a, 0.95, e.y, b, wallH, e.y + e.h, 3);
      wallOf(dado, dadoTint).box(left ? a : a - 0.012, 0, e.y, left ? b + 0.012 : b, 0.95, e.y + e.h, 3);
    } else if (k.startsWith('in-wall-front')) {
      // cut away so the camera can see in: only a low kerb remains
      kerb.box(x0, 0, e.y + 0.55, x1, 0.16, e.y + 0.85);
    } else if (e.layer === 'topObjects') {
      const onWall = e.y + e.h <= wallZ;
      const scale = onWall ? ROW : 0.62;
      const base = onWall ? 0 : 0.45;
      const yOf = (row: number) => base + ((onWall ? wallZ : e.y + e.h) - row) * scale;
      const z = wallZ + 0.03;
      const door = k === 'room-door' || k.startsWith('sign-') ? leadsTo(k === 'room-door' ? e.x : e.x + Math.floor((e.w - 2) / 2)) : undefined;
      if (k === 'room-door') {
        const top = 1.5;
        woodDark.box(x0 + 0.32, 0, wallZ, x1 - 0.32, top, wallZ + 0.05);
        for (const [a, b] of [[x0 + 0.38, cx - 0.01], [cx + 0.01, x1 - 0.38]] as const) {
          wood.box(a, 0.02, wallZ + 0.03, b, top - 0.06, wallZ + 0.07, 1.5);
          for (const [y0, y1] of [[0.12, 0.62], [0.78, 1.32]] as const) wood.bevelBox(a + 0.08, y0, wallZ + 0.05, b - 0.08, y1, wallZ + 0.095, 0.02, 1.5);
        }
        for (const s of [-1, 1]) steel.box(cx + s * 0.05 - 0.012, 0.64, wallZ + 0.07, cx + s * 0.05 + 0.012, 0.78, wallZ + 0.11);
        if (door) {
          const w = Math.min(2.9, Math.max(1.5, door.length * 0.15 + 0.4)), h = 0.36;
          const board = mesh(new THREE.PlaneGeometry(w, h), mats.sign(signTexture(door.toUpperCase(), w / h, '#2c3488')), false);
          board.position.set(cx, 1.8, wallZ + 0.07);
          metal.box(cx - w / 2 - 0.02, 1.6, wallZ, cx + w / 2 + 0.02, 2, wallZ + 0.06);
        }
      } else if (k.startsWith('sign-') && door) {
        // the door has its own board
      } else if (k === 'emblem-wall') {
        plaster.box(x0 + 0.15, 0.55, wallZ, x1 - 0.15, 2.4, wallZ + 0.04, 3);
        maroon.box(x0 + 0.25, 0.64, wallZ + 0.03, x1 - 0.25, 2.31, wallZ + 0.045);
        plaster.box(x0 + 0.28, 0.67, wallZ + 0.03, x1 - 0.28, 2.28, wallZ + 0.055, 3);
        const badge = mesh(new THREE.PlaneGeometry(1.52, 1.52), mats.sign(emblemTexture()), false);
        badge.position.set(cx, 1.475, wallZ + 0.062);
      } else if (k === 'jali') {
        sky.box(x0 + 0.1, 0.5, wallZ, x1 - 0.1, 2.3, wallZ + 0.01);
        for (const [a, b, y0, y1] of [[x0 + 0.04, x0 + 0.14, 0.44, 2.36], [x1 - 0.14, x1 - 0.04, 0.44, 2.36], [cx - 0.05, cx + 0.05, 0.5, 2.3], [x0 + 0.04, x1 - 0.04, 0.44, 0.54], [x0 + 0.04, x1 - 0.04, 2.26, 2.36]] as const) white.box(a, y0, wallZ, b, y1, wallZ + 0.08);
        lattice(white, x0 + 0.14, x1 - 0.14, 0.54, 2.26, wallZ + 0.05, 0.24, 0.045);
      } else if (k === 'extinguisher') {
        cylinder(red, cx, 0.75, wallZ + 0.1, 0.08, 0.4, 10);
        dark.box(cx - 0.03, 1.16, wallZ + 0.06, cx + 0.03, 1.24, wallZ + 0.14);
        dark.box(cx + 0.02, 1.0, wallZ + 0.08, cx + 0.12, 1.2, wallZ + 0.11);
      } else if (k === 'window-in') {
        const y0 = yOf(e.y + e.h) + 0.5, y1 = yOf(e.y) - 0.25;
        white.box(x0 + 0.06, y0 - 0.05, wallZ, x1 - 0.06, y1 + 0.05, wallZ + 0.04);
        sky.box(x0 + 0.12, y0, wallZ + 0.03, x1 - 0.12, y1, wallZ + 0.045);
        white.box(cx - 0.02, y0, wallZ + 0.04, cx + 0.02, y1, wallZ + 0.055);
        white.box(x0 + 0.12, (y0 + y1) / 2 - 0.015, wallZ + 0.04, x1 - 0.12, (y0 + y1) / 2 + 0.015, wallZ + 0.055);
      } else if (k === 'cinema-screen' || k === 'projector-screen' || k === 'tv') {
        const inset = k === 'tv' ? [9, 7, 9, 6] : [8, 8, 8, 14];
        const sx0 = x0 + inset[0]! / 32, sx1 = x1 - inset[2]! / 32, sy1 = yOf(e.y + inset[1]! / 32), sy0 = yOf(e.y + e.h - inset[3]! / 32);
        dark.box(x0 + 0.05, sy0 - 0.08, wallZ, x1 - 0.05, sy1 + 0.08, z + 0.03);
        screenGlow.box(sx0, sy0, z + 0.02, sx1, sy1, z + 0.04);
        screens.set(e.id, [new THREE.Vector3(sx0, sy1, z + 0.04), new THREE.Vector3(sx1, sy1, z + 0.04), new THREE.Vector3(sx1, sy0, z + 0.04), new THREE.Vector3(sx0, sy0, z + 0.04)]);
      } else {
        const lit = /sconce|exit-sign|shop-|departure/.test(k) ? 0.5 : 0;
        picture(e.img, x0, x1, yOf(e.y + e.h), yOf(e.y), z, lit);
      }
    } else if (k === 'pillar-red') {
      // each by itself, so that one standing before the player can turn see-through
      const shaft = new MeshBuilder(), foot = new MeshBuilder(), pillar = new THREE.Group();
      shaft.box(cx - 0.19, 0.12, zc - 0.19, cx + 0.19, wallH, zc + 0.19, 3);
      foot.box(cx - 0.21, 0, zc - 0.21, cx + 0.21, 0.14, zc + 0.21, 3);
      pillar.add(mesh(shaft.build(), maroonPaint), mesh(foot.build(), limewash));
      group.add(pillar);
      pillars.push({ group: pillar, box: new THREE.Box3().setFromObject(pillar) });
    } else if (k === 'palm-pot') {
      cylinder(teal, cx, 0, zc, 0.19, 0.36, 12);
      palm(fronds, cx, 0.34, zc);
    } else if (k === 'model-case') {
      wood.box(x0 + 0.1, 0, zc - 0.36, x1 - 0.1, 0.5, zc + 0.36, 1.5);
      green.box(x0 + 0.14, 0.5, zc - 0.32, x1 - 0.14, 0.52, zc + 0.32);
      for (const [a, b, c, d2] of [[0.3, 0.5, -0.24, 0.2], [0.5, 0.95, -0.24, -0.12], [0.78, 0.95, -0.12, 0.2], [1.05, 1.2, -0.2, 0.24], [1.2, 1.6, 0.1, 0.24]] as const) white.box(x0 + a, 0.52, zc + c, x0 + b, 0.61, zc + d2);
      for (const gx of [x0 + 0.12, x1 - 0.14]) for (const gz of [zc - 0.34, zc + 0.32]) woodDark.box(gx, 0.5, gz, gx + 0.02, 0.82, gz + 0.02);
      for (const gz of [zc - 0.34, zc + 0.32]) woodDark.box(x0 + 0.12, 0.8, gz, x1 - 0.12, 0.82, gz + 0.02);
      for (const gx of [x0 + 0.12, x1 - 0.14]) woodDark.box(gx, 0.8, zc - 0.34, gx + 0.02, 0.82, zc + 0.34);
    } else if (k === 'steel-bench') {
      for (let i = 0; i < 3; i++) {
        const a = x0 + 0.08 + i * 0.62;
        steel.box(a, 0.28, zc - 0.24, a + 0.58, 0.31, zc + 0.24);
        steel.box(a, 0.36, zc - 0.28, a + 0.58, 0.74, zc - 0.25); // (backs to the wall)
      }
      for (const lx of [x0 + 0.2, x1 - 0.26]) { metal.box(lx, 0, zc - 0.22, lx + 0.05, 0.28, zc - 0.17); metal.box(lx, 0, zc + 0.16, lx + 0.05, 0.28, zc + 0.21); }
      metal.box(x0 + 0.1, 0.23, zc - 0.03, x1 - 0.1, 0.28, zc + 0.03);
    } else if (k === 'bench-long') {
      // a classroom bench: a seat with its writing desk in front (towards the board)
      wood.box(x0 + 0.08, 0.26, zc - 0.14, x1 - 0.08, 0.3, zc + 0.16, 1.5);
      wood.box(x0 + 0.08, 0.5, zc - 0.62, x1 - 0.08, 0.54, zc - 0.28, 1.5);
      woodDark.box(x0 + 0.08, 0.2, zc - 0.64, x1 - 0.08, 0.5, zc - 0.61);
      for (const lx of [x0 + 0.14, x1 - 0.18]) {
        metal.box(lx, 0, zc - 0.12, lx + 0.04, 0.26, zc + 0.14);
        metal.box(lx, 0, zc - 0.6, lx + 0.04, 0.5, zc - 0.3);
        metal.box(lx, 0.06, zc - 0.3, lx + 0.04, 0.1, zc - 0.12);
      }
    } else if (k === 'chair' || k === 'chair-red') {
      const b = k === 'chair' ? blue : red;
      b.box(cx - 0.2, 0.27, zc - 0.2, cx + 0.2, 0.33, zc + 0.2);
      b.box(cx - 0.2, 0.36, zc + 0.17, cx + 0.2, 0.72, zc + 0.22);
      metal.box(cx - 0.025, 0.05, zc - 0.025, cx + 0.025, 0.27, zc + 0.025);
      metal.box(cx - 0.2, 0, zc - 0.03, cx + 0.2, 0.05, zc + 0.03);
      metal.box(cx - 0.03, 0, zc - 0.2, cx + 0.03, 0.05, zc + 0.2);
    } else if (k === 'seat-row') {
      for (let i = 0; i < e.w; i++) {
        const sx = x0 + i + 0.5;
        red.box(sx - 0.36, 0.2, zc - 0.22, sx + 0.36, 0.32, zc + 0.2);
        red.box(sx - 0.36, 0.3, zc + 0.16, sx + 0.36, 0.82, zc + 0.26);
        dark.box(sx - 0.44, 0, zc - 0.2, sx - 0.38, 0.42, zc + 0.24);
        dark.box(sx + 0.38, 0, zc - 0.2, sx + 0.44, 0.42, zc + 0.24);
      }
    } else if (k === 'pc-desk' || k === 'desk') {
      wood.box(x0 + 0.05, 0.48, zc - 0.3, x1 - 0.05, 0.52, zc + 0.25, 1.5);
      woodDark.box(x0 + 0.08, 0, zc - 0.28, x0 + 0.12, 0.48, zc + 0.22);
      woodDark.box(x1 - 0.12, 0, zc - 0.28, x1 - 0.08, 0.48, zc + 0.22);
      woodDark.box(x0 + 0.12, 0.12, zc - 0.28, x1 - 0.12, 0.48, zc - 0.25);
      if (k === 'pc-desk') {
        for (const mx of [x0 + 0.5, x1 - 0.5]) {
          dark.box(mx - 0.24, 0.6, zc - 0.2, mx + 0.24, 0.92, zc - 0.17);
          screenGlow.box(mx - 0.21, 0.63, zc - 0.172, mx + 0.21, 0.89, zc - 0.165);
          const mz = zc - 0.162;
          monitors.push([new THREE.Vector3(mx - 0.21, 0.89, mz), new THREE.Vector3(mx + 0.21, 0.89, mz), new THREE.Vector3(mx + 0.21, 0.63, mz), new THREE.Vector3(mx - 0.21, 0.63, mz)]);
          dark.box(mx - 0.03, 0.52, zc - 0.2, mx + 0.03, 0.62, zc - 0.17);
          dark.box(mx - 0.1, 0.52, zc - 0.24, mx + 0.1, 0.535, zc - 0.13);
          white.box(mx - 0.2, 0.52, zc + 0.02, mx + 0.2, 0.535, zc + 0.14);
        }
      } else {
        white.box(x0 + 0.3, 0.52, zc - 0.1, x0 + 0.7, 0.53, zc + 0.14);
        dark.box(x1 - 0.6, 0.52, zc - 0.08, x1 - 0.3, 0.54, zc + 0.1);
      }
    } else if (k === 'canteen-table') {
      white.box(x0 + 0.1, 0.46, zc - 0.32, x1 - 0.1, 0.5, zc + 0.28);
      for (const lx of [x0 + 0.2, x1 - 0.26]) for (const lz of [zc - 0.26, zc + 0.18]) metal.box(lx, 0, lz, lx + 0.05, 0.46, lz + 0.05);
      for (let i = 0; i < e.w; i++) steel.box(x0 + i + 0.34, 0.5, zc - 0.16, x0 + i + 0.66, 0.515, zc + 0.14);
    } else if (k === 'table-round') {
      cylinder(wood, cx, 0.46, e.y + e.h / 2, 0.82, 0.05, 20);
      cylinder(woodDark, cx, 0, e.y + e.h / 2, 0.1, 0.46, 10);
      cylinder(woodDark, cx, 0, e.y + e.h / 2, 0.38, 0.04, 14);
    } else if (k === 'sofa') {
      purple.box(x0 + 0.08, 0.1, zc - 0.28, x1 - 0.08, 0.3, zc + 0.3);
      purple.box(x0 + 0.08, 0.3, zc + 0.14, x1 - 0.08, 0.66, zc + 0.32);
      purple.box(x0 + 0.02, 0.1, zc - 0.28, x0 + 0.16, 0.46, zc + 0.32);
      purple.box(x1 - 0.16, 0.1, zc - 0.28, x1 - 0.02, 0.46, zc + 0.32);
    } else if (k === 'bed' || k === 'bed-green') {
      const z0 = e.y + 0.1, z1 = e.y + e.h - 0.08;
      woodDark.box(x0 + 0.06, 0, z0, x1 - 0.06, 0.22, z1);
      woodDark.box(x0 + 0.06, 0.22, z0, x1 - 0.06, 0.62, z0 + 0.06);
      linen.box(x0 + 0.1, 0.22, z0 + 0.06, x1 - 0.1, 0.34, z1 - 0.03);
      white.box(x0 + 0.18, 0.34, z0 + 0.12, x1 - 0.18, 0.41, z0 + 0.46);
      (k === 'bed' ? blue : bedGreen).box(x0 + 0.09, 0.34, z0 + 0.62, x1 - 0.09, 0.38, z1 - 0.03);
    } else if (/^(counter|reception|ticket-counter|popcorn-counter|workbench)$/.test(k)) {
      wood.box(x0 + 0.03, 0.62, zc - 0.34, x1 - 0.03, 0.67, zc + 0.3, 1.5);
      woodDark.box(x0 + 0.06, 0, zc - 0.3, x1 - 0.06, 0.62, zc + 0.26);
      if (k === 'workbench') steel.box(x0 + 0.3, 0.67, zc - 0.2, x0 + 0.7, 0.8, zc + 0.05);
    } else if (k === 'water-cooler') {
      white.box(cx - 0.2, 0, zc - 0.2, cx + 0.2, 0.95, zc + 0.2);
      cylinder(sky, cx, 0.95, zc, 0.15, 0.36, 12);
      dark.box(cx - 0.1, 0.5, zc + 0.2, cx + 0.1, 0.62, zc + 0.23);
    } else if (k === 'plant') {
      cylinder(terracotta, cx, 0, zc, 0.17, 0.3, 10);
      leaves.push([cx, 0.72, zc]);
    } else if (k === 'railing') {
      metal.box(x0, 0.5, zc - 0.03, x1, 0.55, zc + 0.03);
      metal.box(x0, 0.24, zc - 0.015, x1, 0.27, zc + 0.015);
      metal.box(cx - 0.03, 0, zc - 0.03, cx + 0.03, 0.5, zc + 0.03);
    } else if (k === 'podium') {
      woodDark.box(cx - 0.26, 0, zc - 0.2, cx + 0.26, 0.82, zc + 0.2);
      wood.box(cx - 0.3, 0.82, zc - 0.24, cx + 0.3, 0.86, zc + 0.24);
    } else if (k === 'dumbbells') {
      metal.box(x0 + 0.1, 0, zc - 0.2, x1 - 0.1, 0.3, zc + 0.2);
      for (let i = 0; i < 4; i++) dark.box(x0 + 0.2 + i * 0.42, 0.3, zc - 0.16, x0 + 0.38 + i * 0.42, 0.44, zc + 0.16);
    } else if (/^(cupboard|locker|bookshelf|rack|lathe)$/.test(k)) {
      // furniture against the back wall: a box with the element's own art as its front
      const tall = k === 'lathe' ? 0.95 : k === 'locker' ? 1.55 : 1.75, depth = k === 'lathe' ? 0.7 : 0.42;
      const zf = e.y + e.h - (k === 'lathe' ? 0.15 : 0.02) , zb = zf - depth;
      (k === 'bookshelf' ? woodDark : k === 'lathe' ? green : steel).box(x0 + 0.05, 0, zb, x1 - 0.05, tall, zf);
      if (tall > 1.2) tallThings.box(x0 + 0.05, 0, zb, x1 - 0.05, tall, zf);
      picture(e.img, x0 + 0.05, x1 - 0.05, 0, tall, zf + 0.012);
    } else if (k === 'notice-board') {
      for (const px of [x0 + 0.2, x1 - 0.24]) metal.box(px, 0, zc - 0.02, px + 0.04, 1.5, zc + 0.02);
      picture(e.img, x0 + 0.05, x1 - 0.05, 0.25, 1.65, zc + 0.03);
    } else {
      // no model yet: the art stands up as a cut-out
      picture(e.img, x0, x1, 0, e.h * 0.95, zc + 0.1);
    }
  }

  // ---- stairs
  const steps = new MeshBuilder(), pit = new MeshBuilder();
  if (up) {
    // a flight rising northwards from the stair tiles, on through an opening in the ceiling
    const count = Math.ceil(wallH / STEP_RISE);
    for (let i = 0; i < count; i++) {
      const z1 = up.z1 - i * STEP_RUN, top = (i + 1) * STEP_RISE;
      const overTiles = z1 - STEP_RUN >= up.z0 - 0.001;
      steps.box(up.x0 + 0.1, overTiles ? 0 : top - 0.28, z1 - STEP_RUN, up.x1 - 0.04, top, z1, 2);
      if (i % 3 === 0) metal.box(up.x0 + 0.1, top, z1 - STEP_RUN / 2 - 0.02, up.x0 + 0.14, top + 0.6, z1 - STEP_RUN / 2 + 0.02);
      metal.box(up.x0 + 0.09, top + 0.58, z1 - STEP_RUN, up.x0 + 0.15, top + 0.63, z1); // handrail, stepped with the flight
    }
  }
  if (down) {
    // a stairwell: steps going down southwards into an opening in the floor, railed on its far side
    const depth = 1.5, count = Math.round((down.z1 - down.z0) / STEP_RUN);
    for (let i = 0; i < count; i++) {
      const z0 = down.z0 + i * STEP_RUN;
      steps.box(down.x0 + 0.04, -depth, z0, down.x1 - 0.04, -(i + 1) * STEP_RISE, z0 + STEP_RUN, 2);
    }
    pit.wall(down.x0, down.z1, down.x0, down.z0, -depth, 0);   // west side, facing in
    pit.wall(down.x1, down.z0, down.x1, down.z1, -depth, 0);   // east side
    pit.wall(down.x1, down.z1, down.x0, down.z1, -depth, 0);   // south end
    pit.wall(down.x0, down.z0, down.x1, down.z0, -depth, 0);   // north end, under the top step
    metal.box(down.x0, 0.55, down.z1 - 0.03, down.x1, 0.6, down.z1 + 0.03);
    metal.box(down.x0, 0.28, down.z1 - 0.015, down.x1, 0.31, down.z1 + 0.015);
    for (const px of [down.x0 + 0.03, (down.x0 + down.x1) / 2, down.x1 - 0.03]) metal.box(px - 0.03, 0, down.z1 - 0.03, px + 0.03, 0.55, down.z1 + 0.03);
  }

  // ---- ceiling: only its underside is drawn, so it shows from inside the room and never hides
  // the room from a camera above it. Tube lights and fans hang from it.
  const tall = wallH > WALL_H + 0.1;
  const cx0 = 0.7, cx1 = width - 0.7, cz0 = wallZ - 0.3, cz1 = height - 0.15;
  const ceil = new MeshBuilder();
  const gap = up ? [[[up.x0, up.z0 - 2.2], [up.x1, up.z0 - 2.2], [up.x1, up.z0 + 0.4], [up.x0, up.z0 + 0.4]] as [number, number][]] : [];
  // (not over the courtyard, which takes the room's south-east corner; a beam runs along its edge)
  ceil.cap(court ? [[cx0, cz0], [cx1, cz0], [cx1, court.y], [court.x, court.y], [court.x, cz1], [cx0, cz1]] : [[cx0, cz0], [cx1, cz0], [cx1, cz1], [cx0, cz1]], gap, wallH, 3);
  if (court) plaster.bevelBox(court.x, wallH - 0.26, court.y - 0.66, cx1, wallH, court.y - 0.34, 0.01, 3); // (its underside shows)
  const ceilGeo = ceil.build();
  { // turn it to face down
    const pos = ceilGeo.attributes.position!, nor = ceilGeo.attributes.normal!, uv = ceilGeo.attributes.uv!;
    for (let i = 0; i < pos.count; i += 3) {
      for (const attr of [pos, uv]) {
        const size = attr.itemSize, a = i + 1, b = i + 2;
        for (let c = 0; c < size; c++) { const t = attr.array[a * size + c]!; attr.array[a * size + c] = attr.array[b * size + c]!; attr.array[b * size + c] = t; }
      }
    }
    for (let i = 0; i < nor.count; i++) nor.setY(i, -1);
  }
  const ceilMat = new THREE.MeshStandardMaterial({ map: mats.texture('plaster2', true), color: 0xf2efe6, roughness: 1, emissive: 0xf2efe6, emissiveIntensity: 0.22 });
  disposables.push(ceilMat);
  mesh(ceilGeo, ceilMat, false).receiveShadow = false;
  const tubes = new MeshBuilder(), fanParts: THREE.Object3D[] = [];
  const bladeGeo = new THREE.BoxGeometry(0.62, 0.012, 0.13);
  bladeGeo.translate(0.4, 0, 0);
  disposables.push(bladeGeo);
  const fanMat = mats.plain(0xe8e4da, { roughness: 0.5 });
  for (let z = cz0 + 2.2; z < cz1 - 1; z += 4.5) {
    for (let x = cx0 + 2.5, n = 0; x < cx1 - 1.5; x += 3, n++) {
      if (up && x > up.x0 - 0.5 && z > up.z0 - 2.6 && z < up.z1 + 0.5) continue;
      if (court && x > court.x - 0.8 && z > court.y - 0.8) continue;
      if (n % 2 === 0) {
        tubes.box(x - 0.6, wallH - 0.07, z - 0.04, x + 0.6, wallH - 0.01, z + 0.04);
      } else if (!tall) {
        metal.box(x - 0.015, wallH - 0.32, z - 0.015, x + 0.015, wallH, z + 0.015);
        metal.box(x - 0.08, wallH - 0.4, z - 0.08, x + 0.08, wallH - 0.32, z + 0.08);
        const rotor = new THREE.Group();
        for (let k2 = 0; k2 < 3; k2++) {
          const blade = new THREE.Mesh(bladeGeo, fanMat);
          blade.rotation.y = (k2 / 3) * Math.PI * 2;
          blade.castShadow = true;
          rotor.add(blade);
        }
        rotor.position.set(x, wallH - 0.37, z);
        group.add(rotor);
        fanParts.push(rotor);
      }
    }
  }

  const solid = (b: MeshBuilder, m: THREE.Material, cast = true) => { if (!b.empty) mesh(b.build(), m, cast); };
  solid(steps, mats.surface('concrete', { tint: 0xcfcabd, roughness: 0.85 }));
  solid(pit, mats.plain(0x23211f, { roughness: 1 }), false);
  solid(tubes, mats.plain(0xffffff, { roughness: 0.3, emissive: 0xfff6e0, emissiveIntensity: 1.6 }), false);
  // walls stop the camera: it comes in closer rather than look at the back of one
  const blockers: THREE.Object3D[] = [];
  const wall = (b: MeshBuilder, m: THREE.Material) => { if (!b.empty) blockers.push(mesh(b.build(), m)); };
  for (const [c, b] of wallBuilders) wall(b, mats.surface('plaster', { tint: c, roughness: 0.95, normalScale: 0.5 }));
  for (const [c, b] of dado) wall(b, mats.surface('plaster', { tint: c, roughness: 0.8, normalScale: 0.5 }));
  if (!tallThings.empty) {
    const unseen = mesh(tallThings.build(), mats.plain(0x000000), false);
    unseen.visible = false;
    blockers.push(unseen);
  }
  solid(skirting, mats.plain(0x5a4a3c, { roughness: 0.7 }), false);
  solid(kerb, mats.plain(0x2a2826, { roughness: 0.9 }), false);
  solid(wood, mats.surface('wood', { tint: 0xf0c08a, roughness: 0.55 }));
  solid(woodDark, mats.surface('wood', { tint: 0xa97850, roughness: 0.6 }));
  solid(metal, mats.plain(0x4b5157, { roughness: 0.45, metalness: 0.7 }));
  solid(steel, mats.plain(0xaab0b6, { roughness: 0.35, metalness: 0.75 }));
  solid(white, mats.plain(0xf1efe8, { roughness: 0.6 }));
  solid(dark, mats.plain(0x15171a, { roughness: 0.5 }));
  solid(blue, mats.plain(0x3d63b8, { roughness: 0.85 }));
  solid(red, mats.plain(0xa8323a, { roughness: 0.9 }));
  solid(purple, mats.plain(0x6a4f9c, { roughness: 0.95 }));
  solid(green, mats.plain(0x3f7a5a, { roughness: 0.6, metalness: 0.3 }));
  solid(bedGreen, mats.plain(0x5f9a6a, { roughness: 0.95 }));
  solid(linen, mats.plain(0xe9e4d8, { roughness: 1 }));
  solid(maroon, maroonPaint);
  solid(plaster, limewash);
  solid(teal, mats.plain(0x3f918b, { roughness: 0.6 }));
  solid(cream, mats.plain(0xdcd3ba, { roughness: 0.8 }), false);
  solid(fronds, mats.plain(0x4c8a45, { roughness: 0.75, side: THREE.DoubleSide }));
  solid(terracotta, mats.plain(0xb5613e, { roughness: 0.9 }));
  solid(sky, mats.plain(0xbfe0ff, { roughness: 0.2, emissive: 0xcfe8ff, emissiveIntensity: 0.9 }), false);
  solid(screenGlow, mats.plain(0x0b1220, { roughness: 0.25, emissive: 0x2b4f8a, emissiveIntensity: 0.35 }), false);
  if (leaves.length) {
    const leafMat = mats.plain(0x3f8a45, { roughness: 0.9 });
    for (const [x, y, z] of leaves) {
      const geo = new THREE.IcosahedronGeometry(0.34, 1);
      const p = geo.attributes.position!;
      for (let i = 0; i < p.count; i++) {
        const s = 0.75 + hash2(Math.round(p.getX(i) * 50), Math.round(p.getY(i) * 50 + p.getZ(i) * 31), 4) * 0.5;
        p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 1.25, p.getZ(i) * s);
      }
      geo.computeVertexNormals();
      mesh(geo, leafMat).position.set(x, y, z);
    }
  }

  return {
    group, buildings: pillars, blockers, screens, monitors, open: !!court,
    update(time: number) {
      for (const [i, rotor] of fanParts.entries()) rotor.rotation.y = time / 1000 * 7 + i; // ceiling fans turning
    },
    dispose() {
      disposables.forEach((d) => d.dispose());
    },
  };
}

/** Diagonal bars both ways across a window, `step` apart. */
function lattice(b: MeshBuilder, x0: number, x1: number, y0: number, y1: number, z: number, step: number, thick: number) {
  const h = y1 - y0, v = (x: number, y: number) => new THREE.Vector3(x, y, z), t = thick * 0.7;
  for (let s = x0 - h + step / 2; s < x1; s += step) {
    const a = Math.max(x0 + t, s), c = Math.min(x1 - t, s + h); // the run of x in which this bar is inside
    if (c <= a) continue;
    const ya = y0 + a - s, yc = y0 + c - s;
    b.quad(v(a + t, ya), v(c + t, yc), v(c - t, yc), v(a - t, ya), [0, 0, 1, 1]);
    b.quad(v(a - t, y0 + y1 - ya), v(c - t, y0 + y1 - yc), v(c + t, y0 + y1 - yc), v(a + t, y0 + y1 - ya), [0, 0, 1, 1]);
  }
}

/** An areca palm: long fronds rising out of the pot and bending over, each a row of narrow leaflets. */
function palm(b: MeshBuilder, cx: number, y: number, cz: number) {
  for (let i = 0; i < 9; i++) {
    const r = hash2(Math.round(cx * 7) + i, Math.round(cz * 13)), turn = (i / 9) * Math.PI * 2 + r, reach = 0.34 + r * 0.22, tall = 0.95 - (i % 3) * 0.16 + r * 0.15;
    const dx = Math.cos(turn), dz = Math.sin(turn);
    const at = (t: number, side: number, drop = 0) => new THREE.Vector3(cx + dx * reach * t * t - dz * side, y + tall * Math.sin(t * 2.1) - drop, cz + dz * reach * t * t + dx * side);
    for (let k = 0; k < 6; k++) {
      const t0 = k / 6, t1 = t0 + 0.17;
      b.quad(at(t0, -0.008), at(t0, 0.008), at(t1, 0.008), at(t1, -0.008), [0, 0, 1, 1]);
      if (k < 2) continue;
      for (const s of [-1, 1]) for (const o of [0, 0.08]) {
        const w = 0.2 * (1.15 - t0);
        b.tri(at(t0 + o, 0), at(t0 + o + 0.05, 0), at(Math.min(1, t0 + o + 0.14), s * w, 0.05));
      }
    }
  }
}

function cylinder(b: MeshBuilder, cx: number, y: number, cz: number, r: number, h: number, segs: number) {
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
    const x0 = cx + Math.cos(a1) * r, z0 = cz + Math.sin(a1) * r, x1 = cx + Math.cos(a0) * r, z1 = cz + Math.sin(a0) * r;
    b.wall(x0, z0, x1, z1, y, y + h);
    b.tri(new THREE.Vector3(cx, y + h, cz), new THREE.Vector3(x0, y + h, z0), new THREE.Vector3(x1, y + h, z1));
  }
}
