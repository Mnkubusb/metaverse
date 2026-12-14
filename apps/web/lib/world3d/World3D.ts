import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { Character, CharacterFactory } from './characters';
import { Materials } from './materials';
import { releaseSignTextures } from './buildings';
import { BuiltInterior, buildInterior, releaseTileTextures } from './interior';
import { releaseModelTemplates } from './models';
import { releaseBikeGeometry } from './vehicles';
import { BuiltWorld, buildWorld, releaseSceneTextures } from './scene';
import type { ActorView, PlacedElement, SceneData } from './types';

const SUN_DIR = new THREE.Vector3(-0.52, 0.74, 0.43).normalize(); // mid-afternoon, from the south-west
const MOON_DIR = new THREE.Vector3(0.38, 0.8, 0.46).normalize();
const ROOM_SUN = new THREE.Vector3(-0.22, 1, 0.42).normalize();      // ceiling light, a little from the front
const MIN_DIST = 3.2, MAX_DIST = 30;
// most pixels drawn per CSS pixel at each quality step (a 2x screen at full 2x costs four times the fill for little gain)
const QUALITY_DPR = [1, 1.25, 1.5];
const MIN_PITCH = THREE.MathUtils.degToRad(7), MAX_PITCH = THREE.MathUtils.degToRad(72);

/**
 * The 3D view of a space's outdoors: real building outlines, textured ground, sun and shadows,
 * and animated people. The game itself (tiles, collision, networking) stays in spaceGrid; this
 * only draws what it is told and answers "where on screen is this tile" / "which tile is under
 * the pointer".
 */
