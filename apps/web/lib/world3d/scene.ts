import * as THREE from 'three';
import { BuiltBuilding, STOREY, buildBuilding, buildShelter, signTexture } from './buildings';
import { FlatBuilder, MeshBuilder, Pt, hash2, noise2 } from './geometry';
import { Materials } from './materials';
import type { SceneData, SceneProp } from './types';
import { hasModel, placeModels, type ModelProp } from './models';
import { ParkedBike, buildBikes } from './vehicles';
import { bench, gardenFence, gateway, ironGate, lampPost, litterBin, signBoard } from './street';
import { BLOSSOMS, Shedding, fallingPetals, blossomTexture, ivyGeometry, leafTexture, leafyMaterial, releaseFoliageTextures, treeModel, windTime } from './foliage';
import { buildFlag, buildLanterns } from './lanterns';
import { isCutout } from './cutouts';
import { landmarksFor } from './landmarks';
import { GroundMask, groundMask } from './mask';
import { crumbling, groundMaterial } from './ground';
import { buildBellArch, buildMarigolds, buildStatue, buildTemple } from './stonework';
import { type Body, buildWater, groundOpening, levelAt, waterBodies, withOpening } from './water';
import { spansOver } from './flow';

const EXT = 44;          // woodland continues this many tiles past the map edge
const GROUND_EXT = 220;  // and bare ground far beyond that, lost in the haze before it ends
/** A clump of trees: drawn in detail nearby, simply further off, not at all beyond the fog. */
export interface Grove { x: number; z: number; near: boolean; detailed: THREE.Group; simple: THREE.Group }
export const GROVE = 24;           // tiles a side of a clump that switches between detailed and simple together
const GROWN_HEIGHT = 2.5;  // tiles, before each tree's own size

export interface BuiltWorld {
  group: THREE.Group;
  buildings: BuiltBuilding[];
  /** solid things the camera should not sit behind (gates, vehicles): it moves in closer instead */
  blockers?: THREE.Object3D[];
  /** pools of lamplight on the ground, shown after dark */
  lampGlow?: THREE.Object3D;
  /** where the heads of the street lamps are */
  lamps?: Pt[];
  /** pools and rivers, and those of their parts that must not show in their own reflection */
  water?: { bodies: Body[]; unseen: THREE.Object3D[] };
  /** the trees, by clump: hidden when wholly beyond the fog, where they'd only cost triangles */
  groves?: Grove[];
  /** what covers the ground, for the grass */
  mask?: GroundMask;
  /** petals in the air, shown when there is quality to spare */
  petals?: THREE.Object3D | null;
  /** switches the lanterns between day and night */
  night?(on: boolean): void;
  update(time: number): void;
  dispose(): void;
}

interface Tree { x: number; z: number; s: number; rot: number; species: 0 | 1; tint: number; /** stands on its own: grown with real branches */ solo?: boolean; /** index in BLOSSOMS */ flower?: number }

