import * as THREE from 'three';
import { BuiltBuilding, buildBuilding, signTexture } from './buildings';
import { FlatBuilder, MeshBuilder, Pt, hash2, noise2 } from './geometry';
import { Materials } from './materials';
import type { SceneData, SceneProp } from './types';
import { hasModel, placeModels, type ModelProp } from './models';
import { makeBike } from './vehicles';

const windTime = { value: 0 };
const EXT = 44;          // woodland continues this many tiles past the map edge
const GROUND_EXT = 220;  // and bare ground far beyond that, lost in the haze before it ends
const CHUNK = 32;        // trees are instanced per chunk so off-screen ones are culled

export interface BuiltWorld {
  group: THREE.Group;
  buildings: BuiltBuilding[];
  /** solid things the camera should not sit behind (gates, vehicles): it moves in closer instead */
  blockers?: THREE.Object3D[];
  /** pools of lamplight on the ground, shown after dark */
  lampGlow?: THREE.Object3D;
  /** many small meshes (tree chunks): hidden when wholly beyond the fog, where they'd only cost triangles */
  farCull?: THREE.InstancedMesh[];
  update(time: number): void;
  dispose(): void;
}

interface Tree { x: number; z: number; s: number; rot: number; species: 0 | 1; tint: number }

export function buildWorld(scene: SceneData, mats: Materials): BuiltWorld {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const W = scene.width, H = scene.height;

  // ---------------------------------------------------------------- flat ground layers
  const layer = (y: number, uv: number) => new FlatBuilder(y, uv);
  const lawn = layer(0.012, 2.2), paving = layer(0.02, 1.6), parking = layer(0.018, 2.5);
  const sidewalk = layer(0.024, 2.2), asphalt = layer(0.032, 2.6), marks = layer(0.04, 1);
  const court = layer(0.022, 1), courtLines = layer(0.03, 1), field = layer(0.012, 2), sand = layer(0.008, 3);
  const dirt = layer(0.014, 2.4), water = layer(0.02, 6), shore = layer(0.012, 3), ballast = layer(0.03, 1.2);
  const sleepers = layer(0.045, 1), deck = layer(0.11, 1), platformEdge = layer(0.262, 1);
  const raised = new MeshBuilder(), steel = new MeshBuilder(), fenceWood = new MeshBuilder();

  const forest = new Float32Array(W * H); // how wooded each tile is, for the ground colour
  const trees: Tree[] = [];
  const addTree = (x: number, z: number, species: 0 | 1, seed: number, scale = 1) => {
    trees.push({ x, z, species, s: scale * (0.8 + hash2(seed, 1) * 0.5), rot: hash2(seed, 2) * Math.PI * 2, tint: hash2(seed, 3) });
  };

  for (const f of scene.features) {
    const p = f.p;
    switch (f.k) {
      case 'lawn': lawn.polygon(p); break;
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
        shore.ribbon(p, 0.9, false);
        water.polygon(p);
        break;
      }
      case 'road': {
        const w = f.w ?? 2;
        sidewalk.ribbon(p, w + 2);
        asphalt.ribbon(p, w);
        if (w >= 3) dashes(marks, p, 0.5, 0.5, 0.07);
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

  // ---------------------------------------------------------------- buildings
  const buildings: BuiltBuilding[] = [];
  const doorByName = new Map(scene.doors.map((d) => [d.n, d]));
  for (const f of scene.features) {
    if (f.k !== 'building') continue;
    const door = f.n ? doorByName.get(f.n) : undefined;
    const b = buildBuilding(f, mats, door);
    if (!b) continue;
    buildings.push(b);
    group.add(b.group);
  }
  // a paved landing and path in front of every door
  for (const d of scene.doors) paving.rect(d.x - 0.4, d.y + 1.0, d.x + 2.4, d.y + 5);

  // ---------------------------------------------------------------- props
  const metal = new MeshBuilder(), lampHeads = new MeshBuilder(), wood = new MeshBuilder();
  const hedge = new MeshBuilder(), binGreen = new MeshBuilder(), gate = new MeshBuilder();
  const canopyBlue = new MeshBuilder(), canopyRed = new MeshBuilder();
  const sprites: SceneProp[] = [];
  const modelProps: ModelProp[] = [];
  const boards: { text: string; x: number; z: number; w: number; h: number; y: number; bg?: string }[] = [];
  const lampSpots: Pt[] = [];

  for (const pr of scene.props) {
    const k = pr.k;
    const seed = pr.x * 733 + pr.y * 131;
    if (k === 'tree-a' || k === 'tree-b') {
      addTree(pr.x + 0.5, pr.y + 1.5, k === 'tree-a' ? 0 : 1, seed);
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
      metal.box(x - 0.035, 0, z - 0.035, x + 0.035, 2.0, z + 0.035);
      metal.box(x - 0.07, 0, z - 0.07, x + 0.07, 0.12, z + 0.07);
      metal.box(x - 0.03, 1.96, z - 0.03, x + 0.03, 2.0, z + 0.42);
      lampHeads.box(x - 0.07, 1.9, z + 0.3, x + 0.07, 1.95, z + 0.5);
      lampSpots.push([x, z + 0.4]);
    } else if (k === 'bench' || k === 'platform-bench' || k === 'bench-long') {
      const x0 = pr.x + 0.2, x1 = pr.x + pr.w - 0.2, z = pr.y + pr.h - 0.5;
      for (let s = 0; s < 3; s++) wood.box(x0, 0.25, z - 0.2 + s * 0.13, x1, 0.28, z - 0.09 + s * 0.13, 1.5);
      for (let s = 0; s < 2; s++) wood.box(x0, 0.36 + s * 0.13, z - 0.27, x1, 0.46 + s * 0.13, z - 0.24, 1.5);
      for (const lx of [x0 + 0.12, x1 - 0.12]) {
        metal.box(lx - 0.025, 0, z - 0.26, lx + 0.025, 0.6, z - 0.22);
        metal.box(lx - 0.025, 0, z + 0.12, lx + 0.025, 0.25, z + 0.16);
        metal.box(lx - 0.025, 0.22, z - 0.26, lx + 0.025, 0.25, z + 0.16);
      }
    } else if (hasModel(k)) {
      modelProps.push({ key: k, x: pr.x, y: pr.y, w: pr.w, h: pr.h, seed: Math.abs(seed) });
    } else if (k === 'bike' || k.startsWith('scooter')) {
      const colour = k === 'scooter-red' ? 0xb73a34 : k === 'scooter-blue' ? 0x2f5fa8 : [0x1d1f22, 0x7b1e1e, 0x23405e][Math.floor(hash2(seed, 5) * 3)]!;
      group.add(makeBike(mats, colour, pr.x + 0.5, pr.y + 0.5, (hash2(seed, 6) - 0.5) * 0.3));
    } else if (k === 'bin') {
      binGreen.box(pr.x + 0.32, 0, pr.y + 0.4, pr.x + 0.68, 0.42, pr.y + 0.76);
    } else if (k === 'hedge') {
      hedge.box(pr.x + 0.04, 0, pr.y + 0.1, pr.x + 0.96, 0.42, pr.y + 0.9, 1.2);
    } else if (k.startsWith('gate-arch')) {
      const x0 = pr.x + 0.1, x1 = pr.x + pr.w - 0.1, z = pr.y + pr.h - 0.5;
      for (const px of [x0, x1 - 0.45]) gate.box(px, 0, z - 0.22, px + 0.45, 2.35, z + 0.22, 2);
      gate.box(x0 - 0.1, 2.0, z - 0.26, x1 + 0.1, 2.62, z + 0.26, 2);
      boards.push({ text: pr.t ?? '', x: (x0 + x1) / 2, z: z + 0.27, w: x1 - x0 - 0.7, h: 0.5, y: 2.31, bg: '#8c3430' });
    } else if (k === 'gate-pillar') {
      gate.box(pr.x + 0.25, 0, pr.y + 1.25, pr.x + 0.75, 1.5, pr.y + 1.75, 2);
    } else if (k === 'flag') {
      const x = pr.x + 0.5, z = pr.y + 1.5;
      metal.box(x - 0.025, 0, z - 0.025, x + 0.025, 3.0, z + 0.025);
      boards.push({ text: '', x: x + 0.38, z, w: 0.7, h: 0.46, y: 2.7, bg: 'flag' });
    } else if (k === 'canopy' || k === 'canopy-red') {
      // a platform shelter: sheet roof on posts, see-through from above so people under it stay visible
      const roofs = k === 'canopy' ? canopyBlue : canopyRed;
      roofs.box(pr.x - 0.05, 1.62, pr.y - 0.05, pr.x + pr.w + 0.05, 1.68, pr.y + pr.h + 0.05);
      for (const px of [pr.x + 0.15, pr.x + pr.w - 0.15]) metal.box(px - 0.04, 0, pr.y + pr.h / 2 - 0.04, px + 0.04, 1.62, pr.y + pr.h / 2 + 0.04);
    } else if (k === 'door') {
      // drawn by the building's entrance
    } else if (pr.t || k === 'sign-hostels' || k === 'sign-welcome' || k === 'notice-board' || k === 'board') {
      const nearDoor = scene.doors.some((d) => Math.abs(d.x - pr.x) <= 3 && Math.abs(d.y - pr.y) <= 2);
      if (k.startsWith('sign:') && nearDoor) continue; // the entrance carries the building's name
      const text = pr.t ?? ({ 'sign-hostels': 'HOSTELS', 'sign-welcome': 'WELCOME', 'notice-board': 'NOTICE BOARD', board: 'INFORMATION' } as Record<string, string>)[k] ?? '';
      const cx = pr.x + pr.w / 2, z = pr.y + pr.h - 0.5, w = Math.max(1.3, pr.w - 0.5);
      for (const px of [cx - w / 2 + 0.06, cx + w / 2 - 0.06]) metal.box(px - 0.03, 0, z - 0.03, px + 0.03, 1.15, z + 0.03);
      boards.push({ text: text.toUpperCase(), x: cx, z: z + 0.035, w, h: 0.5, y: 0.9, bg: k === 'notice-board' ? '#5b3a24' : undefined });
    } else {
      sprites.push(pr);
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
    guv.setXY(i, x / 3.2, z / 3.2);
    // broad sun-bleached and lush patches, plus leaf litter and bare earth under the trees
    const macro = 0.86 + 0.26 * noise2(x / 13, z / 13, 5) + 0.1 * noise2(x / 4.1, z / 4.1, 9);
    const dry = noise2(x / 21, z / 21, 17);
    const wd = wooded(x, z);
    let r = macro * (1.0 + 0.16 * dry), g = macro * (1.0 - 0.02 * dry), b = macro * (0.9 - 0.12 * dry);
    r *= 1 - 0.34 * wd; g *= 1 - 0.42 * wd; b *= 1 - 0.5 * wd;
    colours[i * 3] = r; colours[i * 3 + 1] = g; colours[i * 3 + 2] = b;
  }
  ground.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  const groundMesh = new THREE.Mesh(ground, mats.surface('grass', { vertexColors: true, roughness: 1, normalScale: 0.8 }));
  groundMesh.receiveShadow = true;
  group.add(groundMesh);
  disposables.push(ground);

  const addFlat = (b: FlatBuilder, m: THREE.Material) => {
    if (b.empty) return;
    const geo = b.build();
    const mesh = new THREE.Mesh(geo, m);
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.push(geo);
    return mesh;
  };
  addFlat(sand, mats.surface('plaster2', { tint: 0xdcc690, roughness: 1, polygonOffset: 1 }));
  addFlat(lawn, mats.surface('lawn', { tint: 0xd4ecb8, roughness: 1, polygonOffset: 1 }));
  addFlat(field, mats.surface('lawn', { tint: 0xd8dc7a, roughness: 1, polygonOffset: 1 }));
  addFlat(dirt, mats.surface('dirt', { tint: 0xd9b68a, roughness: 1, polygonOffset: 1.5 }));
  addFlat(shore, mats.surface('plaster2', { tint: 0xcdb98a, roughness: 1, polygonOffset: 1.5 }));
  addFlat(parking, mats.surface('asphalt', { bright: 1.9, roughness: 0.95, polygonOffset: 2 }));
  addFlat(paving, mats.surface('paving', { tint: 0xe8ddd0, roughness: 0.9, polygonOffset: 2.5 }));
  addFlat(court, mats.plain(0x3d7f62, { roughness: 0.85, polygonOffset: 2.5 }));
  addFlat(courtLines, mats.plain(0xf2f2ec, { roughness: 0.8, polygonOffset: 3.5 }));
  addFlat(sidewalk, mats.surface('concrete', { tint: 0xb9b4a8, roughness: 0.95, polygonOffset: 3 }));
  addFlat(ballast, mats.surface('gravel', { tint: 0xb9ad9f, roughness: 1, polygonOffset: 3 }));
  addFlat(asphalt, mats.surface('asphalt', { bright: 1.65, roughness: 0.9, polygonOffset: 4 }));
  addFlat(marks, mats.plain(0xf0eee2, { roughness: 0.8, polygonOffset: 5 }));
  addFlat(sleepers, mats.plain(0x5b4636, { roughness: 0.9, polygonOffset: 5 }));
  addFlat(deck, mats.plain(0x4c70a8, { roughness: 0.7 }));
  addFlat(platformEdge, mats.plain(0xe8c440, { roughness: 0.7, polygonOffset: 1 }));

  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x2f6f86, roughness: 0.12, metalness: 0.35, normalMap: mats.texture('plaster2-n', false),
    transparent: true, opacity: 0.93, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  waterMat.normalScale.set(0.55, 0.55);
  waterMat.envMapIntensity = 1.4;
  addFlat(water, waterMat);
  disposables.push(waterMat);

  const blockers: THREE.Object3D[] = [];
  const addSolid = (b: MeshBuilder, m: THREE.Material, cast = true) => {
    if (b.empty) return;
    const geo = b.build();
    const mesh = new THREE.Mesh(geo, m);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.push(geo);
  };
  addSolid(raised, mats.surface('concrete', { tint: 0xd4d0c4, roughness: 0.9 }));
  addSolid(steel, mats.plain(0xb9bec4, { roughness: 0.35, metalness: 0.9 }), false);
  addSolid(fenceWood, mats.surface('wood', { tint: 0xc9a27a, roughness: 0.9 }));
  addSolid(metal, mats.plain(0x2b3a34, { roughness: 0.5, metalness: 0.6 }));
  addSolid(lampHeads, mats.lampHead(), false);
  addSolid(wood, mats.surface('wood', { tint: 0xe0b98c, roughness: 0.75 }));
  addSolid(hedge, mats.surface('lawn', { tint: 0x9fc48a, roughness: 1 }));
  addSolid(binGreen, mats.plain(0x2f6b4a, { roughness: 0.6 }));
  addSolid(gate, mats.surface('plaster', { tint: 0xb4514a, roughness: 0.85 }));
  if (!gate.empty) blockers.push(group.children[group.children.length - 1]!);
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
    const tex = bd.bg === 'flag' ? flagTexture() : signTexture(bd.text, bd.w / bd.h, bd.bg);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.65, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(bd.w, bd.h), mat);
    mesh.position.set(bd.x, bd.y, bd.z);
    mesh.castShadow = true;
    group.add(mesh);
    disposables.push(mesh.geometry, mat);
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
    s.position.set(pr.x + pr.w / 2, 0, pr.y + pr.h - 0.3);
    group.add(s);
  }

  // ---------------------------------------------------------------- trees
  const treeMeshes = plantTrees(trees, mats, disposables);
  treeMeshes.forEach((m) => group.add(m));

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
    grad.addColorStop(0, 'rgba(255,214,150,0.85)');
    grad.addColorStop(0.35, 'rgba(255,200,130,0.4)');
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

  const models = placeModels(modelProps, group, blockers);

  let lastT = 0;
  return {
    group,
    buildings,
    blockers,
    lampGlow,
    farCull: treeMeshes,
    update(time: number) {
      const dt = Math.min(0.1, (time - lastT) / 1000);
      lastT = time;
      const n = waterMat.normalMap!;
      n.offset.x += dt * 0.012;
      n.offset.y += dt * 0.02;
      windTime.value = time / 1000;
      models.update(dt);
    },
    dispose() {
      models.dispose();
      disposables.forEach((d) => d.dispose());
      group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) mesh.geometry.dispose();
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
  leafTex?.dispose();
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

/** Leaf clusters on a transparent sheet; the bottom-left corner is solid, for the canopy's core. */
let leafTex: THREE.CanvasTexture | null = null;
function leafTexture() {
  if (leafTex) return leafTex;
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 420; i++) {
    // leaves crowd the middle of the card and thin out towards its edge
    const a = rnd() * Math.PI * 2, r = Math.pow(rnd(), 0.62) * size * 0.46;
    const x = size / 2 + Math.cos(a) * r, y = size / 2 + Math.sin(a) * r;
    const len = 6 + rnd() * 6, wid = len * (0.4 + rnd() * 0.2);
    const l = 165 + Math.floor(rnd() * 90);
    g.save();
    g.translate(x, y);
    g.rotate(rnd() * Math.PI * 2);
    g.fillStyle = `rgb(${l - 12},${l},${l - 22})`;
    g.beginPath();
    g.ellipse(0, 0, len, wid, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  g.fillStyle = 'rgb(120,128,112)';
  g.fillRect(0, size - 18, 18, 18);
  leafTex = new THREE.CanvasTexture(c);
  leafTex.colorSpace = THREE.SRGBColorSpace;
  leafTex.anisotropy = 4;
  return leafTex;
}

/**
 * A canopy: a dark core for each bough, wrapped in cards of leaves. Every vertex's normal points
 * away from the middle of the tree, so the crown is lit as one soft volume rather than as flat cards.
 */
function canopyGeometry(blobs: { x: number; y: number; z: number; rx: number; ry: number }[], seed: number, cardsPerBlob: number) {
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
    const core = new THREE.IcosahedronGeometry(1, 1);
    const cp = core.attributes.position!;
    for (let v = 0; v < cp.count; v++) {
      push(new THREE.Vector3(bl.x + cp.getX(v) * bl.rx * 0.7, bl.y + cp.getY(v) * bl.ry * 0.7, bl.z + cp.getZ(v) * bl.rx * 0.7), 0.03, 0.03, 0.5);
    }
    core.dispose();
    for (let i = 0; i < cardsPerBlob; i++) {
      // a point on the bough's surface, and a card lying roughly along the surface there
      const dir = new THREE.Vector3(rnd() * 2 - 1, rnd() * 1.7 - 0.6, rnd() * 2 - 1).normalize();
      const centre = new THREE.Vector3(bl.x + dir.x * bl.rx * (0.78 + rnd() * 0.3), bl.y + dir.y * bl.ry * (0.78 + rnd() * 0.3), bl.z + dir.z * bl.rx * (0.78 + rnd() * 0.3));
      const facing = dir.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() * 0.9, rnd() - 0.5)).normalize();
      const t1 = new THREE.Vector3().crossVectors(facing, Math.abs(facing.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : up).normalize();
      const t2 = new THREE.Vector3().crossVectors(facing, t1);
      const half = (0.34 + rnd() * 0.2) * Math.max(0.6, Math.min(bl.rx, bl.ry) / 0.5);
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

function plantTrees(trees: Tree[], mats: Materials, disposables: { dispose(): void }[]) {
  const trunkGeo = [new THREE.CylinderGeometry(0.055, 0.1, 1.1, 6, 1), new THREE.CylinderGeometry(0.045, 0.085, 1.0, 6, 1)];
  trunkGeo[0]!.translate(0, 0.55, 0);
  trunkGeo[1]!.translate(0, 0.5, 0);
  const canopyGeo = [
    // spreading shade tree (neem, mango, peepal)
    canopyGeometry([{ x: 0, y: 1.55, z: 0, rx: 0.78, ry: 0.6 }, { x: 0.42, y: 1.35, z: 0.2, rx: 0.52, ry: 0.42 }, { x: -0.4, y: 1.4, z: -0.18, rx: 0.56, ry: 0.44 }, { x: 0.05, y: 1.95, z: -0.1, rx: 0.5, ry: 0.38 }], 1, 30),
    // tall, narrow tree (ashoka, eucalyptus)
    canopyGeometry([{ x: 0, y: 1.5, z: 0, rx: 0.4, ry: 0.85 }, { x: 0.05, y: 2.25, z: 0.03, rx: 0.3, ry: 0.6 }], 2, 46),
  ];
  const trunkMat = mats.surface('bark', { tint: 0x8a7560, roughness: 1 });
  const leafMat = () => {
    const m = new THREE.MeshStandardMaterial({ map: leafTexture(), alphaTest: 0.42, side: THREE.DoubleSide, vertexColors: true, roughness: 0.88 });
    // keep the outward normals on both faces of a card (a flipped back face would go black)
    m.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#undef DOUBLE_SIDED\n#include <normal_fragment_begin>');
      // a light breeze: crowns sway a little, each tree out of step with its neighbours
      shader.uniforms.uTime = windTime;
      shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float swayPhase = instanceMatrix[3].x * 0.9 + instanceMatrix[3].z * 0.7;
        #else
          float swayPhase = 0.0;
        #endif
        float sway = max(0.0, position.y - 0.9);
        transformed.x += sin(uTime * 1.1 + swayPhase + position.y * 1.7) * 0.035 * sway;
        transformed.z += cos(uTime * 0.9 + swayPhase * 1.3 + position.x * 2.1) * 0.025 * sway;`);
    };
    return m;
  };
  const leafMats = [leafMat(), leafMat()];
  disposables.push(...trunkGeo, ...canopyGeo, ...leafMats);

  const chunks = new Map<string, Tree[]>();
  for (const t of trees) {
    const key = `${Math.floor(t.x / CHUNK)},${Math.floor(t.z / CHUNK)},${t.species}`;
    let list = chunks.get(key);
    if (!list) { list = []; chunks.set(key, list); }
    list.push(t);
  }
  const out: THREE.InstancedMesh[] = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), colour = new THREE.Color();
  for (const list of chunks.values()) {
    const sp = list[0]!.species;
    const trunk = new THREE.InstancedMesh(trunkGeo[sp]!, trunkMat, list.length);
    const leaves = new THREE.InstancedMesh(canopyGeo[sp]!, leafMats[sp]!, list.length);
    list.forEach((t, i) => {
      q.setFromAxisAngle(up, t.rot);
      m4.compose(new THREE.Vector3(t.x, 0, t.z), q, new THREE.Vector3(t.s, t.s * (0.9 + t.tint * 0.25), t.s));
      trunk.setMatrixAt(i, m4);
      leaves.setMatrixAt(i, m4);
      // deep greens through olive, the dry-season foliage of central India
      colour.setHSL(0.235 + t.tint * 0.085, 0.5 + (t.tint * 7 % 1) * 0.2, sp === 0 ? 0.25 + (t.tint * 3 % 1) * 0.1 : 0.2 + (t.tint * 5 % 1) * 0.09);
      leaves.setColorAt(i, colour);
    });
    for (const m of [trunk, leaves]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.instanceMatrix.needsUpdate = true;
      m.computeBoundingSphere();
      out.push(m);
    }
    if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
  }
  return out;
}