export class World3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(42, 1, 0.2, 900);
  private sun = new THREE.DirectionalLight(0xfff1dc, 3.1);
  private mats: Materials;
  private world: BuiltWorld | null = null;
  private cullCentre = new THREE.Vector3();
  private room: BuiltInterior | null = null;
  private sky = new Sky();
  private hemi = new THREE.HemisphereLight(0xcfe4ff, 0x6b7a4a, 0.75);
  private fog = new THREE.Fog(0xbfd3e2, 38, 135);
  private sunDir = SUN_DIR;
  private factory = new CharacterFactory();
  private people = new Map<string, Character>();
  private focus = new THREE.Vector3();
  private hasFocus = false;
  private dist = 8;
  private distTarget = 8;
  // third-person camera: how far round the player it has swung (0 = looking north) and how high it looks from
  private yaw = 0;
  private yawTarget = 0;
  private pitch = THREE.MathUtils.degToRad(21);
  // a live video (someone's shared screen) playing on one of the room's screens
  private shown: { id: string; video: HTMLVideoElement } | null = null;
  private shownMesh: THREE.Mesh | null = null;
  private shownAll: THREE.Mesh[] = [];
  private shownTex: THREE.VideoTexture | null = null;
  private shownSize = { w: 1, h: 1 };
  private compiledParts = -1;
  private clearDist = Infinity; // how far back the camera can sit before something solid is in the way
  private width = 1;
  private height = 1;
  private marker: THREE.Mesh;
  private markerSince = 0;
  private ghosted = new Set<THREE.Object3D>();
  private lastOcclusion = 0;
  private raycaster = new THREE.Raycaster();
  private tmp = new THREE.Vector3();
  private disposed = false;
  // rendering quality steps down on machines that can't hold a smooth frame rate
  private quality = 2;
  private slow = 0;
  private frames = 0;
  private dpr = 1;
  private pitchOverride: number | null = null;
  private outdoorSun = SUN_DIR.clone();
  private night = false;
  private lastClock = 0;
  private indoors = false;

  /**
   * `onFail` is told when the view can't go on (the GPU dropped the WebGL context, or the
   * character models would not load after a few tries), so the page can fall back to the 2D map.
   */
  constructor(private canvas: HTMLCanvasElement, private onFail?: (reason: string) => void) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.7;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.mats = new Materials(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));

    // sky, and the same sky as the light that fills shadows and shows in glass
    const sky = this.sky;
    sky.scale.setScalar(800);
    const u = sky.material.uniforms;
    u.turbidity!.value = 5.5;
    u.rayleigh!.value = 1.7;
    u.mieCoefficient!.value = 0.006;
    u.mieDirectionalG!.value = 0.82;
    u.sunPosition!.value.copy(SUN_DIR);
    this.scene.add(sky);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(800);
    envSky.material.uniforms.sunPosition!.value.copy(SUN_DIR);
    envSky.material.uniforms.turbidity!.value = 5.5;
    envSky.material.uniforms.rayleigh!.value = 1.7;
    envScene.add(envSky);
    this.scene.environment = pmrem.fromScene(envScene, 0.02).texture;
    this.scene.environmentIntensity = 0.55;
    envSky.material.dispose();
    pmrem.dispose();
    this.scene.fog = this.fog;

    this.scene.add(this.hemi);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    this.scene.add(this.sun, this.sun.target);

    const ring = new THREE.RingGeometry(0.26, 0.34, 40);
    ring.rotateX(-Math.PI / 2);
    this.marker = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.9, depthWrite: false }));
    this.marker.visible = false;
    this.marker.renderOrder = 3;
    this.scene.add(this.marker);

    // phones start a step down: their screens are dense and their GPUs small
    if (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches) {
      this.quality = 1;
      this.sun.shadow.mapSize.set(1024, 1024);
    }

    this.loadCharacters(0);
  }

  private onContextLost = (e: Event) => {
    e.preventDefault();
    if (!this.disposed) this.onFail?.('the graphics context was lost');
  };

  /** The character models, retried twice (a dropped download shouldn't leave everyone invisible). */
  private loadCharacters(attempt: number) {
    this.factory.load().catch((err) => {
      if (this.disposed) return;
      console.warn('characters failed to load', err);
      if (attempt < 2) setTimeout(() => { if (!this.disposed) this.loadCharacters(attempt + 1); }, 1500 * (attempt + 1));
      else this.onFail?.('the character models could not be loaded');
    });
  }

  /** The outdoors of a generated map. */
  load(data: SceneData) {
    this.unload();
    this.world = buildWorld(data, this.mats);
    this.scene.add(this.world.group);
    this.setIndoors(false);
    this.applyClock();
  }

  /** One room of a building. */
  loadInterior(width: number, height: number, elements: PlacedElement[]) {
    this.unload();
    this.room = buildInterior(width, height, elements, this.mats);
    this.world = this.room;
    this.scene.add(this.world.group);
    this.setIndoors(true);
    this.mountShown();
  }

  /**
   * Plays a video on a screen in the room (a TV, the projector or cinema screen), as part of the
   * scene: it is seen from any angle and things in front of it cover it. null takes it down.
   * The request is remembered, so it also applies to a room that is still loading.
   */
  showOnScreen(screenId: string, video: HTMLVideoElement | null) {
    if (video && this.shown && this.shown.id === screenId && this.shown.video === video) return; // already up
    this.shown = video ? { id: screenId, video } : null;
    this.mountShown();
  }

  private mountShown() {
    for (const m of this.shownAll) {
      this.scene.remove(m);
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.shownAll = [];
    this.shownMesh = null;
    this.shownTex?.dispose();
    this.shownTex = null;
    const room = this.room;
    if (!this.shown || !room) return;
    const corners = room.screens.get(this.shown.id);
    if (!corners && !room.monitors.length) return;
    const tex = this.shownTex = new THREE.VideoTexture(this.shown.video);
    tex.colorSpace = THREE.SRGBColorSpace;
    // unlit and untouched by tone mapping: a screen shows its own picture
    const material = () => new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    if (corners) {
      const [tl, tr, , bl] = corners as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
      this.shownMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material());
      this.shownSize = { w: tr.x - tl.x, h: tl.y - bl.y };
      this.shownMesh.position.set((tl.x + tr.x) / 2, (tl.y + bl.y) / 2, tl.z + 0.008);
      this.shownAll.push(this.shownMesh);
    }
    if (room.monitors.length) {
      // every computer monitor in the room carries the same picture
      const pos: number[] = [], uv: number[] = [];
      for (const [tl, tr, br, bl] of room.monitors as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3][]) {
        for (const [p, u, v] of [[bl, 0, 0], [br, 1, 0], [tr, 1, 1], [bl, 0, 0], [tr, 1, 1], [tl, 0, 1]] as [THREE.Vector3, number, number][]) {
          pos.push(p.x, p.y, p.z + 0.004);
          uv.push(u, v);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      this.shownAll.push(new THREE.Mesh(geo, material()));
    }
    for (const m of this.shownAll) this.scene.add(m);
  }

  /** Hour of the day on campus (India Standard Time), or ?hour=… in the address for a look at another time. */
  private campusHour() {
    const forced = typeof location !== 'undefined' ? Number(new URLSearchParams(location.search).get('hour')) : NaN;
    if (forced > 0 && forced < 24) return forced;
    const now = new Date();
    return (now.getUTCHours() + now.getUTCMinutes() / 60 + 5.5) % 24;
  }

  /** Outdoor light for the time of day: where the sun stands, how warm it is, and the night after it sets. */
  private applyClock() {
    if (this.indoors) return;
    const hour = this.campusHour();
    const day = Math.sin(((hour - 6) / 12) * Math.PI); // 1 at noon, 0 at sunrise and sunset
    this.night = day < 0.04;
    const glass = this.mats.glass() as THREE.MeshStandardMaterial, lamp = this.mats.lampHead() as THREE.MeshStandardMaterial;
    if (this.night) {
      this.outdoorSun.copy(MOON_DIR);
      this.sun.color.setHex(0x9fb6ff);
      this.sun.intensity = 0.6;
      this.hemi.color.setHex(0x93a6dc);
      this.hemi.groundColor.setHex(0x1c222b);
      this.hemi.intensity = 0.5;
      this.sky.visible = false;
      this.scene.background = new THREE.Color(0x0a111f);
      this.fog.color.setHex(0x0a111f);
      this.fog.near = 34; this.fog.far = 125;
      this.scene.environmentIntensity = 0.12;
      this.renderer.toneMappingExposure = 0.95;
      glass.emissive.setHex(0xffcf8a); glass.emissiveIntensity = 0.75;
      lamp.emissiveIntensity = 5;
    } else {
      const el = THREE.MathUtils.degToRad(Math.max(17, day * 68));
      const az = ((hour - 12) / 12) * Math.PI;
      this.outdoorSun.set(-Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
      const high = THREE.MathUtils.smoothstep(day, 0.05, 0.55);
      this.sun.color.setHex(0xffa55c).lerp(new THREE.Color(0xfff1dc), high);
      this.sun.intensity = 2.0 + 1.1 * high;
      this.hemi.color.setHex(0xe9c9b0).lerp(new THREE.Color(0xcfe4ff), high);
      this.hemi.groundColor.setHex(0x6b7a4a);
      this.hemi.intensity = 0.62 + 0.13 * high;
      this.sky.visible = true;
      this.scene.background = null;
      const u = this.sky.material.uniforms;
      u.sunPosition!.value.copy(this.outdoorSun);
      u.rayleigh!.value = 1.7 + 1.6 * (1 - high);
      this.fog.color.setHex(0xe6c3a4).lerp(new THREE.Color(0xbfd3e2), high);
      this.fog.near = 38; this.fog.far = 135;
      this.scene.environmentIntensity = 0.35 + 0.2 * high;
      this.renderer.toneMappingExposure = 0.84 - 0.14 * high;
      glass.emissive.setHex(0x000000);
      lamp.emissiveIntensity = 0.35;
    }
    this.sunDir = this.outdoorSun;
    if (this.world?.lampGlow) this.world.lampGlow.visible = this.night;
  }

  private setIndoors(indoors: boolean) {
    this.indoors = indoors;
    this.hasFocus = false;
    this.sky.visible = !indoors;
    this.scene.fog = indoors ? null : this.fog;
    this.scene.background = indoors ? new THREE.Color(0x0c0d10) : null;
    this.sunDir = indoors ? ROOM_SUN : this.outdoorSun;
    // the camera keeps facing the way it was; rooms are seen from a little higher and closer
    this.pitch = THREE.MathUtils.degToRad(indoors ? 14 : 21);
    this.dist = this.distTarget = indoors ? 4.6 : 8; // inside, the camera stays under the ceiling
    this.clearDist = Infinity;
    this.renderer.toneMappingExposure = 0.7;
    this.fog.color.setHex(0xbfd3e2);
    this.sun.intensity = indoors ? 1.25 : 3.1;
    this.sun.color.setHex(indoors ? 0xfff4e4 : 0xfff1dc);
    this.hemi.intensity = indoors ? 1.5 : 0.75;
    this.hemi.color.setHex(indoors ? 0xfff6ea : 0xcfe4ff);
    this.hemi.groundColor.setHex(indoors ? 0x9a9084 : 0x6b7a4a);
    this.scene.environmentIntensity = indoors ? 0.3 : 0.55;
    this.sun.shadow.radius = indoors ? 5 : 1;
  }

  /**
   * Where a watch-party screen's picture is on the page (CSS pixels), or null when it can't be
   * seen (behind the camera) or isn't in this place. Outdoors the screen is a painted cut-out that
   * always faces the camera; `cutout` gives its tile rectangle and the picture's share of it.
   */
  screenRect(screenId: string, cutout?: { x: number; y: number; w: number; h: number; inset: [number, number, number, number] }) {
    let corners: THREE.Vector3[] | undefined = this.room?.screens.get(screenId);
    if (!corners && cutout && this.world && !this.room) {
      // same placement as the scene's cut-outs: centred on the tiles, standing on the ground near the front
      const base = new THREE.Vector3(cutout.x + cutout.w / 2, 0, cutout.y + cutout.h - 0.3);
      const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
      const [il, it, ir, ib] = cutout.inset; // fractions of the cut-out
      corners = [[il, it], [1 - ir, it], [1 - ir, 1 - ib], [il, 1 - ib]].map(([u, v]) =>
        base.clone().addScaledVector(right, (u! - 0.5) * cutout.w).addScaledVector(up, (1 - v!) * cutout.h));
    }
    if (!corners) return null;
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const c of corners) {
      // a corner behind the camera would project mirrored into the middle of the view
      if (this.tmp.copy(c).applyMatrix4(this.camera.matrixWorldInverse).z > -this.camera.near) return null;
      const v = this.tmp.copy(c).project(this.camera);
      const x = (v.x * 0.5 + 0.5) * this.width, y = (-v.y * 0.5 + 0.5) * this.height;
      l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y);
    }
    return { left: l, top: t, width: r - l, height: b - t };
  }

  private unload() {
    if (!this.world) return;
    this.scene.remove(this.world.group);
    this.world.dispose();
    this.world = null;
    this.room = null;
    for (const m of this.shownAll) this.scene.remove(m);
    this.ghosted.clear();
    this.compiledParts = -1;
  }

  resize(w: number, h: number, dpr: number) {
    if (w === this.width && h === this.height && dpr === this.dpr) return;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.renderer.setPixelRatio(Math.min(dpr, QUALITY_DPR[this.quality]!));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** A fixed camera distance and downward angle (degrees), for backdrops rather than play. */
  cinematic(dist: number, pitchDeg: number) {
    this.dist = this.distTarget = dist;
    this.pitchOverride = THREE.MathUtils.degToRad(pitchDeg);
  }

  /** Swings the camera round the player and tilts it; dx, dy in CSS pixels of drag. */
  orbit(dx: number, dy: number, sensitivity = 1) {
    dx *= sensitivity; dy *= sensitivity;
    this.yawTarget -= dx * 0.0055;
    this.yaw = this.yawTarget;
    this.pitch = Math.min(MAX_PITCH, Math.max(MIN_PITCH, this.pitch + dy * 0.004));
  }

  /** Turns the camera by a step (keyboard). */
  turn(angle: number) {
    this.yawTarget += angle;
  }

  /** Where the camera is, for tests that measure how steadily it moves. */
  get cameraPosition(): [number, number, number] { return [this.camera.position.x, this.camera.position.y, this.camera.position.z]; }

  /** Which way the camera looks along the ground: 0 = north, PI/2 = west. Movement keys are relative to it. */
  get heading() { return this.yaw; }

  zoomBy(factor: number) {
    this.distTarget = Math.min(MAX_DIST, Math.max(MIN_DIST, this.distTarget * factor));
  }

  setTarget(t: { x: number; y: number } | null, now = performance.now()) {
    this.marker.visible = !!t;
    if (t) {
      this.marker.position.set(t.x + 0.5, 0.06, t.y + 0.5);
      this.markerSince = now;
    }
  }

  /** Has a player act out an emote (wave, laugh, thumbs-up ...). */
  emote(id: string, kind: string, now: number) {
    this.people.get(id)?.emote(kind, now);
  }

  /** CSS-pixel position of a point `h` tiles above the centre of tile (x, y). */
  project(x: number, y: number, h: number) {
    const v = this.tmp.set(x + 0.5, h, y + 0.5).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * this.width, y: (-v.y * 0.5 + 0.5) * this.height, visible: v.z > -1 && v.z < 1 };
  }

  /** The tile under a point of the canvas (CSS pixels from its top-left corner). */
  pick(px: number, py: number): { x: number; y: number } | null {
    this.raycaster.setFromCamera(new THREE.Vector2((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1), this.camera);
    const { origin, direction } = this.raycaster.ray;
    if (direction.y >= -1e-4) return null;
    const t = -origin.y / direction.y;
    return { x: Math.floor(origin.x + direction.x * t), y: Math.floor(origin.z + direction.z * t) };
  }

  frame(now: number, dt: number, self: { x: number; y: number }, actors: ActorView[]) {
    if (this.disposed) return;
    const seconds = Math.min(0.1, dt / 1000);
    this.tuneQuality(dt);
    if (now - this.lastClock > 120_000) { this.lastClock = now; this.applyClock(); }

    // camera: eased zoom, and a follow that lags a touch behind the player
    this.dist += (this.distTarget - this.dist) * (1 - Math.exp(-seconds * 9));
    const want = this.tmp.set(self.x + 0.5, 0, self.y + 0.5);
    if (!this.hasFocus || this.focus.distanceTo(want) > 12) { this.focus.copy(want); this.hasFocus = true; }
    else this.focus.lerp(want, 1 - Math.exp(-seconds * 12));
    this.yaw += (this.yawTarget - this.yaw) * (1 - Math.exp(-seconds * 10));
    const pitch = this.pitchOverride ?? this.pitch;
    // something solid between the player and the camera: come in closer (quickly, but not in one jump), ease back out after
    const back = this.tmp.set(Math.sin(this.yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(this.yaw) * Math.cos(pitch));
    let clear = Infinity;
    const blockers = this.pitchOverride === null ? this.world?.blockers : undefined;
    if (blockers?.length) {
      this.raycaster.set(new THREE.Vector3(this.focus.x, 0.8, this.focus.z), back.clone());
      this.raycaster.far = this.dist + 0.5;
      const hit = this.raycaster.intersectObjects(blockers, true)[0];
      if (hit) clear = Math.max(1.3, hit.distance - 0.35);
    }
    const room = Math.min(clear, this.dist);
    if (!isFinite(this.clearDist)) this.clearDist = room;
    this.clearDist += (room - this.clearDist) * Math.min(1, seconds * (room < this.clearDist ? 16 : 3.5));
    const dist = Math.min(this.dist, this.clearDist);
    const flat = Math.cos(pitch) * dist;
    this.camera.position.set(this.focus.x + Math.sin(this.yaw) * flat, Math.max(0.35, Math.sin(pitch) * dist + 0.7), this.focus.z + Math.cos(this.yaw) * flat);
    this.camera.lookAt(this.focus.x, 0.85, this.focus.z);

    // sun shadows cover what the camera sees, snapped to shadow texels so edges don't crawl
    const reach = Math.min(46, Math.max(22, this.dist * 1.7));
    const cam = this.sun.shadow.camera;
    if (cam.right !== reach) {
      cam.left = -reach; cam.right = reach; cam.top = reach; cam.bottom = -reach;
      cam.near = 1; cam.far = 220;
      cam.updateProjectionMatrix();
    }
    const texel = (reach * 2) / this.sun.shadow.mapSize.x;
    // centred a little ahead of the player, where most of the view is
    const fx = Math.round((this.focus.x - Math.sin(this.yaw) * reach * 0.3) / texel) * texel, fz = Math.round((this.focus.z - Math.cos(this.yaw) * reach * 0.3) / texel) * texel;
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx + this.sunDir.x * 110, this.sunDir.y * 110, fz + this.sunDir.z * 110);

    // people
    if (this.factory.ready) {
      const seen = new Set<string>();
      for (const a of actors) {
        seen.add(a.id);
        let c = this.people.get(a.id);
        if (c && c.avatar !== a.avatar) { this.removePerson(a.id); c = undefined; }
        if (!c) {
          c = this.factory.create(a.avatar);
          if (a.self) c.markSelf();
          this.people.set(a.id, c);
          this.scene.add(c.group);
          this.renderer.compile(c.group, this.camera, this.scene);
        }
        c.update(seconds, now, a);
      }
      for (const id of [...this.people.keys()]) if (!seen.has(id)) this.removePerson(id);
    }

    if (this.marker.visible) {
      const pulse = 0.5 + 0.5 * Math.sin((now - this.markerSince) / 140);
      this.marker.scale.setScalar(1 + 0.18 * pulse);
      (this.marker.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.4 * pulse;
    }

    if (this.pitchOverride === null && now - this.lastOcclusion > 110) {
      this.lastOcclusion = now;
      this.fadeOccluders(self);
    }
    if (this.shownMesh && this.shown) {
      // fit the picture inside the screen without stretching it
      const v = this.shown.video, aspect = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 16 / 9;
      const { w, h } = this.shownSize;
      const width = Math.min(w, h * aspect);
      this.shownMesh.scale.set(width, width / aspect, 1);
    }
    this.world?.update(now);
    // Compile shaders for the world as its parts arrive (models load after the scene), not at
    // the moment each thing first comes into view, which would stall a frame mid-walk. People
    // are compiled one by one as they appear (above).
    const parts = this.world ? this.world.group.children.length : 0;
    if (parts !== this.compiledParts && this.world) {
      this.compiledParts = parts;
      this.renderer.compile(this.world.group, this.camera, this.scene);
    }
    this.cullBeyondFog();
    this.renderer.render(this.scene, this.camera);
  }

  /** Hide the world's far-cull meshes whose bounds lie wholly beyond the fog (fully fogged anyway).
   *  Their shadows can't reach the view either: the shadow camera covers ~46 around the player. */
  private cullBeyondFog() {
    const list = this.world?.farCull;
    if (!list) return;
    // Fog goes by depth along the view, not distance: at the screen's corners a thing is farther
    // away than its depth, so the distance limit is the fog's end divided by the corner's cosine.
    const cam = this.camera;
    const halfDiagonal = Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * Math.hypot(1, cam.aspect));
    const limit = this.fog.far / Math.cos(halfDiagonal) + 8, centre = this.cullCentre;
    for (const m of list) {
      const b = m.boundingSphere;
      if (!b) continue;
      centre.copy(b.center).applyMatrix4(m.matrixWorld);
      m.visible = centre.distanceTo(this.camera.position) - b.radius < limit;
    }
  }

  /** Half a minute of grace after loading, then: sharper shadows and full resolution only if frames stay quick. */
  private tuneQuality(dt: number) {
    if (++this.frames < 90 || this.quality === 0) return;
    // under about 45 frames a second for most of a second: step the picture quality down
    this.slow = dt > 22 ? this.slow + 1 : Math.max(0, this.slow - 0.5);
    if (this.slow < 36) return;
    this.slow = 0;
    this.frames = 30;
    this.quality--;
    this.renderer.setPixelRatio(Math.min(this.dpr, QUALITY_DPR[this.quality]!));
    this.renderer.setSize(this.width, this.height, false);
    if (this.quality === 0) {
      this.sun.shadow.mapSize.set(1024, 1024);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private removePerson(id: string) {
    const c = this.people.get(id);
    if (!c) return;
    this.scene.remove(c.group);
    c.dispose();
    this.people.delete(id);
  }

  /** Buildings between the camera and the player turn see-through. */
  private fadeOccluders(self: { x: number; y: number }) {
    if (!this.world) return;
    const head = new THREE.Vector3(self.x + 0.5, 0.6, self.y + 0.5);
    const origin = this.camera.position;
    const dir = head.clone().sub(origin);
    const far = dir.length();
    dir.normalize();
    this.raycaster.set(origin, dir);
    this.raycaster.far = far - 0.2;
    const hit = new Set<THREE.Object3D>();
    for (const b of this.world.buildings) {
      if (!this.raycaster.ray.intersectsBox(b.box)) continue;
      if (this.raycaster.intersectObject(b.group, true).length) hit.add(b.group);
    }
    for (const g of hit) if (!this.ghosted.has(g)) this.setGhost(g, true);
    for (const g of [...this.ghosted]) if (!hit.has(g)) this.setGhost(g, false);
  }

  private setGhost(group: THREE.Object3D, on: boolean) {
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      if (on) {
        mesh.userData.solid = mesh.material;
        mesh.userData.cast = mesh.castShadow;
        mesh.material = this.mats.ghost(mesh.material);
      } else if (mesh.userData.solid) {
        mesh.material = mesh.userData.solid;
      }
    });
    if (on) this.ghosted.add(group); else this.ghosted.delete(group);
  }

  dispose() {
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    for (const id of [...this.people.keys()]) this.removePerson(id);
    this.unload();
    this.shown = null;
    this.mountShown(); // takes down the shared screen's meshes and video texture
    this.factory.dispose();
    this.mats.dispose();
    this.marker.geometry.dispose();
    (this.marker.material as THREE.Material).dispose();
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.scene.environment?.dispose();
    // textures shared by every world on the page hold a listener per renderer; free them so this
    // renderer can go (the next world re-uploads them)
    releaseSceneTextures();
    releaseSignTextures();
    releaseTileTextures();
    releaseModelTemplates();
    releaseBikeGeometry();
    // every Sprite shares one geometry that three.js keeps for the page
    const sprite = new THREE.Sprite();
    sprite.geometry.dispose();
    sprite.material.dispose();
    this.renderer.dispose();
  }
}