export function buildWorld(scene: SceneData, mats: Materials): BuiltWorld {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const W = scene.width, H = scene.height;
  const sites = landmarksFor(scene), bodies = waterBodies(scene.features, sites);
  const mask = groundMask(scene);
  // a place traced from a satellite picture is open country: earth verges, not paved footways, beside its roads
  const rural = mask.traced;

  // ---------------------------------------------------------------- flat ground layers
  const layer = (y: number, uv: number) => new FlatBuilder(y, uv);
  const lawn = layer(0.012, 2.2), paving = layer(0.02, 1.6), parking = layer(0.018, 2.5);
  const sidewalk = layer(0.024, 2.2), asphalt = layer(0.032, 2.6), marks = layer(0.04, 1);
  const court = layer(0.022, 1), courtLines = layer(0.03, 1), field = layer(0.012, 2), sand = layer(0.008, 3);
  const dirt = layer(0.014, 2.4), shore = layer(0.012, 3), ballast = layer(0.03, 1.2);
  const sleepers = layer(0.045, 1), deck = layer(0.11, 1), platformEdge = layer(0.262, 1);
  const bridges = new MeshBuilder(), raised = new MeshBuilder(), steel = new MeshBuilder(), fenceWood = new MeshBuilder();

  const forest = new Float32Array(W * H); // how wooded each tile is, for the ground colour
  const trees: Tree[] = [];
  const addTree = (x: number, z: number, species: 0 | 1, seed: number, scale = 1, solo = false) => {
    const t: Tree = { x, z, species, s: scale * (0.8 + hash2(seed, 1) * 0.5), rot: hash2(seed, 2) * Math.PI * 2, tint: hash2(seed, 3) };
    if (solo) {
      t.solo = true;
      if (hash2(seed, 8) < 0.16) t.flower = Math.floor(hash2(seed, 9) * BLOSSOMS.length);
    }
    trees.push(t);
  };

  for (const f of scene.features) {
    const p = f.p;
    switch (f.k) {
      case 'lawn': if (!rural) lawn.polygon(p); break; // (out here the ground itself is the lawn: mask.ts keeps it grassy)
      case 'paver': paving.polygon(p); break;
      case 'asphalt': parking.polygon(p); break;
      case 'field': field.polygon(p); break;
      case 'sand': sand.polygon(p); break;
      case 'dirt': dirt.polygon(p); break;
      case 'court': {
        court.polygon(p);
        courtLines.ribbon(p, 0.06, false);
        break;
      }
      case 'water': {
        shore.ribbon(p, 0.9, false); // (the water itself: water.ts)
        break;
      }
      case 'road': {
        const w = f.w ?? 2;
        if (!rural) sidewalk.ribbon(p, w + 2);
        asphalt.ribbon(p, w);
        if (w >= (rural ? 4 : 3)) dashes(marks, p, 0.5, 0.5, 0.07); // (campus lanes have no centre line)
        for (const b of bodies) for (const span of spansOver(p, b.ring)) bridge(bridges, span, w / 2 + 1, b.level - b.depth);
        break;
      }
      case 'trail': (f.sub === 'paved' ? paving : dirt).ribbon(p, f.w ?? 1); break;
      case 'platform': {
        raised.cap(p, [], 0.26, 2);
        for (let i = 0; i + 1 < p.length; i++) {
          raised.wall(p[i]![0], p[i]![1], p[i + 1]![0], p[i + 1]![1], 0, 0.26, 2);
          raised.wall(p[i + 1]![0], p[i + 1]![1], p[i]![0], p[i]![1], 0, 0.26, 2);
        }
        platformEdge.ribbon(p, 0.1, false);
        break;
      }
      case 'rail': {
        ballast.ribbon(p, 0.9);
        alongLine(p, 0.26, (x, z, ux, uz) => {
          const nx = -uz * 0.36, nz = ux * 0.36, hx = ux * 0.05, hz = uz * 0.05;
          sleepers.polygon([[x - nx - hx, z - nz - hz], [x + nx - hx, z + nz - hz], [x + nx + hx, z + nz + hz], [x - nx + hx, z - nz + hz]]);
        });
        for (const off of [-0.22, 0.22]) rail(steel, p, off);
        break;
      }
      case 'fob': deck.ribbon(p, 0.8, false); break;
      case 'fence': {
        alongLine(p, 0.5, (x, z) => fenceWood.box(x - 0.03, 0, z - 0.03, x + 0.03, 0.46, z + 0.03));
        for (let i = 0; i + 1 < p.length; i++) {
          for (const y of [0.2, 0.38]) beam(fenceWood, p[i]!, p[i + 1]!, y, 0.035, 0.02);
        }
        break;
      }
    }
  }

  const addFlag = (...o: Parameters<typeof buildFlag>) => { const f = buildFlag(...o); group.add(f.group); disposables.push(f); };
  const ivyMat = leafyMaterial(leafTexture(), { color: 0x4f7a2c, alphaTest: 0.4 }, 0.2);
  disposables.push(ivyMat);

  // ---------------------------------------------------------------- buildings
  const buildings: BuiltBuilding[] = [];
  const bikes: ParkedBike[] = [];
  const doorByName = new Map(scene.doors.map((d) => [d.n, d]));
  for (const f of scene.features) {
    if (f.k !== 'building') continue;
    if (f.sub === 'shelter') {
      const shed = buildShelter(f, mats);
      if (shed) { buildings.push(shed); group.add(shed.group); }
      continue;
    }
    const door = f.n ? doorByName.get(f.n) : undefined;
    const temple = sites.temple && door && f.n === sites.temple.name ? buildTemple(sites.temple, door, mats, disposables) : null;
    const b = temple ?? buildBuilding(f, mats, door);
    if (!b) continue;
    if (temple) {
      // saffron pennants on the spires
      for (const [i, at] of temple.peaks.entries()) addFlag(at, i === 1 ? 1.1 : 0.6, i === 1 ? 0.6 : 0.32, { colour: 0xff7a14 }, 0, i === 1 ? 1.5 : 0.8);
    } else {
      const high = 0.16 + Math.max(1, f.floors ?? 1) * STOREY;
      const ivy = ivyGeometry(f.p, high, Math.round(f.p[0]![0] * 31 + f.p[0]![1] * 17), door ? { x: door.x + 1, z: door.y + 1.5 } : undefined);
      if (ivy) {
        const mesh = new THREE.Mesh(ivy, ivyMat);
        mesh.castShadow = mesh.receiveShadow = true;
        b.group.add(mesh);
      }
      // the tricolour over the main building's entrance
      if (f.n === 'Main Building' && door) addFlag(new THREE.Vector3(door.x + 1, high + 0.13, door.y + 0.6), 1.5, 1, { map: flagTexture() }, 1, 3);
    }
    buildings.push(b);
    group.add(b.group);
  }
  // a paved landing and path in front of every door
  for (const d of scene.doors) paving.rect(d.x - 0.4, d.y + 1.0, d.x + 2.4, d.y + 5);

  // ---------------------------------------------------------------- props
  const metal = new MeshBuilder(), lampHeads = new MeshBuilder(), wood = new MeshBuilder();
  const hedge = new MeshBuilder(), binGreen = new MeshBuilder(), gate = new MeshBuilder(), gateTrim = new MeshBuilder();
  const canopyBlue = new MeshBuilder(), canopyRed = new MeshBuilder();
  const sprites: SceneProp[] = [];
  const modelProps: ModelProp[] = [];
  const boards: { text: string; x: number; z: number; w: number; h: number; y: number; bg?: string; turn?: number }[] = [];
  const lampSpots: Pt[] = [];

  // hedged gardens
  const railings = new MeshBuilder(), whitewash = new MeshBuilder(), leaves = new MeshBuilder();
  for (const f of scene.features) {
    const fence = f.k === 'lawn' && f.gate && f.hedge ? gardenFence(f.hedge, f.gate) : null;
    if (!fence) continue;
    railings.join(fence.iron); leaves.join(fence.hedge);
    if (f.t) boards.push({ text: f.t, bg: '#1c55b5', ...fence.board });
  }
  const collegeGate = scene.props.some((p) => p.gate);

  for (const pr of scene.props) {
    const k = pr.k;
    const seed = pr.x * 733 + pr.y * 131;
    if (isCutout(pr)) {
      // (not the painted spire where the temple stands: that has its own)
      const t = sites.temple;
      if (!(k.startsWith('shikhara') && t && pr.x + pr.w > t.x0 && pr.x < t.x1 && Math.abs(pr.y + pr.h - t.z0) < 6)) sprites.push(pr);
    } else if (k === 'tree-a' || k === 'tree-b') {
      addTree(pr.x + 0.5, pr.y + 1.5, k === 'tree-a' ? 0 : 1, seed, 1, true);
      mark(forest, W, H, pr.x, pr.y + 1, 0.45);
    } else if (k.startsWith('forest-')) {
      // canopy blocks: 3x3 tiles, or 6x6 in deep forest; four trees per 3x3 of ground
      const bw = pr.w ?? 3, bh = pr.h ?? 3, n = Math.round((4 * bw * bh) / 9);
      for (let i = 0; i < n; i++) {
        // (hash slots 10.., 40.., 70..: up to 16 trees without two trees sharing a slot)
        const cx = pr.x + 0.4 + hash2(seed, 10 + i) * (bw - 0.8), cz = pr.y + 0.4 + hash2(seed, 40 + i) * (bh - 0.8);
        addTree(cx, cz, hash2(seed, 70 + i) < 0.62 ? 0 : 1, seed + i * 7919, 1.05);
      }
      for (let dx = 0; dx < bw; dx++) for (let dy = 0; dy < bh; dy++) mark(forest, W, H, pr.x + dx, pr.y + dy, 1);
    } else if (k === 'lamp' || k === 'lamp-post') {
      const x = pr.x + 0.5, z = pr.y + 1.5;
      lampPost(metal, lampHeads, x, z);
      lampSpots.push([x, z + 0.4]);
    } else if (k === 'bench' || k === 'platform-bench' || k === 'bench-long') {
      bench(wood, metal, pr.x + 0.2, pr.x + pr.w - 0.2, pr.y + pr.h - 0.5);
    } else if (hasModel(k)) {
      modelProps.push({ key: k, x: pr.x, y: pr.y, w: pr.w, h: pr.h, seed: Math.abs(seed), level: levelAt(bodies, pr.x + pr.w / 2, pr.y + pr.h / 2) });
    } else if (k === 'bike' || k.startsWith('scooter')) {
      const colour = k === 'scooter-red' ? 0xb73a34 : k === 'scooter-blue' ? 0x2f5fa8 : [0x1d1f22, 0x7b1e1e, 0x23405e][Math.floor(hash2(seed, 5) * 3)]!;
      bikes.push({ x: pr.x + 0.5, z: pr.y + 0.5, turn: (hash2(seed, 6) - 0.5) * 0.3, colour });
    } else if (k === 'bin') {
      litterBin(binGreen, metal, pr.x + 0.5, pr.y + 0.58);
    } else if (k === 'hedge') {
      if (!pr.row) hedge.box(pr.x + 0.04, 0, pr.y + 0.1, pr.x + 0.96, 0.42, pr.y + 0.9, 1.2);
    } else if (pr.gate) {
      const g = ironGate(pr.gate);
      whitewash.join(g.pillars); railings.join(g.iron);
      boards.push({ text: pr.t ?? '', bg: '#1c55b5', ...g.board });
    } else if (k === 'gate-pillar' && collegeGate) {
      continue; // (part of it)
    } else if (k.startsWith('gate-arch')) {
      const x0 = pr.x + 0.1, x1 = pr.x + pr.w - 0.1, z = pr.y + pr.h - 0.5;
      gateway(gate, gateTrim, x0, x1, z);
      boards.push({ text: pr.t ?? '', x: (x0 + x1) / 2, z: z + 0.27, w: x1 - x0 - 0.7, h: 0.5, y: 2.31, bg: '#8c3430' });
    } else if (k === 'gate-pillar') {
      gate.bevelBox(pr.x + 0.25, 0, pr.y + 1.25, pr.x + 0.75, 1.42, pr.y + 1.75, 0.03, 2);
      gateTrim.bevelBox(pr.x + 0.2, 1.42, pr.y + 1.2, pr.x + 0.8, 1.5, pr.y + 1.8, 0.02, 2);
    } else if (k === 'flag') {
      const x = pr.x + 0.5, z = pr.y + 1.5;
      addFlag(new THREE.Vector3(x, 0, z), 0.95, 0.63, { map: flagTexture() }, 1, 3.2);
    } else if (k === 'canopy' || k === 'canopy-red') {
      // a platform shelter: sheet roof on posts, see-through from above so people under it stay visible
      const roofs = k === 'canopy' ? canopyBlue : canopyRed;
      roofs.box(pr.x - 0.05, 1.62, pr.y - 0.05, pr.x + pr.w + 0.05, 1.68, pr.y + pr.h + 0.05);
      for (const px of [pr.x + 0.15, pr.x + pr.w - 0.15]) metal.box(px - 0.04, 0, pr.y + pr.h / 2 - 0.04, px + 0.04, 1.62, pr.y + pr.h / 2 + 0.04);
    } else if (k === 'statue') {
      group.add(buildStatue(pr.x + pr.w / 2, pr.y + pr.h - 0.5, disposables));
    } else if (k === 'marigold') {
      group.add(buildMarigolds(pr.x + pr.w / 2, pr.y + pr.h - 0.5, seed, mats));
    } else if (k === 'bell-arch') {
      group.add(buildBellArch(pr.x + pr.w / 2, pr.y + pr.h - 0.5, pr.w, mats));
    } else if (k === 'door') {
      // drawn by the building's entrance
    } else if (pr.t || k === 'sign-hostels' || k === 'sign-welcome' || k === 'notice-board' || k === 'board') {
      const nearDoor = scene.doors.some((d) => Math.abs(d.x - pr.x) <= 3 && Math.abs(d.y - pr.y) <= 2);
      if (k.startsWith('sign:') && nearDoor) continue; // the entrance carries the building's name
      const text = pr.t ?? ({ 'sign-hostels': 'HOSTELS', 'sign-welcome': 'WELCOME', 'notice-board': 'NOTICE BOARD', board: 'INFORMATION' } as Record<string, string>)[k] ?? '';
      const cx = pr.x + pr.w / 2, z = pr.y + pr.h - 0.5, w = Math.max(1.3, pr.w - 0.5);
      for (const px of [cx - w / 2 + 0.06, cx + w / 2 - 0.06]) metal.box(px - 0.03, 0, z - 0.03, px + 0.03, 1.15, z + 0.03);
      boards.push({ text: text.toUpperCase(), x: cx, z: z + 0.035, w, h: 0.5, y: 0.9, bg: k === 'notice-board' ? '#5b3a24' : undefined });
    }
  }

  // trees past the map edge, so the world doesn't end at a line
  for (let gz = -EXT + 2; gz < H + EXT - 2; gz += 2.3) {
    for (let gx = -EXT + 2; gx < W + EXT - 2; gx += 2.3) {
      if (gx > -1 && gz > -1 && gx < W + 1 && gz < H + 1) continue;
      const seed = Math.round(gx * 911 + gz * 577);
      if (hash2(seed, 4) < 0.5) addTree(gx + hash2(seed, 5) * 1.6, gz + hash2(seed, 6) * 1.6, hash2(seed, 7) < 0.6 ? 0 : 1, seed, 1.1);
    }
  }

  // ---------------------------------------------------------------- ground
  const gw = W + GROUND_EXT * 2, gh = H + GROUND_EXT * 2;
  const ground = new THREE.PlaneGeometry(gw, gh, Math.round(gw / 2.5), Math.round(gh / 2.5));
  ground.rotateX(-Math.PI / 2);
  ground.translate(W / 2, 0, H / 2);
  const gp = ground.attributes.position!, guv = ground.attributes.uv!;
  const groundTile = rural ? 5.3 : 2.9; // tiles one copy of the ground's picture covers: earth out here, grass in a town
  const colours = new Float32Array(gp.count * 3);
  const wooded = (x: number, z: number) => {
    const ix = Math.floor(x), iz = Math.floor(z);
    if (ix < 0 || iz < 0 || ix >= W || iz >= H) return 0.75; // off the map it is all woodland
    let sum = 0, n = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const jx = ix + dx, jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= W || jz >= H) continue;
      sum += forest[jz * W + jx]!; n++;
    }
    return n ? sum / n : 0;
  };
  for (let i = 0; i < gp.count; i++) {
    const x = gp.getX(i), z = gp.getZ(i);
    guv.setXY(i, x / groundTile, z / groundTile);
    // broad sun-bleached and lush patches, plus leaf litter and bare earth under the trees
    const macro = 0.86 + 0.26 * noise2(x / 13, z / 13, 5) + 0.1 * noise2(x / 4.1, z / 4.1, 9);
    const dry = noise2(x / 21, z / 21, 17);
    const wd = wooded(x, z);
    let r = macro * (1.0 + 0.16 * dry), g = macro * (1.0 - 0.02 * dry), b = macro * (0.9 - 0.12 * dry);
    r *= 1 - 0.34 * wd; g *= 1 - 0.42 * wd; b *= 1 - 0.5 * wd;
    colours[i * 3] = r; colours[i * 3 + 1] = g; colours[i * 3 + 2] = b;
  }
  ground.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  const opening = groundOpening(bodies, W, H);
  if (opening) disposables.push(opening);
  /** ground that stops at the water's edge */
  const land = (m: THREE.MeshStandardMaterial) => {
    if (!opening) return m;
    const cut = withOpening(m, opening, W, H);
    disposables.push(cut);
    return cut;
  };
  const earth = groundMaterial(mats, mask, W, H);
  disposables.push(earth);
  const groundMesh = new THREE.Mesh(ground, land(earth.material));
  groundMesh.receiveShadow = true;
  group.add(groundMesh);
  disposables.push(ground);

  // (materials are asked for only when something wears them: their pictures are downloads)
  const addFlat = (b: FlatBuilder, m: () => THREE.Material) => {
    if (b.empty) return;
    const geo = b.build();
    const mesh = new THREE.Mesh(geo, m());
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.push(geo);
    return mesh;
  };
  addFlat(sand, () => land(mats.surface('plaster2', { tint: 0xdcc690, roughness: 1, polygonOffset: 1 })));
  addFlat(lawn, () => land(mats.surface('meadow', { tint: 0xd4ecb8, bright: 1.25, roughness: 1, polygonOffset: 1 })));
  addFlat(field, () => land(mats.surface('lawn', { tint: 0xd8dc7a, roughness: 1, polygonOffset: 1 })));
  addFlat(dirt, () => land(mats.surface('dirt', { tint: 0xd9b68a, roughness: 1, polygonOffset: 1.5 })));
  addFlat(shore, () => land(mats.surface('plaster2', { tint: 0xcdb98a, roughness: 1, polygonOffset: 1.5 })));
  addFlat(parking, () => mats.surface('tarmac', { tint: 0xb9b4ac, roughness: 0.95, polygonOffset: 2 }));
  addFlat(paving, () => mats.surface('paving', { tint: 0xe8ddd0, roughness: 0.9, polygonOffset: 2.5 }));
  addFlat(court, () => mats.plain(0x3d7f62, { roughness: 0.85, polygonOffset: 2.5 }));
  addFlat(courtLines, () => mats.plain(0xf2f2ec, { roughness: 0.8, polygonOffset: 3.5 }));
  addFlat(sidewalk, () => mats.surface('concrete', { tint: 0xb9b4a8, roughness: 0.95, polygonOffset: 3 }));
  addFlat(ballast, () => mats.surface('gravel', { tint: 0xb9ad9f, roughness: 1, polygonOffset: 3 }));
  addFlat(asphalt, () => {
    const tarmac = mats.surface('tarmac', { tint: 0xcfcac2, roughness: 0.9, polygonOffset: 4 });
    if (!rural) return tarmac;
    const worn = crumbling(tarmac.clone()); // no kerbs out here
    disposables.push(worn);
    return worn;
  });
  addFlat(marks, () => mats.plain(0xf0eee2, { roughness: 0.8, polygonOffset: 5 }));
  addFlat(sleepers, () => mats.plain(0x5b4636, { roughness: 0.9, polygonOffset: 5 }));
  addFlat(deck, () => mats.plain(0x4c70a8, { roughness: 0.7 }));
  addFlat(platformEdge, () => mats.plain(0xe8c440, { roughness: 0.7, polygonOffset: 1 }));

  const wet = buildWater(bodies, sites, mats, disposables);
  wet.forEach((o) => group.add(o));

  const blockers: THREE.Object3D[] = [];
  const addSolid = (b: MeshBuilder, m: () => THREE.Material, cast = true) => {
    if (b.empty) return;
    const geo = b.build();
    const mesh = new THREE.Mesh(geo, m());
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.push(geo);
  };
  addSolid(raised, () => mats.surface('concrete', { tint: 0xd4d0c4, roughness: 0.9 }));
  addSolid(bridges, () => mats.surface('concrete', { tint: 0xcac6ba, roughness: 0.92 }));
  addSolid(steel, () => mats.plain(0xb9bec4, { roughness: 0.3, metalness: 1 }), false);
  addSolid(fenceWood, () => mats.surface('wood', { tint: 0xc9a27a, roughness: 0.9 }));
  addSolid(metal, () => mats.plain(0x2b3a34, { roughness: 0.42, metalness: 0.75 }));
  addSolid(lampHeads, () => mats.lampHead(), false);
  addSolid(wood, () => mats.surface('wood', { tint: 0xe0b98c, roughness: 0.75 }));
  addSolid(hedge, () => mats.surface('lawn', { tint: 0x9fc48a, roughness: 1 }));
  addSolid(binGreen, () => mats.plain(0x2f6b4a, { roughness: 0.6 }));
  addSolid(gate, () => mats.surface('plaster', { tint: 0xb4514a, roughness: 0.85, weather: 'wall' }));
  if (!gate.empty) blockers.push(group.children[group.children.length - 1]!);
  addSolid(gateTrim, () => mats.surface('concrete', { tint: 0xf0e6d2, roughness: 0.85 }));
  addSolid(leaves, () => mats.surface('lawn', { tint: 0xe4ffc4, roughness: 1 }));
  addSolid(railings, () => mats.plain(0x23262a, { roughness: 0.6, metalness: 0.5 }));
  addSolid(whitewash, () => mats.surface('plaster', { tint: 0xf4f1e8, roughness: 0.9, weather: 'wall' }));
  const parked = buildBikes(bikes, mats);
  if (parked) group.add(parked);
  for (const [b, colour] of [[canopyBlue, 0x4e78a8], [canopyRed, 0xb04a3c]] as const) {
    if (b.empty) continue;
    const m = new THREE.MeshStandardMaterial({ color: colour, roughness: 0.5, metalness: 0.3, transparent: true, opacity: 0.42, depthWrite: false });
    const mesh = new THREE.Mesh(b.build(), m);
    mesh.castShadow = true;
    mesh.renderOrder = 1;
    group.add(mesh);
    disposables.push(mesh.geometry, m);
  }

  // painted boards and the flag
  for (const bd of boards) {
    const tex = signTexture(bd.text, bd.w / bd.h, bd.bg);
    const mat = mats.sign(tex);
    const mesh = new THREE.Mesh(signBoard(bd.w, bd.h), mat);
    mesh.position.set(bd.x, bd.y, bd.z);
    mesh.rotation.y = bd.turn ?? 0;
    mesh.castShadow = true;
    group.add(mesh);
    disposables.push(mesh.geometry);
  }

  // everything without a 3D model yet stands up as a painted cut-out
  const texLoader = new THREE.TextureLoader();
  const spriteMats = new Map<string, THREE.SpriteMaterial>();
  for (const pr of sprites) {
    let m = spriteMats.get(pr.img);
    if (!m) {
      const t = texLoader.load(pr.img);
      t.colorSpace = THREE.SRGBColorSpace;
      t.magFilter = THREE.NearestFilter;
      m = new THREE.SpriteMaterial({ map: t, alphaTest: 0.5, transparent: false });
      spriteMats.set(pr.img, m);
      disposables.push(t, m);
    }
    const s = new THREE.Sprite(m);
    s.center.set(0.5, 0);
    s.scale.set(pr.w, pr.h, 1);
    s.position.set(pr.x + pr.w / 2, levelAt(bodies, pr.x + pr.w / 2, pr.y + pr.h / 2), pr.y + pr.h - 0.3);
    group.add(s);
  }

  // ---------------------------------------------------------------- trees
  const woods = plantTrees(trees, mats, disposables);
  group.add(woods.root);
  const shedding: Shedding[] = trees.filter((t) => t.flower !== undefined).map((t) => ({ x: t.x, z: t.z, height: GROWN_HEIGHT * t.s, colour: BLOSSOMS[t.flower!]! }));
  const petals = fallingPetals(shedding, 14);
  if (petals) { group.add(petals); disposables.push(petals.geometry, petals.material as THREE.Material); }

  const lanterns = buildLanterns(sites.lanterns);
  if (lanterns) { group.add(lanterns.group); disposables.push(lanterns); }

  // pools of light under the street lamps, switched on at night
  let lampGlow: THREE.Mesh | undefined;
  if (lampSpots.length) {
    const pools = new FlatBuilder(0.07, 1);
    for (const [x, z] of lampSpots) pools.rect(x - 2.6, z - 2.6, x + 2.6, z + 2.6);
    const geo = pools.build();
    const uv = geo.attributes.uv!;
    // each vertex's place in its lamp's square gives its corner of the glow texture
    const pos = geo.attributes.position!;
    for (let i = 0; i < uv.count; i++) {
      const [x, z] = lampSpots[Math.floor(i / 6)]!;
      uv.setXY(i, (pos.getX(i) - (x - 2.6)) / 5.2, (pos.getZ(i) - (z - 2.6)) / 5.2);
    }
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g2 = c.getContext('2d')!;
    const grad = g2.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,214,150,0.5)');
    grad.addColorStop(0.35, 'rgba(255,200,130,0.22)');
    grad.addColorStop(1, 'rgba(255,190,120,0)');
    g2.fillStyle = grad;
    g2.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    lampGlow = new THREE.Mesh(geo, m);
    lampGlow.visible = false;
    lampGlow.renderOrder = 2;
    group.add(lampGlow);
    disposables.push(geo, tex, m);
  }

  const models = placeModels(modelProps, group, blockers, mats);

  let lastT = 0;
  return {
    group,
    buildings,
    blockers,
    lampGlow,
    groves: woods.groves,
    lamps: lampSpots,
    water: { bodies, unseen: wet.filter((o) => o.userData.unmirrored) },
    mask,
    petals,
    night(on: boolean) { lanterns?.night(on); },
    update(time: number) {
      const dt = Math.min(0.1, (time - lastT) / 1000);
      lastT = time;
      windTime.value = time / 1000;
      models.update(dt);
    },
    dispose() {
      models.dispose();
      disposables.forEach((d) => d.dispose());
      group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) mesh.geometry.dispose();
        if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose(); // its per-instance buffers
      });
    },
  };
}

