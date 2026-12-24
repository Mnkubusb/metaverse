import * as THREE from 'three';

const TEX = '/world3d/tex';

/** Loads and caches the PBR texture sets (CC0, ambientCG) and the materials built from them. */
export class Materials {
  private loader = new THREE.TextureLoader();
  private textures = new Map<string, THREE.Texture>();
  private cache = new Map<string, THREE.Material>();
  constructor(private anisotropy: number) {}

  texture(name: string, srgb: boolean) {
    const key = `${name}:${srgb}`;
    let t = this.textures.get(key);
    if (!t) {
      t = this.loader.load(`${TEX}/${name}.jpg`);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = this.anisotropy;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      this.textures.set(key, t);
    }
    return t;
  }

  /** A textured standard material; `tint` multiplies the colour map. UVs are in tiles, so the
   *  geometry decides how big the texture appears. */
  surface(name: string, opts: { tint?: number; bright?: number; roughness?: number; metalness?: number; normalScale?: number; key?: string; vertexColors?: boolean; polygonOffset?: number } = {}) {
    const key = opts.key ?? `${name}:${opts.tint ?? 'none'}:${opts.bright ?? ''}:${opts.roughness ?? ''}:${opts.vertexColors ?? ''}:${opts.polygonOffset ?? ''}`;
    let m = this.cache.get(key) as THREE.MeshStandardMaterial | undefined;
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        map: this.texture(name, true),
        normalMap: this.texture(`${name}-n`, false),
        color: opts.tint ?? 0xffffff,
        roughness: opts.roughness ?? 0.95,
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
      this.cache.set(key, m);
    }
    return m;
  }

  plain(color: number, opts: { roughness?: number; metalness?: number; emissive?: number; emissiveIntensity?: number; side?: THREE.Side; polygonOffset?: number; envMapIntensity?: number } = {}) {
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
      this.cache.set(key, m);
    }
    return m;
  }

  /** Window glass: reflects the sky by day, glows from inside at night (World3D sets the glow). */
  glass() {
    return this.plain(0x24384a, { roughness: 0.08, metalness: 0.85, envMapIntensity: 1.6 });
  }

  /** The lit head of a street lamp. */
  lampHead() {
    return this.plain(0xfff3d6, { emissive: 0xffe2a0, emissiveIntensity: 0.35, roughness: 0.4 });
  }

  /** See-through twin of a material, used while a building hides the player. */
  ghost(m: THREE.Material): THREE.Material {
    const key = `ghost:${m.uuid}`;
    let g = this.cache.get(key);
    if (!g) {
      g = m.clone();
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
    this.textures.forEach((t) => t.dispose());
    this.cache.forEach((m) => m.dispose());
  }
}
