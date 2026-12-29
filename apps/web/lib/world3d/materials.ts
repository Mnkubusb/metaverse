import * as THREE from 'three';
import { clonePatched } from './patch';
import { type Wear, weathered } from './weather';

const TEX = '/world3d/tex';
/** How brightly things glow after dark. */
const GLOW = { glass: 1.25, lamp: 6, sign: 0.55 };

/** Average of every packed map's roughness (tools/world3d/bake-textures.mjs centres them on it). */
export const ORM_MEAN = 0.7;

// What a surface looks like until its pictures arrive, or if they never do: mid grey, flat, unshaded,
// of average shine. (An empty texture reads as black: a mirror, in permanent shade.)
const STAND_IN = { colour: [128, 124, 116], relief: [128, 128, 255], packed: [255, Math.round(ORM_MEAN * 255), 128] };
const onePixel = ([r, g, b]: number[]) => {
  const data = new Uint8ClampedArray([r!, g!, b!, 255]);
  return typeof ImageData === 'undefined' ? { data, width: 1, height: 1 } : new ImageData(data, 1, 1);
};

type Load = (url: string, ok: (image: unknown) => void, bad: (err: unknown) => void) => void;
const download: Load = (url, ok, bad) => { new THREE.ImageLoader().load(url, ok, undefined, bad); };

/** Takes the detail maps off a material that brings its own relief, keeping its average shine. */
export function smooth<T extends THREE.MeshStandardMaterial>(m: T): T {
  if (m.roughnessMap) m.roughness *= ORM_MEAN;
  m.normalMap = m.roughnessMap = m.aoMap = null;
  return m;
}

// ------------------------------------------------------------------ what is behind the windows