function mark(grid: Float32Array, w: number, h: number, x: number, y: number, v: number) {
  if (x >= 0 && y >= 0 && x < w && y < h) grid[y * w + x] = Math.max(grid[y * w + x]!, v);
}

/** Calls fn at points every `step` along the polyline, with the local direction. */
function alongLine(p: Pt[], step: number, fn: (x: number, z: number, ux: number, uz: number) => void) {
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i]!, b = p[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-3) continue;
    const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
    for (let d = 0; d <= len; d += step) fn(a[0] + ux * d, a[1] + uz * d, ux, uz);
  }
}

function dashes(b: FlatBuilder, p: Pt[], len: number, gap: number, width: number) {
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i]!, c = p[i + 1]!;
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (l < 1) continue;
    const ux = (c[0] - a[0]) / l, uz = (c[1] - a[1]) / l, nx = -uz * width / 2, nz = ux * width / 2;
    for (let d = gap / 2; d + len <= l; d += len + gap) {
      const x0 = a[0] + ux * d, z0 = a[1] + uz * d, x1 = x0 + ux * len, z1 = z0 + uz * len;
      b.polygon([[x0 + nx, z0 + nz], [x1 + nx, z1 + nz], [x1 - nx, z1 - nz], [x0 - nx, z0 - nz]]);
    }
  }
}

