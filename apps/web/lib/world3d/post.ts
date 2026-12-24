import * as THREE from 'three';
import type { Grade } from './grade';
import type { EffectPlan } from './plan';

const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const NOISE = 'float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }';
const LEVELS = 5; // of bloom, each half the size of the last

/**
 * The film pipeline for the outdoors: the world is drawn into a high-dynamic-range picture, then
 * ambient occlusion (from its depth), glow, sunbeams, tone mapping and colour grading make the
 * final image. One canvas-sized buffer with depth; everything else is half size or smaller.
 */
export class FilmPipeline {
  private main: THREE.WebGLRenderTarget | null = null;
  private ao: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private mips: THREE.WebGLRenderTarget[] = [];
  private beams: THREE.WebGLRenderTarget | null = null;
  private quad: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mats: Record<'ao' | 'blur' | 'down' | 'up' | 'beams' | 'final', THREE.ShaderMaterial>;
  private size = new THREE.Vector2();
  private samples = 0;
  private tints = [new THREE.Vector3(), new THREE.Vector3()];
  private tint(i: number, v: [number, number, number]) { return this.tints[i]!.set(...v); }

  constructor(private renderer: THREE.WebGLRenderer) {
    const make = (uniforms: Record<string, unknown>, fragmentShader: string, extra: THREE.ShaderMaterialParameters = {}) => new THREE.ShaderMaterial({
      uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])),
      vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false, ...extra,
    });
    this.mats = {
      // how closed-in each point is: samples round it, in view space, that lie behind nearer surfaces
      ao: make({ tDepth: null, uInv: new THREE.Matrix4(), uProj: new THREE.Matrix4(), uTexel: new THREE.Vector2() }, `
        varying vec2 vUv; uniform sampler2D tDepth; uniform mat4 uInv, uProj; uniform vec2 uTexel; ${NOISE}
        vec3 at(vec2 uv) { vec4 p = uInv * vec4(vec3(uv, texture2D(tDepth, uv).r) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
        void main() {
          vec3 p = at(vUv);
          if (-p.z > 60.0) { gl_FragColor = vec4(1.0); return; }
          vec3 r = at(vUv + vec2(uTexel.x, 0.0)) - p, l = p - at(vUv - vec2(uTexel.x, 0.0));
          vec3 u = at(vUv + vec2(0.0, uTexel.y)) - p, d = p - at(vUv - vec2(0.0, uTexel.y));
          vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
          float turn = ign(gl_FragCoord.xy) * 6.2832, sum = 0.0;
          float radius = clamp(0.55 * uProj[1][1] / -p.z * 0.5, 0.004, 0.16);
          for (int i = 0; i < 12; i++) {
            float f = (float(i) + 0.5) / 12.0, a = turn + float(i) * 2.39996;
            vec2 o = vec2(cos(a) * uTexel.x / uTexel.y, sin(a)) * radius * sqrt(f);
            vec3 v = at(vUv + o) - p;
            float len = length(v);
            sum += max(0.0, dot(n, v / max(len, 1e-4)) - 0.12) * (1.0 - smoothstep(0.3, 1.1, len));
          }
          float ao = clamp(1.0 - sum / 12.0 * 2.1, 0.0, 1.0);
          gl_FragColor = vec4(vec3(mix(ao, 1.0, smoothstep(35.0, 60.0, -p.z))), 1.0);
        }`),
      // smooths the grain away without smearing across edges
      blur: make({ tAO: null, tDepth: null, uTexel: new THREE.Vector2(), uNear: 0.2, uFar: 900 }, `
        varying vec2 vUv; uniform sampler2D tAO, tDepth; uniform vec2 uTexel; uniform float uNear, uFar;
        float z(vec2 uv) { float d = texture2D(tDepth, uv).r; return uNear * uFar / (uFar - d * (uFar - uNear)); }
        void main() {
          float c = z(vUv), sum = 0.0, w = 0.0;
          for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
            vec2 uv = vUv + vec2(float(x), float(y)) * uTexel;
            float k = 1.0 / (1.0 + abs(z(uv) - c) * 12.0 / (1.0 + c * 0.15));
            sum += texture2D(tAO, uv).r * k; w += k;
          }
          gl_FragColor = vec4(vec3(sum / w), 1.0);
        }`),
      down: make({ tMap: null, uTexel: new THREE.Vector2(), uFirst: 0 }, `
        varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel; uniform float uFirst;
        vec3 get(vec2 o) { vec3 c = min(texture2D(tMap, vUv + o * uTexel).rgb, vec3(12.0)); return c / (1.0 + uFirst * max(c.r, max(c.g, c.b)) * 0.5); }
        void main() {
          vec3 c = get(vec2(0.0)) * 0.25 + (get(vec2(-1.0)) + get(vec2(1.0)) + get(vec2(-1.0, 1.0)) + get(vec2(1.0, -1.0))) * 0.1875;
          if (uFirst > 0.5) { // only what is brighter than sunlit walls glows
            float l = max(c.r, max(c.g, c.b));
            c *= smoothstep(0.75, 1.25, l);
          }
          gl_FragColor = vec4(c, 1.0);
        }`),
      up: make({ tMap: null, uTexel: new THREE.Vector2() }, `
        varying vec2 vUv; uniform sampler2D tMap; uniform vec2 uTexel;
        void main() {
          vec3 c = texture2D(tMap, vUv).rgb * 0.25;
          c += (texture2D(tMap, vUv + uTexel * vec2(1.0, 0.0)).rgb + texture2D(tMap, vUv - uTexel * vec2(1.0, 0.0)).rgb + texture2D(tMap, vUv + uTexel * vec2(0.0, 1.0)).rgb + texture2D(tMap, vUv - uTexel * vec2(0.0, 1.0)).rgb) * 0.125;
          c += (texture2D(tMap, vUv + uTexel).rgb + texture2D(tMap, vUv - uTexel).rgb + texture2D(tMap, vUv + uTexel * vec2(1.0, -1.0)).rgb + texture2D(tMap, vUv + uTexel * vec2(-1.0, 1.0)).rgb) * 0.0625;
          gl_FragColor = vec4(c, 1.0);
        }`, { blending: THREE.AdditiveBlending, transparent: true }),
      // open sky near the sun, smeared away from it: whatever stands in front leaves dark shafts
      beams: make({ tMap: null, tDepth: null, uSun: new THREE.Vector2(), uAspect: 1 }, `
        varying vec2 vUv; uniform sampler2D tMap, tDepth; uniform vec2 uSun; uniform float uAspect; ${NOISE}
        void main() {
          vec2 step_ = (uSun - vUv) / 30.0 * 0.92, uv = vUv + step_ * ign(gl_FragCoord.xy);
          float decay = 1.0; vec3 sum = vec3(0.0);
          for (int i = 0; i < 30; i++) {
            if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
              float sky = step(0.99999, texture2D(tDepth, uv).r);
              float near = exp(-3.2 * length((uv - uSun) * vec2(uAspect, 1.0)));
              sum += sky * near * min(texture2D(tMap, uv).rgb, vec3(2.0)) * decay;
            }
            decay *= 0.965; uv += step_;
          }
          gl_FragColor = vec4(sum / 30.0, 1.0);
        }`),
      final: make({ tMap: null, tAO: null, tBloom: null, tBeams: null, uAO: 0, uBloom: 0, uBeams: 0, uBeamTint: new THREE.Color(), uTime: 0, uShadows: new THREE.Vector3(), uHighlights: new THREE.Vector3(), uSaturation: 1, uContrast: 0.3, uVignette: 0.4, uTexel: new THREE.Vector2() }, `
        varying vec2 vUv; uniform sampler2D tMap, tAO, tBloom, tBeams; uniform float uAO, uBloom, uBeams, uTime, uSaturation, uContrast, uVignette; uniform vec3 uBeamTint, uShadows, uHighlights; uniform vec2 uTexel; ${NOISE}
        void main() {
          // fine detail is crisped a little
          vec3 c = texture2D(tMap, vUv).rgb;
          vec3 round = (texture2D(tMap, vUv + vec2(uTexel.x, 0.0)).rgb + texture2D(tMap, vUv - vec2(uTexel.x, 0.0)).rgb + texture2D(tMap, vUv + vec2(0.0, uTexel.y)).rgb + texture2D(tMap, vUv - vec2(0.0, uTexel.y)).rgb) * 0.25;
          c = max(c + clamp((c - round) * 0.35, -0.06, 0.06), 0.0);
          if (uAO > 0.0) {
            float ao = texture2D(tAO, vUv).r;
            // shade stays coloured by what is around it, and lights keep their glow
            float lit = smoothstep(0.7, 2.0, max(c.r, max(c.g, c.b)));
            c *= mix(vec3(1.0), mix(vec3(ao), vec3(1.0), vec3(0.10, 0.07, 0.05)), uAO * (1.0 - lit));
          }
          if (uBloom > 0.0) c += texture2D(tBloom, vUv).rgb * uBloom;
          if (uBeams > 0.0) c += texture2D(tBeams, vUv).rgb * uBeamTint * uBeams;
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          c = gl_FragColor.rgb;
          // the hour's grade (grade.ts): an S-curve, richer colour, its own tint for shadows and highlights
          c = mix(c, c * c * (3.0 - 2.0 * c), uContrast);
          float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
          c = mix(vec3(l), c, uSaturation);
          c += uShadows * smoothstep(0.0, 0.05, l) * (1.0 - smoothstep(0.1, 0.5, l)) + uHighlights * smoothstep(0.15, 0.7, l);
          vec2 q = vUv - 0.5;
          c *= 1.0 - uVignette * smoothstep(0.32, 0.95, length(q * vec2(1.15, 1.0)));
          gl_FragColor = vec4(max(c, 0.0), 1.0);
          #include <colorspace_fragment>
          gl_FragColor.rgb += (ign(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * 0.016;
        }`, { toneMapped: true }),
    };
    const tri = new THREE.BufferGeometry(); // one triangle over the whole screen
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(tri, this.mats.final);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** The picture the world is drawn into (materials have to be compiled for it, not for the canvas). */
  target(plan: EffectPlan) {
    this.renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, this.size.x), h = Math.max(1, this.size.y);
    if (this.main && this.main.width === w && this.main.height === h && this.samples === plan.samples) return this.main;
    this.free();
    this.samples = plan.samples;
    const make = (k: number, type: THREE.TextureDataType = THREE.HalfFloatType) => new THREE.WebGLRenderTarget(Math.max(1, Math.ceil(w / k)), Math.max(1, Math.ceil(h / k)), { type, depthBuffer: false });
    this.main = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: plan.samples, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType) });
    this.ao = [make(2, THREE.UnsignedByteType), make(2, THREE.UnsignedByteType)];
    this.mips = Array.from({ length: LEVELS }, (_, i) => make(2 << i));
    this.beams = make(4);
    return this.main;
  }

  private pass(name: keyof FilmPipeline['mats'], to: THREE.WebGLRenderTarget | null, set: Record<string, unknown>) {
    const m = this.mats[name];
    for (const [k, v] of Object.entries(set)) m.uniforms[k]!.value = v;
    this.quad.material = m;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.scene, this.camera);
  }

  render(world: THREE.Scene, camera: THREE.PerspectiveCamera, plan: EffectPlan, o: { time: number; sun: THREE.Vector2; beams: number; beamTint: THREE.Color; grade: Grade; bloom: number }) {
    const main = this.target(plan), r = this.renderer, auto = r.autoClear, shadows = r.shadowMap.autoUpdate;
    try {
      r.setRenderTarget(main);
      r.render(world, camera);
      r.shadowMap.autoUpdate = false;
      const depth = main.depthTexture, texel = (t: { width: number; height: number }) => new THREE.Vector2(1 / t.width, 1 / t.height);
      if (plan.ao) {
        const [a, b] = this.ao!;
        this.pass('ao', a, { tDepth: depth, uInv: camera.projectionMatrixInverse, uProj: camera.projectionMatrix, uTexel: texel(main) });
        this.pass('blur', b, { tAO: a.texture, tDepth: depth, uTexel: texel(a), uNear: camera.near, uFar: camera.far });
      }
      if (plan.bloom) {
        let from: THREE.WebGLRenderTarget = main;
        this.mips.forEach((m, i) => { this.pass('down', m, { tMap: from.texture, uTexel: texel(from), uFirst: i ? 0 : 1 }); from = m; });
        r.autoClear = false;
        for (let i = LEVELS - 1; i > 0; i--) this.pass('up', this.mips[i - 1]!, { tMap: this.mips[i]!.texture, uTexel: texel(this.mips[i]!) });
        r.autoClear = auto;
      }
      const beams = plan.rays ? o.beams : 0;
      if (beams > 0) this.pass('beams', this.beams!, { tMap: main.texture, tDepth: depth, uSun: o.sun, uAspect: camera.aspect });
      this.pass('final', null, {
        tMap: main.texture, tAO: this.ao![1].texture, tBloom: this.mips[0]!.texture, tBeams: this.beams!.texture,
        uAO: plan.ao ? 0.9 : 0, uBloom: plan.bloom ? o.bloom : 0, uBeams: beams, uBeamTint: o.beamTint, uTime: o.time, uTexel: texel(main),
        uShadows: this.tint(0, o.grade.shadows), uHighlights: this.tint(1, o.grade.highlights), uSaturation: o.grade.saturation, uContrast: o.grade.contrast, uVignette: o.grade.vignette,
      });
    } finally { // also when the context is lost half way
      r.setRenderTarget(null);
      r.autoClear = auto;
      r.shadowMap.autoUpdate = shadows;
    }
  }

  private free() {
    this.main?.depthTexture?.dispose();
    for (const t of [this.main, ...(this.ao ?? []), ...this.mips, this.beams]) t?.dispose();
    this.main = this.ao = this.beams = null;
    this.mips = [];
  }

  /** Gives the buffers back (they are made again if the pipeline is used again). */
  release() { this.free(); }

  dispose() {
    this.free();
    Object.values(this.mats).forEach((m) => m.dispose());
    this.quad.geometry.dispose();
  }
}