/** Cells of the picture below, side by side; a window's glass shows one of them. */
export const WINDOW_CELLS = 8;
/** The ones with a light on. */
export const LIT_CELLS = [0, 1, 2, 3];
/** Rooms seen through their windows at night: tube light or a warm bulb, curtains, a shelf, someone's shadow. */
function roomsPicture() {
  const S = 48, w = S * WINDOW_CELLS, data = new Uint8Array(w * S * 4);
  const light = [[1, 0.78, 0.45], [0.82, 0.95, 1], [1, 0.70, 0.36], [1, 0.88, 0.62], [0.05, 0.07, 0.10], [0.03, 0.04, 0.06], [0.10, 0.07, 0.04], [0, 0, 0]];
  for (let y = 0; y < S; y++) for (let x = 0; x < w; x++) {
    const cell = Math.floor(x / S), u = (x % S) / S, v = y / S, c = light[cell]!;
    let l = 0.45 + 0.55 * Math.exp(-((u - 0.5) ** 2 * 5 + (v - 1.05) ** 2 * 2.2)); // brightest under the ceiling light
    if (cell === 1) l = 0.5 + 0.35 * v + (v > 0.86 && v < 0.92 && u > 0.2 && u < 0.8 ? 0.6 : 0); // a tube on the far wall
    if (cell === 0 && (u < 0.24 || u > 0.76)) l *= 0.45 + 0.2 * Math.sin(u * 90); // curtains drawn aside
    if (cell === 2) l *= 0.62 + 0.16 * Math.sin(u * 62) + 0.06 * Math.sin(u * 131); // drawn shut
    if (cell === 3 && ((v < 0.34 && u > 0.55 && u < 0.95) || Math.hypot((u - 0.3) * 1.2, v - 0.52) < 0.09 || (v < 0.44 && Math.abs(u - 0.3) < 0.14))) l *= 0.3; // a cupboard, a person
    data.set([c[0]! * l * 255, c[1]! * l * 255, c[2]! * l * 255, 255].map((k) => Math.min(255, k)), (y * w + x) * 4);
  }
  const t = new THREE.DataTexture(data, w, S);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Loads and caches the PBR texture sets (CC0: ambientCG and Poly Haven) and the materials built from them. */
export class Materials {
  private textures = new Map<string, THREE.Texture>();
  private cache = new Map<string, THREE.Material>();
  private rooms: THREE.Texture | null = null;
  private night = false;
  private gone = false;
  /** 1 while surfaces work out their fine detail, 0 on the lowest quality step (read by their shaders every frame) */
  readonly detail = { value: 1 };
  constructor(private anisotropy: number, private load: Load = download) {}

  setDetail(on: boolean) { this.detail.value = on ? 1 : 0; }

  texture(name: string, srgb: boolean) {
    const key = `${name}:${srgb}`;
    let t = this.textures.get(key);
    if (!t) {
      const made = t = new THREE.Texture(onePixel(name.endsWith('-n') ? STAND_IN.relief : name.endsWith('-orm') ? STAND_IN.packed : STAND_IN.colour) as unknown as HTMLImageElement);
      t.name = name;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = this.anisotropy;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.needsUpdate = true;
      this.textures.set(key, t);
      this.load(`${TEX}/${name}.jpg`, (image) => {
        if (this.gone) return;
        made.dispose(); // the card's copy has the stand-in's size, which can't change
        made.image = image;
        made.needsUpdate = true;
      }, (err) => console.warn('texture failed to load', name, err));
    }
    return t;
  }

  /** A textured standard material: colour, relief, and shading and shine that vary over the surface
   *  (`roughness` is their average). `tint` multiplies the colour map. UVs are in tiles, so the
   *  geometry decides how big the texture appears. */
  surface(name: string, opts: { tint?: number; bright?: number; roughness?: number; metalness?: number; normalScale?: number; vertexColors?: boolean; polygonOffset?: number; /** worn by the weather (weather.ts) */ weather?: Wear } = {}) {
    const key = `surface:${name}:${JSON.stringify(opts)}`;
    let m = this.cache.get(key) as THREE.MeshStandardMaterial | undefined;
    if (!m) {
      const packed = this.texture(`${name}-orm`, false);
      m = new THREE.MeshStandardMaterial({
        map: this.texture(name, true),
        normalMap: this.texture(`${name}-n`, false),
        roughnessMap: packed, // its green
        aoMap: packed,        // and red
        color: opts.tint ?? 0xffffff,
        roughness: (opts.roughness ?? 0.95) / ORM_MEAN,
        metalness: opts.metalness ?? 0,
        vertexColors: !!opts.vertexColors,
      });
      if (opts.bright) m.color.multiplyScalar(opts.bright); // lift a dark photo texture
      const s = opts.normalScale ?? 1;
      m.normalScale.set(s, s);
      if (opts.polygonOffset) {
        // flat layers stacked on the ground (paths over grass, markings over asphalt)
        m.polygonOffset = true;
        m.polygonOffsetFactor = -opts.polygonOffset;
        m.polygonOffsetUnits = -opts.polygonOffset * 2;
      }
      if (opts.weather) weathered(m, opts.weather, this.detail);
      this.cache.set(key, m);
    }
    return m;
  }

  plain(color: number, opts: { roughness?: number; metalness?: number; emissive?: number; emissiveIntensity?: number; side?: THREE.Side; polygonOffset?: number; envMapIntensity?: number; weather?: Wear } = {}) {
    const key = `plain:${color}:${JSON.stringify(opts)}`;
    let m = this.cache.get(key) as THREE.MeshStandardMaterial | undefined;
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color, roughness: opts.roughness ?? 0.8, metalness: opts.metalness ?? 0,
        emissive: opts.emissive ?? 0x000000, emissiveIntensity: opts.emissiveIntensity ?? 1,
        side: opts.side ?? THREE.FrontSide,
      });
      if (opts.envMapIntensity !== undefined) m.envMapIntensity = opts.envMapIntensity;
      if (opts.polygonOffset) {
        m.polygonOffset = true;
        m.polygonOffsetFactor = -opts.polygonOffset;
        m.polygonOffsetUnits = -opts.polygonOffset * 2;
      }
      if (opts.weather) weathered(m, opts.weather, this.detail);
      this.cache.set(key, m);
    }
    return m;
  }

  private once<T extends THREE.Material>(key: string, make: () => T): T {
    let m = this.cache.get(key) as T | undefined;
    if (!m) { m = make(); this.cache.set(key, m); }
    return m;
  }

  /** Window glass: reflects the sky by day, shows lit and dark rooms at night (UVs pick the room). */
  glass() {
    return this.once('glass', () => {
      this.rooms ??= roomsPicture();
      return new THREE.MeshStandardMaterial({ color: 0x5c7c96, roughness: 0.08, metalness: 0.85, envMapIntensity: 1.6, emissive: 0xffffff, emissiveMap: this.rooms, emissiveIntensity: this.night ? GLOW.glass : 0 });
    });
  }

  /** The lit head of a street lamp. */
  lampHead() {
    return this.once('lampHead', () => new THREE.MeshStandardMaterial({ color: 0xfff3d6, roughness: 0.4, emissive: 0xffe2a0, emissiveIntensity: this.night ? GLOW.lamp : 0.35 }));
  }

  /** A painted name board, lit from within after dark. */
  sign(map: THREE.Texture) {
    return this.once(`sign:${map.uuid}`, () => new THREE.MeshStandardMaterial({ map, roughness: 0.55, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: this.night ? GLOW.sign : 0 }));
  }

  /** Vehicle paint: a coloured coat with a little metal flake under clear lacquer. */
  paint(colour: number) {
    return this.once(`paint:${colour}`, () => new THREE.MeshPhysicalMaterial({ color: colour, roughness: 0.4, metalness: 0.6, clearcoat: 1, clearcoatRoughness: 0.06 }));
  }

  /** Turns on what glows after dark. */
  setNight(on: boolean) {
    this.night = on;
    for (const [key, m] of this.cache) {
      const s = m as THREE.MeshStandardMaterial;
      if (key === 'glass') s.emissiveIntensity = on ? GLOW.glass : 0;
      else if (key === 'lampHead') s.emissiveIntensity = on ? GLOW.lamp : 0.35;
      else if (key.startsWith('sign:')) s.emissiveIntensity = on ? GLOW.sign : 0;
      else continue;
      const twin = this.cache.get(`ghost:${m.uuid}`) as THREE.MeshStandardMaterial | undefined;
      if (twin) twin.emissiveIntensity = s.emissiveIntensity;
    }
  }

  /** See-through twin of a material, used while a building hides the player. */
  ghost(m: THREE.Material): THREE.Material {
    const key = `ghost:${m.uuid}`;
    let g = this.cache.get(key);
    if (!g) {
      g = clonePatched(m); // (worn like the wall it stands in for)
      g.transparent = true;
      g.opacity = 0.22;
      g.depthWrite = false;
      this.cache.set(key, g);
      // a material made for one world goes with it, and so must its twin
      const twin = g, drop = () => { m.removeEventListener('dispose', drop); this.cache.delete(key); twin.dispose(); };
      m.addEventListener('dispose', drop);
    }
    return g;
  }

  dispose() {
    this.gone = true; // pictures still on their way are dropped
    this.rooms?.dispose();
    this.textures.forEach((t) => t.dispose());
    this.cache.forEach((m) => m.dispose());
  }
}