/** What holds a road up over water: a slab, railings at its edges, and piers standing on the bed. */
function bridge(b: MeshBuilder, p: Pt[], half: number, bed: number) {
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i]!, c = p[i + 1]!, l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (l < 0.5) continue;
    const ux = (c[0] - a[0]) / l, uz = (c[1] - a[1]) / l;
    // (a hair below the road's own surface, which lies on top of it)
    beam(b, a, c, -0.24, 0.25, half);
    // the underside
    const at = (d: number, s: number, y: number) => new THREE.Vector3(a[0] + ux * d - uz * s, y, a[1] + uz * d + ux * s);
    b.quad(at(0, -half, -0.24), at(l, -half, -0.24), at(l, half, -0.24), at(0, half, -0.24), [0, 0, l / 2, half]);
    for (const s of [-1, 1]) {
      const off = s * (half - 0.05), e = (d: number): Pt => [a[0] + ux * d - uz * off, a[1] + uz * d + ux * off];
      beam(b, e(0), e(l), 0.34, 0.06, 0.05);
      for (let d = 0.1; d < l; d += 0.8) { const q = e(d); b.box(q[0] - 0.04, 0, q[1] - 0.04, q[0] + 0.04, 0.34, q[1] + 0.04, 1); }
    }
    for (let d = 2.5; d < l - 1; d += 4.5) for (const s of [-0.65, 0.65]) {
      const x = a[0] + ux * d - uz * half * s, z = a[1] + uz * d + ux * half * s;
      b.box(x - 0.22, bed, z - 0.22, x + 0.22, -0.2, z + 0.22, 1.5);
    }
  }
}

/** A box-section beam from a to b at height y. */
function beam(b: MeshBuilder, a: Pt, c: Pt, y: number, h: number, half: number) {
  const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
  if (l < 1e-3) return;
  const nx = (-(c[1] - a[1]) / l) * half, nz = ((c[0] - a[0]) / l) * half;
  b.wall(a[0] + nx, a[1] + nz, c[0] + nx, c[1] + nz, y, y + h);
  b.wall(c[0] - nx, c[1] - nz, a[0] - nx, a[1] - nz, y, y + h);
  b.quad(new THREE.Vector3(a[0] + nx, y + h, a[1] + nz), new THREE.Vector3(c[0] + nx, y + h, c[1] + nz),
    new THREE.Vector3(c[0] - nx, y + h, c[1] - nz), new THREE.Vector3(a[0] - nx, y + h, a[1] - nz), [0, 0, 1, 1]);
}

function rail(b: MeshBuilder, p: Pt[], off: number) {
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[i]!, c = p[i + 1]!;
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (l < 1e-3) continue;
    const nx = (-(c[1] - a[1]) / l) * off, nz = ((c[0] - a[0]) / l) * off;
    beam(b, [a[0] + nx, a[1] + nz], [c[0] + nx, c[1] + nz], 0.045, 0.05, 0.022);
  }
}

/** Frees the GPU copies of textures every outdoor scene shares (they upload again when next drawn). */
export function releaseSceneTextures() {
  flagTex?.dispose();
  releaseFoliageTextures();
}

let flagTex: THREE.CanvasTexture | null = null;
function flagTexture() {
  if (flagTex) return flagTex;
  const c = document.createElement('canvas');
  c.width = 96; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ff9933'; g.fillRect(0, 0, 96, 22);
  g.fillStyle = '#ffffff'; g.fillRect(0, 21, 96, 22);
  g.fillStyle = '#138808'; g.fillRect(0, 42, 96, 22);
  g.strokeStyle = '#000080'; g.lineWidth = 1.5;
  g.beginPath(); g.arc(48, 32, 8, 0, Math.PI * 2); g.stroke();
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI; g.beginPath(); g.moveTo(48 - Math.cos(a) * 8, 32 - Math.sin(a) * 8); g.lineTo(48 + Math.cos(a) * 8, 32 + Math.sin(a) * 8); g.stroke(); }
  flagTex = new THREE.CanvasTexture(c);
  flagTex.colorSpace = THREE.SRGBColorSpace;
  return flagTex;
}

// ------------------------------------------------------------------ trees

/**
 * A canopy: a dark core for each bough, wrapped in cards of leaves. Every vertex's normal points
 * away from the middle of the tree, so the crown is lit as one soft volume rather than as flat cards.
 */
function canopyGeometry(blobs: { x: number; y: number; z: number; rx: number; ry: number }[], seed: number, cardsPerBlob: number, light = false) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [];
  let s = seed * 9973 + 1;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const cy = blobs.reduce((a, b) => a + b.y, 0) / blobs.length;
  const lowest = Math.min(...blobs.map((b) => b.y - b.ry)), highest = Math.max(...blobs.map((b) => b.y + b.ry));
  const push = (p: THREE.Vector3, u: number, v: number, shade: number) => {
    const n = new THREE.Vector3(p.x, (p.y - cy) * 0.9 + 0.35, p.z).normalize();
    pos.push(p.x, p.y, p.z);
    nor.push(n.x, n.y, n.z);
    uv.push(u, v);
    // darker underneath and inside, brightest on top where the sun lands
    const k = shade * (0.5 + 0.62 * ((p.y - lowest) / (highest - lowest)));
    col.push(k, k, k);
  };
  const up = new THREE.Vector3(0, 1, 0);
  for (const bl of blobs) {
    const core = new THREE.IcosahedronGeometry(light ? 1.12 : 1, light ? 0 : 1);
    const cp = core.attributes.position!;
    for (let v = 0; v < cp.count; v++) {
      push(new THREE.Vector3(bl.x + cp.getX(v) * bl.rx * 0.7, bl.y + cp.getY(v) * bl.ry * 0.7, bl.z + cp.getZ(v) * bl.rx * 0.7), 0.03, 0.03, 0.6);
    }
    core.dispose();
    for (let i = 0; i < cardsPerBlob; i++) {
      // a point on the bough's surface, and a card lying roughly along the surface there
      const dir = new THREE.Vector3(rnd() * 2 - 1, rnd() * 1.7 - 0.6, rnd() * 2 - 1).normalize();
      const centre = new THREE.Vector3(bl.x + dir.x * bl.rx * (0.78 + rnd() * 0.3), bl.y + dir.y * bl.ry * (0.78 + rnd() * 0.3), bl.z + dir.z * bl.rx * (0.78 + rnd() * 0.3));
      const facing = dir.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() * 0.9, rnd() - 0.5)).normalize();
      const t1 = new THREE.Vector3().crossVectors(facing, Math.abs(facing.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : up).normalize();
      const t2 = new THREE.Vector3().crossVectors(facing, t1);
      const half = (light ? 1.4 : 1) * (0.34 + rnd() * 0.2) * Math.max(0.6, Math.min(bl.rx, bl.ry) / 0.5);
      const roll = rnd() * Math.PI * 2;
      const a = t1.clone().multiplyScalar(Math.cos(roll) * half).addScaledVector(t2, Math.sin(roll) * half);
      const b = t1.clone().multiplyScalar(-Math.sin(roll) * half).addScaledVector(t2, Math.cos(roll) * half);
      const corners = [centre.clone().sub(a).sub(b), centre.clone().add(a).sub(b), centre.clone().add(a).add(b), centre.clone().sub(a).add(b)];
      const shade = 0.82 + rnd() * 0.36;
      const uvs: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
      for (const k of [0, 1, 2, 0, 2, 3]) push(corners[k]!, uvs[k]![0], uvs[k]![1], shade);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

const SHADE_TREE = [{ x: 0, y: 1.55, z: 0, rx: 0.78, ry: 0.6 }, { x: 0.42, y: 1.35, z: 0.2, rx: 0.52, ry: 0.42 }, { x: -0.4, y: 1.4, z: -0.18, rx: 0.56, ry: 0.44 }, { x: 0.05, y: 1.95, z: -0.1, rx: 0.5, ry: 0.38 }];
const TALL_TREE = [{ x: 0, y: 1.5, z: 0, rx: 0.4, ry: 0.85 }, { x: 0.05, y: 2.25, z: 0.03, rx: 0.3, ry: 0.6 }];

function plantTrees(trees: Tree[], mats: Materials, disposables: { dispose(): void }[]) {
  const trunkGeo = [new THREE.CylinderGeometry(0.055, 0.1, 1.1, 6, 1), new THREE.CylinderGeometry(0.045, 0.085, 1.0, 6, 1)];
  trunkGeo[0]!.translate(0, 0.55, 0);
  trunkGeo[1]!.translate(0, 0.5, 0);
  const canopyGeo = [
    // spreading shade tree (neem, mango, peepal)
    canopyGeometry(SHADE_TREE, 1, 30),
    // tall, narrow tree (ashoka, eucalyptus)
    canopyGeometry(TALL_TREE, 2, 46),
  ];
  // the same crowns with a third of the triangles, for the distance
  const farTrunks = [new THREE.CylinderGeometry(0.055, 0.1, 1.1, 4, 1, true), new THREE.CylinderGeometry(0.045, 0.085, 1.0, 4, 1, true)];
  farTrunks[0]!.translate(0, 0.55, 0);
  farTrunks[1]!.translate(0, 0.5, 0);
  const farCanopies = [canopyGeometry(SHADE_TREE, 1, 11, true), canopyGeometry(TALL_TREE, 2, 18, true)];
  const trunkMat = mats.surface('bark', { tint: 0x8a7560, roughness: 1 });
  const leafMat = () => leafyMaterial(leafTexture());
  const leafMats = [leafMat(), leafMat()];
  disposables.push(...trunkGeo, ...canopyGeo, ...farTrunks, ...farCanopies, ...leafMats);

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), colour = new THREE.Color(), bloom = new THREE.Color();

  // trees standing on their own are grown branch by branch; a few in flower
  const grown = [treeModel(3, GROWN_HEIGHT, 1.05), treeModel(8, GROWN_HEIGHT, 1.2), treeModel(12, GROWN_HEIGHT * 1.15, 0.72)];
  const grownLeaves = leafyMaterial(leafTexture()), grownFlowers = leafyMaterial(blossomTexture(), { alphaTest: 0.5, roughness: 0.75 }, 0.6);
  disposables.push(grownLeaves, grownFlowers);
  for (const g of grown) disposables.push(g.wood, g.leaves, g.flowers);
  const clumps = new Map<string, Grove>();
  const groveAt = (t: Tree) => {
    const i = Math.floor(t.x / GROVE), j = Math.floor(t.z / GROVE), key = `${i},${j}`;
    let g = clumps.get(key);
    if (!g) { g = { x: (i + 0.5) * GROVE, z: (j + 0.5) * GROVE, near: false, detailed: new THREE.Group(), simple: new THREE.Group() }; clumps.set(key, g); }
    return g;
  };
  const groves = new Map<string, { model: number; list: Tree[] }>();
  for (const t of trees) if (t.solo) {
    const model = t.species === 1 && t.flower === undefined ? 2 : t.tint < 0.5 ? 0 : 1;
    const key = `${Math.floor(t.x / GROVE)},${Math.floor(t.z / GROVE)},${model}`;
    let g = groves.get(key);
    if (!g) { g = { model, list: [] }; groves.set(key, g); }
    g.list.push(t);
  }
  for (const { model, list } of groves.values()) {
    const g = grown[model]!, inFlower = list.filter((t) => t.flower !== undefined);
    const stand = (geo: THREE.BufferGeometry, mat: THREE.Material, of: Tree[], tint?: (t: Tree) => void) => {
      if (!of.length) return;
      const mesh = new THREE.InstancedMesh(geo, mat, of.length);
      of.forEach((t, i) => {
        q.setFromAxisAngle(up, t.rot);
        m4.compose(new THREE.Vector3(t.x, 0, t.z), q, new THREE.Vector3(t.s, t.s * (0.92 + t.tint * 0.2), t.s));
        mesh.setMatrixAt(i, m4);
        if (tint) { tint(t); mesh.setColorAt(i, colour); }
      });
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      groveAt(list[0]!).detailed.add(mesh);
    };
    stand(g.wood, trunkMat, list);
    stand(g.leaves, grownLeaves, list, (t) => colour.setHSL(0.2 + t.tint * 0.075, 0.36 + ((t.tint * 7) % 1) * 0.16, 0.27 + ((t.tint * 3) % 1) * 0.1));
    stand(g.flowers, grownFlowers, inFlower, (t) => colour.setHex(BLOSSOMS[t.flower!]!));
  }

  // crowns of the forest nearby, and the light form of every tree for when its clump is far off
  const crowns = new Map<string, { list: Tree[]; near: boolean }>();
  for (const t of trees) for (const near of t.solo ? [false] : [true, false]) {
    const key = `${near}${Math.floor(t.x / GROVE)},${Math.floor(t.z / GROVE)},${t.species}`;
    let c = crowns.get(key);
    if (!c) { c = { list: [], near }; crowns.set(key, c); }
    c.list.push(t);
  }
  for (const { list, near } of crowns.values()) {
    const sp = list[0]!.species;
    const trunk = new THREE.InstancedMesh((near ? trunkGeo : farTrunks)[sp]!, trunkMat, list.length);
    const leaves = new THREE.InstancedMesh((near ? canopyGeo : farCanopies)[sp]!, leafMats[sp]!, list.length);
    list.forEach((t, i) => {
      q.setFromAxisAngle(up, t.rot);
      m4.compose(new THREE.Vector3(t.x, 0, t.z), q, new THREE.Vector3(t.s, t.s * (0.9 + t.tint * 0.25), t.s));
      trunk.setMatrixAt(i, m4);
      leaves.setMatrixAt(i, m4);
      // deep greens through olive, the dry-season foliage of central India
      colour.setHSL(0.2 + t.tint * 0.075, 0.36 + (t.tint * 7 % 1) * 0.16, sp === 0 ? 0.3 + (t.tint * 3 % 1) * 0.1 : 0.25 + (t.tint * 5 % 1) * 0.09);
      if (t.flower !== undefined) colour.lerp(bloom.setHex(BLOSSOMS[t.flower]!), 0.5); // its blossom, seen from far off
      leaves.setColorAt(i, colour);
    });
    for (const m of [trunk, leaves]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
      const g = groveAt(list[0]!);
      (near ? g.detailed : g.simple).add(m);
    }
    if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
  }
  const root = new THREE.Group(), clumped = [...clumps.values()];
  for (const g of clumped) { g.detailed.visible = false; root.add(g.detailed, g.simple); }
  // trees never move: work their matrices out once, not for thousands of meshes every frame
  root.updateMatrixWorld(true);
  root.updateMatrixWorld = () => {};
  return { root, groves: clumped };
}
