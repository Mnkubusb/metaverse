"use client"
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { inviteLink, spaceAPI, Visibility } from '../../lib/api';
import SpaceSettings from './SpaceSettings';
import { MAIN_AREA, useWebSocket } from '../../contexts/WebSocketsContexts';
import { useAuth } from '../../contexts/authContext';
import { spaceElement } from './SpaceElement';
import { buildWalkability } from '@/lib/collision';
import { ChunkCache, chunkRange, frameChunks } from '@/lib/chunks';
import { pictureLoader, waitsForPictures } from '@/lib/pictures';
import ChatPanel from './ChatPanel';
import AvatarPicker, { AvatarSprite } from '../avatar/AvatarPicker';
import { EMOTES, emojiFor } from '@/lib/emotes';
import { findPlaces, nearestPlace } from '@/lib/places';
import { findInteraction, Interaction, nearestScreen, ScreenSpot, screenDistance, screensIn } from '@/lib/interactions';
import WatchParty, { Rect } from './WatchParty';
import type { Person } from './ChatPanel';
import NoticeBoard from './NoticeBoard';
import { ArrowLeft, Check, Clapperboard, DoorOpen, Expand, Globe, Link2, Box, Lock, MapPin, Map as MapIcon, MousePointer2, MessageCircle, Minimize, Settings } from 'lucide-react';
import Link from 'next/link';
import { useProximityMedia } from '@/lib/useProximityMedia';
import MediaDock, { MediaControls, type ScreenMount } from './MediaDock';
import Joystick, { useCoarsePointer } from './TouchControls';
import { findPath } from '@/lib/pathfind';
import { FOLLOW_STEP_MS, followStep, moveBody } from '@/lib/follow';
import { cn } from '@/lib/utils';
import { isCutout, loadSceneFor, webglAvailable, World3D, type ActorView, type PlacedElement, type SceneData } from '@/lib/world3d';

// A building interior; the outdoor map is the "main" area with the space's own dimensions.
interface AreaDef {
  id: string;
  name: string;
  width: number;
  height: number;
  ground?: 'grass' | 'dark';
}

interface Space {
  name: string;
  dimensions: string;
  elements: spaceElement[];
  areas?: AreaDef[];
  visibility: Visibility;
  role: 'Owner' | 'Member' | null;
  inviteCode: string | null;
  mapId?: string | null;
}

type Direction = "down" | "right" | "left" | "up";

interface Actor {
  // position in tiles; `x`/`y` are the target tile, `rx`/`ry` the rendered (interpolated) position
  x: number;
  y: number;
  rx: number;
  ry: number;
  dir: Direction;
  // rendered velocity (tiles/s), its magnitude, and the facing angle: 0 = south (towards the camera), PI/2 = east
  vx: number;
  vy: number;
  speed: number;
  heading: number;
  name: string;
  avatar: string;
  self?: boolean;
  // bench tile the player sits on; drawn there instead of at x/y
  seat?: { x: number; y: number } | null;
  // Other players arrive as tile steps at uneven moments. They are drawn from an estimate instead:
  // a predicted position (px, py) carried along at their measured velocity (evx, evy) and pulled
  // gently towards their latest tile; `steps` is the recent history the velocity is measured from.
  px?: number;
  py?: number;
  evx?: number;
  evy?: number;
  steps?: [number, number, number][]; // time (ms), tile x, tile y
}

// Where to draw an actor: on its seat when sitting (raised to the bench's seat), else its walking position.
const drawPos = (a: Actor) => (a.seat ? { x: a.seat.x, y: a.seat.y - 0.3 } : { x: a.rx, y: a.ry });

const TILE = 32;
const WALK_SPEED = 2.8;         // tiles per second
const RUN_SPEED = 4.8;          // holding Shift, or following a long tapped route
const HEADING: Record<Direction, number> = { down: 0, right: Math.PI / 2, up: Math.PI, left: -Math.PI / 2 };
const BUBBLE_MS = 6000;         // how long a chat message floats above its author
const EMOTE_MS = 2800;          // how long an emote floats above an avatar
const MINIMAP_W = 200;          // minimap width in CSS pixels
const DEFAULT_AVATAR = "/Characters/WalkAnimations.png";
// Outdoor ground: plain grass, tufts, flowers and darker patches (from tools/campus-map/generate.py)
const GROUND_TILES = ["/campus/grass-a.png", "/campus/grass-b.png", "/campus/grass-c.png", "/campus/grass-d.png"];
// Deterministic scatter of the ground tiles; keep in sync with ground_tile() in the generator.
function groundTile(x: number, y: number) {
  const n = (x * 7919 + y * 104729) % 100;
  return n < 6 ? 2 : n < 24 ? 1 : n < 34 ? 3 : 0;
}

// Avatar sheets: 5x5 grid of 80px frames, 6 frames per direction.
const FRAME = 80;
const SHEET_COLS = 5;
const DIR_BASE: Record<Direction, number> = { down: 0, right: 6, left: 12, up: 18 };
// Drawn 1:1. The sheets are pixel art at native size; scaling 80px frames down to 64
// dropped every fifth row and column of pixels, which made avatars shimmer as they walked.
const AVATAR_SIZE = FRAME;
const FEET_Y = 64;  // the character's feet sit this far down a frame
const HEAD_Y = 14;  // top of the hair
const AVATAR_TOP = FEET_Y - HEAD_Y + 2; // px from the tile's bottom edge to just above the head

// Canvas text uses the app's body face (Atkinson Hyperlegible) once it has loaded.
const FALLBACK_FONT = 'ui-sans-serif, system-ui, sans-serif';
let canvasFont = FALLBACK_FONT;
function resolveCanvasFont() {
  if (typeof document === 'undefined') return;
  const family = getComputedStyle(document.body).getPropertyValue('--font-atkinson').trim();
  if (family) canvasFont = `${family}, ${FALLBACK_FONT}`;
}
const NAME_FONT = () => `700 11px ${canvasFont}`;

const KEY_DIRS: Record<string, Direction> = {
  w: "up", arrowup: "up",
  s: "down", arrowdown: "down",
  a: "left", arrowleft: "left",
  d: "right", arrowright: "right",
};
const DIR_DELTA: Record<Direction, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

const imageCache = new Map<string, HTMLImageElement>();
const loadImage = pictureLoader(imageCache);
const ready = (img: HTMLImageElement | undefined): img is HTMLImageElement =>
  !!img && img.complete && img.naturalWidth > 0;

// Large, soft patches of shade and sunlight over the grass so the repeating tiles read as
// ground. Same lattice and hash as ground_tint() in tools/campus-map/campusmap/textures.py,
// which bakes it into the landing-page overview.
const TINT_CELL = 6; // tiles between lattice points
function tintHash(ix: number, iy: number) {
  let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263)) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) & 0xffff) / 0xffff;
}
function drawGroundTint(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const small = groundTintLattice(width, height);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(small, 0, 0, small.width * TINT_CELL * TILE, small.height * TINT_CELL * TILE);
  ctx.restore();
}

// Floor and wall layers never change while you're in a space, so they're drawn once onto
// offscreen canvases and blitted every frame. A whole campus at TILE pixels a tile is over a
// hundred megapixels, more than a browser will give one canvas, so the full-size picture is
// cut into CHUNK-tile squares drawn when they first come into view (lib/chunks.ts keeps the
// most recently seen ones). The minimap gets its own small picture of the whole area.
const CHUNK = 32;            // tiles per side of a background chunk (1024 px, 4 MB)
const NEW_CHUNKS_PER_FRAME = 2; // drawing more in one frame stutters; the rest show plain ground for a frame or two
const GROUND_FILL = { grass: "#84c669", dark: "#18161c" }; // stand-in for a chunk not drawn yet

type Background = {
  /** the area this picture is of, and its size in tiles */
  area: string; width: number; height: number;
  /** small picture of the whole area for the minimap */
  mini: HTMLCanvasElement;
  /** draw world pixels [sx, sx+sw) x [sy, sy+sh) onto ctx, which is in world pixels */
  draw: (ctx: CanvasRenderingContext2D, sx: number, sy: number, sw: number, sh: number) => void;
  /** draw the chunks around tile (x, y) now (behind the loading screen) */
  warm: (x: number, y: number) => void;
  /** free every canvas; the background can't be drawn afterwards */
  dispose: () => void;
};

const releaseCanvas = (c: HTMLCanvasElement) => { c.width = 0; c.height = 0; }; // Safari frees canvas memory lazily otherwise

/** Everything an area's background needs must be loaded (loadImage) before calling. */
function chunkedBackground(area: string, width: number, height: number, elements: spaceElement[], ground: 'grass' | 'dark', mini: HTMLCanvasElement): Background {
  const cols = Math.ceil(width / CHUNK), rows = Math.ceil(height / CHUNK);
  const span = CHUNK * TILE;
  // floor elements first, then walls, each in placement order; indexed by every chunk they touch
  const layered = ["floor", "wall"].flatMap((layer) => elements.filter((el) => (el.element.layer ?? "floor") === layer));
  const byChunk: spaceElement[][] = Array.from({ length: cols * rows }, () => []);
  for (const e of layered) {
    const { c0, c1, r0, r1 } = chunkRange(e.x * TILE, e.y * TILE, e.element.width * TILE, e.element.height * TILE, span, cols, rows);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) byChunk[r * cols + c]!.push(e);
  }
  let tint: HTMLCanvasElement | null = null; // the ground tint lattice, stretched over the whole area
  // phones get fewer: their browsers cap total canvas memory at a few hundred megabytes
  const coarse = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  const cache = new ChunkCache<HTMLCanvasElement>(coarse ? 12 : 30, releaseCanvas);

  function render(c: number, r: number): HTMLCanvasElement | undefined {
    const canvas = document.createElement("canvas");
    const x0 = c * CHUNK, y0 = r * CHUNK;
    const w = Math.min(CHUNK, width - x0), h = Math.min(CHUNK, height - y0);
    canvas.width = w * TILE;
    canvas.height = h * TILE;
    const ctx = canvas.getContext("2d");
    // null once the browser's canvas memory runs out (Safari): show plain ground, try again later
    if (!ctx) { releaseCanvas(canvas); return undefined; }
    ctx.imageSmoothingEnabled = false;
    ctx.translate(-x0 * TILE, -y0 * TILE);
    if (ground === 'grass') {
      const tiles = GROUND_TILES.map((u) => imageCache.get(u));
      for (let y = y0; y < y0 + h; y++) {
        for (let x = x0; x < x0 + w; x++) {
          const tile = tiles[groundTile(x, y)];
          if (ready(tile)) ctx.drawImage(tile, x * TILE, y * TILE, TILE, TILE);
        }
      }
      tint ??= groundTintLattice(width, height);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(tint, 0, 0, tint.width * TINT_CELL * TILE, tint.height * TINT_CELL * TILE);
      ctx.restore();
    } else {
      ctx.fillStyle = GROUND_FILL.dark;
      ctx.fillRect(x0 * TILE, y0 * TILE, w * TILE, h * TILE);
    }
    for (const e of byChunk[r * cols + c]!) {
      const img = imageCache.get(e.element.imageUrl);
      if (ready(img)) ctx.drawImage(img, e.x * TILE, e.y * TILE, e.element.width * TILE, e.element.height * TILE);
    }
    return canvas;
  }

  let disposed = false;
  return {
    area, width, height, mini,
    draw(ctx, sx, sy, sw, sh) {
      if (disposed) return;
      const { c0, c1, r0, r1 } = chunkRange(sx, sy, sw, sh, span, cols, rows);
      const inView: number[] = [], ring: number[] = [];
      for (let r = r0 - 1; r <= r1 + 1; r++) {
        for (let c = c0 - 1; c <= c1 + 1; c++) {
          if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
          (c >= c0 && c <= c1 && r >= r0 && r <= r1 ? inView : ring).push(r * cols + c);
        }
      }
      const drawn = frameChunks(cache, inView, ring, NEW_CHUNKS_PER_FRAME, (key) => render(key % cols, Math.floor(key / cols)));
      for (const [key, canvas] of drawn) {
        const c = key % cols, r = Math.floor(key / cols);
        if (canvas) {
          ctx.drawImage(canvas, c * span, r * span);
        } else {
          ctx.fillStyle = GROUND_FILL[ground];
          ctx.fillRect(c * span, r * span, Math.min(span, (width - c * CHUNK) * TILE), Math.min(span, (height - r * CHUNK) * TILE));
        }
      }
    },
    warm(x, y) {
      if (disposed) return;
      const { c0, c1, r0, r1 } = chunkRange((x - CHUNK) * TILE, (y - CHUNK) * TILE, 2 * span, 2 * span, span, cols, rows);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const key = r * cols + c;
        const canvas = cache.has(key) ? undefined : render(c, r);
        if (canvas) cache.set(key, canvas);
      }
    },
    dispose() {
      disposed = true;
      cache.clear();
      releaseCanvas(mini);
    },
  };
}

/** The tint lattice as a tiny canvas, one pixel per lattice point (see drawGroundTint). */
function groundTintLattice(width: number, height: number) {
  const cols = Math.floor(width / TINT_CELL) + 2, rows = Math.floor(height / TINT_CELL) + 2;
  const small = document.createElement("canvas");
  small.width = cols;
  small.height = rows;
  const s = small.getContext("2d")!;
  const data = s.createImageData(cols, rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const v = tintHash(x, y), i = (y * cols + x) * 4;
      const [r, g, b, a] = v < 0.5 ? [34, 74, 40, (0.5 - v) * 2 * 46] : [226, 236, 140, (v - 0.5) * 2 * 34];
      data.data.set([r, g, b, Math.round(a)], i);
    }
  }
  s.putImageData(data, 0, 0);
  return small;
}

/** The ground and the floor/wall layers as one picture, `px` pixels a tile: used for the minimap.
 *  Everything it draws must be loaded (loadImage) first. */
function renderBackground(width: number, height: number, elements: spaceElement[], ground: 'grass' | 'dark', px = TILE) {
  const canvas = document.createElement("canvas");
  canvas.width = width * px;
  canvas.height = height * px;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.scale(px / TILE, px / TILE);

  if (ground === 'grass' && px >= TILE / 4) {
    const tiles = GROUND_TILES.map((u) => imageCache.get(u));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const tile = tiles[groundTile(x, y)];
        if (ready(tile)) ctx.drawImage(tile, x * TILE, y * TILE, TILE, TILE);
      }
    }
    drawGroundTint(ctx, width, height);
  } else {
    // a few pixels a tile (the minimap of a big map): the grass tiles' detail wouldn't show
    ctx.fillStyle = GROUND_FILL[ground];
    ctx.fillRect(0, 0, width * TILE, height * TILE); // (in tile pixels: the context is scaled)
    if (ground === 'grass') drawGroundTint(ctx, width, height);
  }
  for (const layer of ["floor", "wall"]) {
    for (const e of elements.filter((el) => (el.element.layer ?? "floor") === layer)) {
      const img = imageCache.get(e.element.imageUrl);
      if (ready(img)) ctx.drawImage(img, e.x * TILE, e.y * TILE, e.element.width * TILE, e.element.height * TILE);
    }
  }
  return canvas;
}

const SpaceGrid = ({ id }: { id: string }) => {
  const { user } = useAuth();
  const { moveUser, serverPosition, users, selfId, chat, lastEmote, sendEmote, selfAvatar: selfAvatarUrl, announceAvatarChange,
    selfSeat, sit, watching } = useWebSocket();
  // private chat opened by clicking a player on the map
  const [dmWith, setDmWith] = useState<Person | null>(null);
  // watch parties: the nearest screen (HUD button) and the one whose panel is open
  const [screen, setScreen] = useState<ScreenSpot | null>(null);
  // the screen shown in the big theater view, and the screen in this room with a show running
  const [theater, setTheater] = useState<ScreenSpot | null>(null);
  const [liveScreen, setLiveScreen] = useState<ScreenSpot | null>(null);
  const shownScreen = theater ?? liveScreen;
  // a different room: its screens are different ones
  useEffect(() => {
    setTheater(null);
    setLiveScreen(null);
    setScreen(null);
    liveRef.current = null;
    screenRef.current = null;
  }, [serverPosition.area]);
  const watchingRef = useRef(watching);
  watchingRef.current = watching;
  const [interaction, setInteraction] = useState<Interaction | null>(null);
  const [openBoard, setOpenBoard] = useState<{ id: string; title: string } | null>(null);
  const interactionRef = useRef<Interaction | null>(null);
  const selfSeatRef = useRef(selfSeat);
  selfSeatRef.current = selfSeat;
  const sitRef = useRef(sit);
  sitRef.current = sit;
  // the seat a "stand up" was last sent for, so holding a direction sends it once
  const standSentRef = useRef<typeof selfSeat>(null);
  const elementsRef = useRef<spaceElement[]>([]);
  const [place, setPlace] = useState<string | null>(null);
  const touch = useCoarsePointer();
  // phones: the minimap and chat start closed to leave room for the joystick
  const [showMinimap, setShowMinimap] = useState(true);
  const [showEmotes, setShowEmotes] = useState(false);
  useEffect(() => { if (touch) setShowMinimap(false); }, [touch]);
  const touchDirRef = useRef<Direction | null>(null);
  // tap-to-walk: the steps still to take, the tile being walked to, and whether to use what's there on arrival
  const pathRef = useRef<Direction[]>([]);
  const targetRef = useRef<{ x: number; y: number; interact: boolean; since: number } | null>(null);
  const cameraRef = useRef({ x: 0, y: 0, zoom: 1 });
  const setTouchDir = useCallback((d: Direction | null) => {
    touchDirRef.current = d;
    if (d) { pathRef.current = []; targetRef.current = null; } // the joystick takes over from a tap
  }, []);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatSeen, setChatSeen] = useState(chat.length);
  useEffect(() => { if (chatOpen) setChatSeen(chat.length); }, [chatOpen, chat.length]);
  const unread = chatOpen ? 0 : chat.slice(chatSeen).filter((m) => !m.system && m.userId !== selfId).length;
  const [fullscreen, setFullscreen] = useState(false);
  const canFullscreen = typeof document !== 'undefined' && !!document.fullscreenEnabled;
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else document.documentElement.requestFullscreen().catch(() => undefined);
  };
  const [copied, setCopied] = useState(false);
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const emotesRef = useRef<Map<string, { emoji: string; start: number }>>(new Map());
  const [space, setSpace] = useState<Space | null>(null);
  // editable settings live apart from the map data so saving them doesn't redraw the map
  const [meta, setMeta] = useState<Pick<Space, 'name' | 'visibility' | 'role' | 'inviteCode'> | null>(null);
  const [error, setError] = useState("");
  const [loadingArt, setLoadingArt] = useState(true);
  const [propsReady, setPropsReady] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const backgroundRef = useRef<Background | null>(null);
  useEffect(() => () => { backgroundRef.current?.dispose(); backgroundRef.current = null; }, []);
  const selfRef = useRef<Actor | null>(null);
  const othersRef = useRef<Map<string, Actor>>(new Map());
  const heldRef = useRef<Direction[]>([]);
  // taps queued so a key pressed and released within one frame still moves a tile
  const tapsRef = useRef<Direction[]>([]);
  const lastStepRef = useRef(0);
  const lastDirRef = useRef<Direction>('down');
  const paceRef = useRef(WALK_SPEED);
  const shiftRef = useRef(false);
  // true while the local player's drawn position leads its tile (moving by keys or joystick), not the other way round
  const glideRef = useRef(false);
  const miniBgRef = useRef<{ src: HTMLCanvasElement; canvas: HTMLCanvasElement } | null>(null);
  const bubblesRef = useRef<Map<string, { text: string; until: number }>>(new Map());
  // history loaded on join shouldn't pop up as bubbles
  const chatSeenRef = useRef(chat.length);

  // The area the player is in: outdoors, or one building interior. Each has its own map.
  const areaId = serverPosition.area;
  const area = useMemo<AreaDef | null>(() => {
    if (!space) return null;
    if (areaId !== MAIN_AREA) {
      const found = space.areas?.find((a) => a.id === areaId);
      if (found) return found;
    }
    const [w, h] = space.dimensions.split('x').map(Number);
    return { id: MAIN_AREA, name: space.name, width: w!, height: h!, ground: 'grass' };
  }, [space, areaId]);
  const indoors = !!area && area.id !== MAIN_AREA;
  // the area on screen (an unknown area id shows the outdoors): its background is the one to draw
  const shownAreaRef = useRef<string | null>(null);
  shownAreaRef.current = area?.id ?? null;

  const dims = useMemo(() => (area ? { w: area.width, h: area.height } : null), [area]);

  const areaElements = useMemo(
    () => (space && area ? space.elements.filter((e) => (e.area ?? MAIN_AREA) === area.id) : []),
    [space, area],
  );

  const isWalkable = useMemo(
    () => (dims ? buildWalkability(dims.w, dims.h, areaElements) : () => false),
    [areaElements, dims],
  );

  const places = useMemo(() => findPlaces(areaElements), [areaElements]);
  const screens = useMemo(() => screensIn(areaElements), [areaElements]);
  const screenRef = useRef<ScreenSpot | null>(null);
  const liveRef = useRef<ScreenSpot | null>(null);

  // door tiles: tap-to-walk routes around them unless you tapped the door itself
  const doorTiles = useMemo(() => {
    const set = new Set<string>();
    for (const e of areaElements) {
      if (!e.to) continue;
      for (let y = e.y; y < e.y + e.element.height; y++)
        for (let x = e.x; x < e.x + e.element.width; x++) set.add(`${x},${y}`);
    }
    return set;
  }, [areaElements]);
  const doorTilesRef = useRef(doorTiles);
  doorTilesRef.current = doorTiles;

  // --- proximity voice / video ---------------------------------------------
  const areaRef = useRef(areaId);
  areaRef.current = areaId;
  const getSelfPosition = useCallback(
    () => (selfRef.current ? { area: areaRef.current, x: selfRef.current.x, y: selfRef.current.y } : null), []);
  const media = useProximityMedia(getSelfPosition);
  const people = useMemo<Person[]>(() => [...users.values()]
    .filter((u) => u.userId !== selfId)
    .map((u) => ({ userId: u.userId, username: u.username ?? 'Player', avatar: u.avatar ?? null })), [users, selfId]);
  const names = useMemo(
    () => new Map([...users.values()].map((u) => [u.userId, u.username ?? 'Player'])), [users]);

  const sprites = useMemo(() => ({
    objects: areaElements.filter((e) => e.element.layer === "objects"),
    top: areaElements.filter((e) => e.element.layer === "topObjects"),
  }), [areaElements]);

  // --- 3D view ---------------------------------------------------------------
  // Outdoors, maps that come with a vector scene are drawn in 3D; rooms and custom maps stay 2D.
  const glRef = useRef<HTMLCanvasElement | null>(null);
  const worldRef = useRef<World3D | null>(null);
  const shownTargetRef = useRef(0);
  const view3dRef = useRef(false);
  const shareVideoRef = useRef<{ id: string; video: HTMLVideoElement } | null>(null);
  const [scene3d, setScene3d] = useState<SceneData | null>(null);
  // whether the lookup for a 3D scene has finished (until then it isn't known which background to build)
  const [sceneChecked, setSceneChecked] = useState(false);
  const [prefer3d, setPrefer3d] = useState(true);
  const [glOk, setGlOk] = useState(true);
  useEffect(() => {
    try { if (localStorage.getItem('space-view') === '2d') setPrefer3d(false); } catch { /* private mode */ }
    setGlOk(webglAvailable());
  }, []);
  const toggleView = useCallback(() => {
    setPrefer3d((v) => {
      try { localStorage.setItem('space-view', v ? '2d' : '3d'); } catch { /* private mode */ }
      return !v;
    });
  }, []);
  const toggleViewRef = useRef(toggleView);
  toggleViewRef.current = toggleView;

  // Mouse look, as in a third-person game: the pointer is captured and moving the mouse turns the
  // camera. Hold the right button for as long as you want to look, or press L to stay in it (Esc leaves).
  const [mouseLook, setMouseLook] = useState(false);
  const holdLookRef = useRef(false);
  const rightHeldRef = useRef(false);
  const lockPointer = useCallback(() => {
    const c = canvasRef.current;
    if (!c || !worldRef.current || !c.requestPointerLock) return;
    const lock = c.requestPointerLock.bind(c) as (o?: { unadjustedMovement: boolean }) => Promise<void> | void;
    // a browser may refuse (no user gesture, an embedded frame): then the pointer simply stays free
    const ask = (o?: { unadjustedMovement: boolean }) => {
      try {
        const asked = lock(o);
        return asked && 'then' in asked ? asked.then(() => true, () => false) : Promise.resolve(true);
      } catch {
        return Promise.resolve(false);
      }
    };
    // raw mouse movement (no pointer acceleration) where the browser offers it, plain capture otherwise
    // (not if this was a right-button hold that has already been let go)
    void ask({ unadjustedMovement: true }).then((ok) => {
      if (!ok && !document.pointerLockElement && !(holdLookRef.current && !rightHeldRef.current)) void ask();
    });
  }, []);
  const toggleLook = useCallback(() => {
    if (document.pointerLockElement) document.exitPointerLock();
    else { holdLookRef.current = false; lockPointer(); }
  }, [lockPointer]);
  const toggleLookRef = useRef(toggleLook);
  toggleLookRef.current = toggleLook;
  useEffect(() => {
    const locked = () => !!canvasRef.current && document.pointerLockElement === canvasRef.current;
    const onChange = () => {
      setMouseLook(locked());
      if (!locked()) holdLookRef.current = false;
      // the right button was let go before the browser granted the capture
      else if (holdLookRef.current && !rightHeldRef.current) document.exitPointerLock();
    };
    const onMove = (e: MouseEvent) => {
      if (!locked()) return;
      // right button released while another was held (that comes as a move, not a button-up)
      if (holdLookRef.current && !(e.buttons & 2)) { rightHeldRef.current = false; document.exitPointerLock(); return; }
      worldRef.current?.orbit(e.movementX, e.movementY, 0.45);
    };
    document.addEventListener('pointerlockchange', onChange);
    document.addEventListener('mousemove', onMove);
    return () => {
      document.removeEventListener('pointerlockchange', onChange);
      document.removeEventListener('mousemove', onMove);
      if (locked()) document.exitPointerLock();
    };
  }, []);
  // leaving the 3D view lets the pointer go
  useEffect(() => { if (!view3dRef.current && document.pointerLockElement) document.exitPointerLock(); });
  // so does opening something to read or type in
  useEffect(() => { if ((chatOpen || openBoard) && document.pointerLockElement) document.exitPointerLock(); }, [chatOpen, openBoard]);
  useEffect(() => {
    if (!space) return;
    let cancelled = false;
    const [w, h] = space.dimensions.split('x').map(Number);
    const generated = space.elements.some((e) => e.element.id.startsWith('campus-'));
    const outdoors = space.elements.filter((e) => (e.area ?? MAIN_AREA) === MAIN_AREA).length;
    loadSceneFor(space.mapId, w!, h!, generated, outdoors).then((s) => {
      if (!cancelled) { setScene3d(s); setSceneChecked(true); }
    });
    return () => { cancelled = true; };
  }, [space]);
  // rooms of those maps are rebuilt in 3D from their placements
  const view3d = !!scene3d && glOk && prefer3d;
  view3dRef.current = view3d;
  // the 3D view outdoors starts without the 2D map's tiles (the minimap follows), but not without the pictures it draws itself
  const waiting = waitsForPictures({ view3d, indoors, artReady: !loadingArt, propsReady });
  const canToggle3dRef = useRef(false);
  canToggle3dRef.current = !!scene3d && glOk; // (the V key does nothing where the toggle button isn't shown)
  useEffect(() => {
    if (!view3d || !glRef.current) return;
    let world: World3D;
    try {
      world = new World3D(glRef.current, (reason) => {
        console.warn(`3D view stopped (${reason}), using the 2D map`);
        setGlOk(false);
      });
    } catch (err) {
      console.warn('3D view unavailable, using the 2D map', err);
      setGlOk(false);
      return;
    }
    worldRef.current = world;
    return () => { worldRef.current = null; world.dispose(); };
  }, [view3d]);

  // back to the 2D view: draw the chunks around the player now, not over the next few frames
  useEffect(() => {
    const me = selfRef.current;
    if (!view3d && me) backgroundRef.current?.warm(me.x, me.y);
  }, [view3d]);
  useEffect(() => {
    const world = worldRef.current;
    if (!view3d || !world || !scene3d || !area) return;
    shownTargetRef.current = 0;
    try {
      if (!indoors) { world.load(scene3d); return; }
      const placed: PlacedElement[] = areaElements.map((e) => ({
        id: e.id, kind: e.element.id.replace(/^campus-/, ''), img: e.element.imageUrl,
        x: e.x, y: e.y, w: e.element.width, h: e.element.height, layer: e.element.layer ?? 'objects',
      }));
      world.loadInterior(area.width, area.height, placed);
      // a share that started before this room (or this renderer) was ready
      const share = shareVideoRef.current;
      if (share) world.showOnScreen(share.id, share.video);
    } catch (err) {
      console.warn('3D scene failed to build, using the 2D map', err);
      setGlOk(false);
    }
  }, [view3d, scene3d, indoors, area, areaElements]);

  // --- data loading ---------------------------------------------------------
  useEffect(() => {
    spaceAPI.getSpace(id)
      .then((res) => {
        setSpace(res.data);
        setMeta({ name: res.data.name, visibility: res.data.visibility, role: res.data.role, inviteCode: res.data.inviteCode });
      })
      .catch((err) => {
        console.error(err);
        setError('Failed to load space');
      });
  }, [id]);

  // the pictures the 3D view outdoors is drawn from
  useEffect(() => {
    if (!scene3d) return;
    let cancelled = false;
    setPropsReady(false);
    Promise.all([...new Set(scene3d.props.filter(isCutout).map((p) => p.img))].map(loadImage)).then(() => { if (!cancelled) setPropsReady(true); });
    return () => { cancelled = true; };
  }, [scene3d]);

  // Redrawn whenever the player changes area (walks into or out of a building).
  useEffect(() => {
    if (!area || !dims || !sceneChecked) return;
    let cancelled = false;
    setLoadingArt(true);
    const urls = new Set([...areaElements.map((e) => e.element.imageUrl), ...GROUND_TILES]);
    const ground = area.ground ?? 'grass';
    Promise.all([...urls].map(loadImage))
      // the minimap's picture: a few pixels a tile (never more than full size)
      .then(() => renderBackground(dims.w, dims.h, areaElements, ground, Math.min(TILE, Math.max(2, Math.ceil((MINIMAP_W * 3) / dims.w)))))
      .then((mini) => {
        if (cancelled) { releaseCanvas(mini); return; }
        // the full-size picture is drawn chunk by chunk as it comes into view (never in the 3D view)
        const bg = chunkedBackground(area.id, dims.w, dims.h, areaElements, ground, mini);
        const me = selfRef.current;
        if (me && !view3dRef.current) bg.warm(me.x, me.y);
        backgroundRef.current?.dispose();
        backgroundRef.current = bg;
        setLoadingArt(false);
      });
    return () => { cancelled = true; };
  }, [area, areaElements, dims, sceneChecked]);

  const selfAvatar = selfAvatarUrl ?? DEFAULT_AVATAR;

  // --- actors ---------------------------------------------------------------
  useEffect(() => {
    // join or rejected move: snap the local player to the server's position
    const self = selfRef.current;
    if (!self) {
      selfRef.current = {
        x: serverPosition.x, y: serverPosition.y, rx: serverPosition.x, ry: serverPosition.y,
        dir: "down", vx: 0, vy: 0, speed: 0, heading: 0, name: user?.username ?? "You", avatar: selfAvatar, self: true,
      };
    } else {
      self.x = self.rx = serverPosition.x;
      self.y = self.ry = serverPosition.y;
      self.vx = self.vy = self.speed = 0;
    }
    pathRef.current = [];
    targetRef.current = null;
  }, [serverPosition, user, selfAvatar]);

  useEffect(() => {
    if (selfRef.current) {
      selfRef.current.avatar = selfAvatar;
      selfRef.current.name = user?.username ?? "You";
    }
  }, [selfAvatar, user]);

  useEffect(() => {
    const actors = othersRef.current;
    for (const [uid, u] of users) {
      if (uid === selfId) continue;
      // only players in the same area are drawn; the rest keep their state in `users`
      if ((u.area ?? MAIN_AREA) !== areaId) { actors.delete(uid); continue; }
      const a = actors.get(uid);
      const avatar = u.avatar || DEFAULT_AVATAR;
      const name = u.username ?? "Player";
      if (!a) {
        actors.set(uid, { x: u.x, y: u.y, rx: u.x, ry: u.y, dir: "down", vx: 0, vy: 0, speed: 0, heading: 0, name, avatar, seat: u.seat ?? null });
        continue;
      }
      if (a.x !== u.x || a.y !== u.y) {
        // far jumps (e.g. a resync) teleport instead of sliding across the map
        if (Math.abs(u.x - a.rx) + Math.abs(u.y - a.ry) > 3) { a.rx = a.px = u.x; a.ry = a.py = u.y; a.steps = []; a.evx = a.evy = 0; }
        else {
          const t = performance.now();
          const steps = (a.steps ?? []).filter(([at]) => t - at < 1500).slice(-8);
          if (!steps.length) steps.push([t - 1000 / WALK_SPEED, a.x, a.y]); // setting off: assume a walking pace
          // a diagonal arrives as two steps a moment apart: count them as one move to where it ended
          const prev = steps[steps.length - 1]!;
          if (steps.length > 1 && t - prev[0] < 130) { prev[1] = u.x; prev[2] = u.y; }
          else steps.push([t, u.x, u.y]);
          // velocity as the best-fit line through the recent steps: two steps that arrive together
          // (a diagonal) or a step that drops out of the window barely change it
          const n = steps.length, mt = steps.reduce((q, st) => q + st[0], 0) / n;
          const mx = steps.reduce((q, st) => q + st[1], 0) / n, my = steps.reduce((q, st) => q + st[2], 0) / n;
          let stt = 0, stx = 0, sty = 0;
          for (const [at, sx, sy] of steps) { const d = (at - mt) / 1000; stt += d * d; stx += d * (sx - mx); sty += d * (sy - my); }
          a.evx = stt > 0.004 ? stx / stt : (u.x - a.x) * WALK_SPEED;
          a.evy = stt > 0.004 ? sty / stt : (u.y - a.y) * WALK_SPEED;
          a.steps = steps;
          if (a.px === undefined) { a.px = a.rx; a.py = a.ry; }
        }
        a.x = u.x;
        a.y = u.y;
      }
      a.avatar = avatar;
      a.seat = u.seat ?? null;
      a.name = name;
    }
    for (const uid of [...actors.keys()]) if (!users.has(uid)) actors.delete(uid);
  }, [users, selfId, areaId]);

  // --- chat bubbles -----------------------------------------------------------
  useEffect(() => {
    const fresh = chat.slice(chatSeenRef.current);
    chatSeenRef.current = chat.length;
    const now = performance.now();
    for (const m of fresh) {
      if (m.system || !m.userId) continue;
      bubblesRef.current.set(m.userId, { text: m.text, until: now + BUBBLE_MS });
    }
  }, [chat]);

  useEffect(() => { elementsRef.current = areaElements; }, [areaElements]);

  // the local player's seat comes from the server ("pose"); moving clears it
  useEffect(() => {
    if (selfRef.current) selfRef.current.seat = selfSeat;
  }, [selfSeat]);

  // Press E (or click the prompt) to use whatever is next to you, or to stand up
  const interact = useCallback(() => {
    if (selfSeatRef.current) {
      sitRef.current(null);
      return;
    }
    const hit = interactionRef.current;
    if (hit?.kind === 'board') setOpenBoard({ id: hit.boardId, title: hit.label === 'notice board' ? 'Notice board' : 'Signboard notes' });
    if (hit?.kind === 'seat') sitRef.current(hit.seat);
  }, []);

  // --- emotes ---------------------------------------------------------------
  // the keyboard handler is registered once, so it calls the latest sendEmote through a ref
  const sendEmoteRef = useRef(sendEmote);
  useEffect(() => { sendEmoteRef.current = sendEmote; }, [sendEmote]);

  useEffect(() => {
    const emoji = lastEmote && emojiFor(lastEmote.emote);
    if (emoji) emotesRef.current.set(lastEmote.userId, { emoji, start: performance.now() });
    if (lastEmote) worldRef.current?.emote(lastEmote.userId, lastEmote.emote, performance.now());
  }, [lastEmote]);

  // Private spaces can only be shared by the owner (the link carries the invite code)
  const shareLink = meta && (meta.visibility !== 'Private' || meta.inviteCode)
    ? inviteLink(id, meta.visibility === 'Private' ? meta.inviteCode : null)
    : null;

  const copyInvite = async () => {
    if (!shareLink) return;
    try {
      await navigator.clipboard.writeText(shareLink!);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy this link to invite people:', shareLink!);
    }
  };

  // --- input ----------------------------------------------------------------
  useEffect(() => {
    const isTyping = (e: KeyboardEvent) =>
      e.target instanceof HTMLElement && (e.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName));
    const down = (e: KeyboardEvent) => {
      shiftRef.current = e.shiftKey;
      if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const emote = EMOTES[Number(e.key) - 1];
      if (emote && !e.repeat) {
        sendEmoteRef.current(emote.id);
        return;
      }
      if (e.key.toLowerCase() === 'e' && !e.repeat) {
        // swallow the key so the "e" doesn't land in the notice board's text box as it opens
        e.preventDefault();
        interact();
        return;
      }
      if (e.key.toLowerCase() === 't' && !e.repeat && (screenRef.current || liveRef.current)) {
        setTheater((cur) => (cur ? null : screenRef.current ?? liveRef.current));
        return;
      }
      if (e.key.toLowerCase() === 'm' && !e.repeat) {
        setShowMinimap((v) => !v);
        return;
      }
      if ((e.key.toLowerCase() === 'q' || e.key.toLowerCase() === 'r') && worldRef.current) {
        worldRef.current.turn(e.key.toLowerCase() === 'q' ? Math.PI / 4 : -Math.PI / 4);
        return;
      }
      if (e.key.toLowerCase() === 'v' && !e.repeat && canToggle3dRef.current) {
        toggleViewRef.current();
        return;
      }
      if (e.key.toLowerCase() === 'l' && !e.repeat) {
        toggleLookRef.current();
        return;
      }
      const dir = KEY_DIRS[e.key.toLowerCase()];
      if (!dir) return;
      e.preventDefault();
      pathRef.current = [];
      targetRef.current = null;
      heldRef.current = [dir, ...heldRef.current.filter((d) => d !== dir)];
      if (!e.repeat && tapsRef.current.length < 3) tapsRef.current.push(dir);
    };
    const up = (e: KeyboardEvent) => {
      shiftRef.current = e.shiftKey;
      const dir = KEY_DIRS[e.key.toLowerCase()];
      if (dir) heldRef.current = heldRef.current.filter((d) => d !== dir);
    };
    const clear = () => { heldRef.current = []; tapsRef.current = []; shiftRef.current = false; };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', clear);
    };
  }, [interact]);

  // --- game loop ------------------------------------------------------------
  useEffect(() => {
    if (!dims || waiting) return;
    let raf = 0;
    let last = performance.now();

    const drawActor = (ctx: CanvasRenderingContext2D, a: Actor, now: number) => {
      const img = imageCache.get(a.avatar) ?? imageCache.get(DEFAULT_AVATAR);
      if (!imageCache.has(a.avatar)) loadImage(a.avatar);
      const { x: ax, y: ay } = drawPos(a);
      // whole pixels only, so the 1:1 sprite never lands between pixels mid-step
      const px = Math.round(ax * TILE), py = Math.round(ay * TILE);
      const cx = px + TILE / 2, feet = py + TILE - 2;
      const moving = a.speed > 0.35;
      if (!a.seat) {
        // contact shadow: a soft core with a fainter rim, squashed slightly while stepping
        const squash = moving ? 0.9 + 0.1 * Math.abs(Math.sin(now / 100 * Math.PI / 3)) : 1;
        ctx.fillStyle = "rgba(18,32,20,0.16)";
        ctx.beginPath();
        ctx.ellipse(cx + 1, feet - 1, 13 * squash, 5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(18,32,20,0.22)";
        ctx.beginPath();
        ctx.ellipse(cx + 1, feet - 1, 8 * squash, 3, 0, 0, Math.PI * 2);
        ctx.fill();
        if (a.self) {
          // a thin ring at your own feet, so you can find yourself in a crowd
          ctx.strokeStyle = "rgba(110,231,183,0.85)";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.ellipse(cx, feet - 1, 15, 6, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      if (!ready(img)) return;
      const left = cx - AVATAR_SIZE / 2;
      if (a.seat) {
        // seated: facing the camera, lower legs hidden behind the bench (crop the frame at the knees)
        const cropH = 52;
        ctx.drawImage(img, 0, 0, FRAME, cropH, left, feet - FEET_Y, AVATAR_SIZE, cropH);
        return;
      }
      const frame = DIR_BASE[a.dir] + (moving ? Math.floor(now / (a.speed > 3.6 ? 70 : 100)) % 6 : 0);
      const sx = (frame % SHEET_COLS) * FRAME, sy = Math.floor(frame / SHEET_COLS) * FRAME;
      // standing still: a slow one-pixel breath so idle players don't look frozen
      const breathe = !moving && Math.floor((now + a.name.length * 397) / 700) % 2 === 1 ? 1 : 0;
      ctx.drawImage(img, sx, sy, FRAME, FRAME, left, feet - FEET_Y + breathe, AVATAR_SIZE, AVATAR_SIZE);
    };

    // Where a player's labels hang: the point just above their head, in the canvas's current space.
    const anchor2d = (a: Actor) => {
      const p = drawPos(a);
      return { cx: Math.round(p.x * TILE + TILE / 2), top: Math.round(p.y * TILE) + TILE - AVATAR_TOP };
    };
    let anchor = anchor2d;

    const drawName = (ctx: CanvasRenderingContext2D, a: Actor) => {
      const { cx: px, top } = anchor(a);
      const py = top - 10;
      ctx.font = NAME_FONT();
      const w = Math.ceil(ctx.measureText(a.name).width) + (a.self ? 20 : 12);
      const h = 17, x = px - w / 2, y = py - h / 2;
      // plate with a soft drop shadow, like the signboards on the map
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.35)";
      ctx.shadowOffsetY = 1;
      ctx.shadowBlur = 3;
      ctx.fillStyle = a.self ? "rgba(22,70,52,0.94)" : "rgba(24,26,32,0.82)";
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 5);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = a.self ? "rgba(110,231,183,0.55)" : "rgba(255,255,255,0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 4.5);
      ctx.stroke();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (a.self) {
        ctx.fillStyle = "#6ee7b7";
        ctx.beginPath();
        ctx.arc(x + 8, py, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#f5f7f2";
      ctx.fillText(a.name, px + (a.self ? 4 : 0), py + 0.5);
    };

    const wrap = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number) => {
      const words = text.split(' ');
      const lines: string[] = [];
      let line = '';
      for (const w of words) {
        const next = line ? `${line} ${w}` : w;
        if (ctx.measureText(next).width > maxWidth && line) {
          lines.push(line);
          line = w;
        } else {
          line = next;
        }
      }
      if (line) lines.push(line);
      if (lines.length > maxLines) {
        lines.length = maxLines;
        lines[maxLines - 1] = lines[maxLines - 1]!.replace(/.{0,2}$/, '…');
      }
      // hard-cut single words that are still too wide
      return lines.map((l) => {
        while (ctx.measureText(l).width > maxWidth && l.length > 1) l = l.slice(0, -2) + '…';
        return l;
      });
    };

    // Lays out every live bubble, nudging later ones upward so nearby players' bubbles don't overlap.
    const drawBubbles = (ctx: CanvasRenderingContext2D, speakers: [string, Actor][], now: number) => {
      ctx.font = `400 12.5px ${canvasFont}`;
      const placed: { x: number; y: number; w: number; h: number }[] = [];
      const items = speakers
        .map(([id, a]) => ({ id, a, bubble: bubblesRef.current.get(id) }))
        .filter((it): it is { id: string; a: Actor; bubble: { text: string; until: number } } => {
          if (!it.bubble) return false;
          if (now > it.bubble.until) { bubblesRef.current.delete(it.id); return false; }
          return true;
        })
        .sort((p, q) => q.a.ry - p.a.ry); // nearest to the camera keeps its natural spot
      for (const { a, bubble } of items) {
        const lines = wrap(ctx, bubble.text, 180, 3);
        const w = Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width))) + 20;
        const h = lines.length * 16 + 12;
        const { cx, top } = anchor(a);
        const tip = top - 26;
        const rect = { x: cx - w / 2, y: tip - h, w, h };
        for (let moved = true; moved;) {
          moved = false;
          for (const r of placed) {
            if (rect.x < r.x + r.w && r.x < rect.x + rect.w && rect.y < r.y + r.h && r.y < rect.y + rect.h) {
              rect.y = r.y - rect.h - 4;
              moved = true;
            }
          }
        }
        placed.push(rect);
        // fade out over the last half second
        // fade out over the last half second; rise into place over the first 200ms
        const age = BUBBLE_MS - (bubble.until - now);
        ctx.globalAlpha = Math.min(1, (bubble.until - now) / 500, age / 200);
        const rise = Math.max(0, 1 - age / 200) * 4;
        const by = rect.y + rise;
        ctx.save();
        ctx.shadowColor = "rgba(10,20,14,0.28)";
        ctx.shadowOffsetY = 2;
        ctx.shadowBlur = 6;
        ctx.fillStyle = "#fbfcf8";
        ctx.beginPath();
        ctx.roundRect(rect.x, by, w, h, 10);
        if (rect.y + h === tip) {
          ctx.moveTo(cx - 6, by + h);
          ctx.lineTo(cx, by + h + 7);
          ctx.lineTo(cx + 6, by + h);
        }
        ctx.fill();
        ctx.restore();
        ctx.fillStyle = "#1c2420";
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        lines.forEach((l, i) => ctx.fillText(l, cx, by + 6 + i * 16));
        ctx.globalAlpha = 1;
      }
    };

    const drawEmotes = (ctx: CanvasRenderingContext2D, speakers: [string, Actor][], now: number) => {
      for (const [id, a] of speakers) {
        const emote = emotesRef.current.get(id);
        if (!emote) continue;
        const t = (now - emote.start) / EMOTE_MS;
        if (t >= 1) { emotesRef.current.delete(id); continue; }
        // pop in, drift upward, fade out over the last 30%
        const pop = Math.min(1, (now - emote.start) / 150);
        ctx.globalAlpha = t > 0.7 ? (1 - t) / 0.3 : 1;
        ctx.font = `${Math.round(18 + 10 * pop)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        // just past the right end of the name tag
        ctx.save();
        ctx.font = NAME_FONT();
        const tagHalf = ctx.measureText(a.name).width / 2 + (a.self ? 10 : 6);
        ctx.restore();
        const at = anchor(a);
        ctx.fillText(emote.emoji, at.cx + tagHalf + 14, at.top - 10 - t * 22);
        ctx.globalAlpha = 1;
      }
    };

    let vignette: { w: number; h: number; indoors: boolean; fill: CanvasGradient } | null = null;
    resolveCanvasFont();
    let lastPlaceCheck = 0;
    let lastMinimap = 0;
    const drawMinimap = (self: Actor) => {
      const mini = minimapRef.current;
      const full = backgroundRef.current;
      const bg = full && full.area === shownAreaRef.current ? full.mini : null;
      if (!mini) return;
      const dpr = window.devicePixelRatio || 1;
      const w = MINIMAP_W, h = Math.round(MINIMAP_W * dims.h / dims.w);
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      if (mini.width !== pw || mini.height !== ph) { mini.width = pw; mini.height = ph; }
      const m = mini.getContext("2d")!;
      m.setTransform(dpr, 0, 0, dpr, 0, 0);
      // until this area's picture is ready (3D starts without it): only the people, never the last area's map
      m.clearRect(0, 0, w, h);
      if (bg) {
        // scale the background picture to the minimap's size once and reuse that
        let small = miniBgRef.current;
        if (!small || small.src !== bg || small.canvas.width !== pw) {
          const c = document.createElement('canvas');
          c.width = pw; c.height = ph;
          const g = c.getContext('2d')!;
          g.imageSmoothingEnabled = true;
          g.drawImage(bg, 0, 0, c.width, c.height);
          small = miniBgRef.current = { src: bg, canvas: c };
        }
        m.drawImage(small.canvas, 0, 0, w, h);
      }
      const sx = w / dims.w, sy = h / dims.h;
      for (const a of othersRef.current.values()) {
        m.fillStyle = "#f8fafc";
        m.beginPath(); m.arc((a.rx + 0.5) * sx, (a.ry + 0.5) * sy, 3, 0, Math.PI * 2); m.fill();
        m.strokeStyle = "#0f172a"; m.lineWidth = 1; m.stroke();
      }
      m.fillStyle = "#22c55e";
      m.beginPath(); m.arc((self.rx + 0.5) * sx, (self.ry + 0.5) * sy, 4, 0, Math.PI * 2); m.fill();
      m.strokeStyle = "#ffffff"; m.lineWidth = 1.5; m.stroke();
    };

    const tick = (now: number) => {
      const dt = Math.min(now - last, 100);
      last = now;
      const canvas = canvasRef.current;
      const self = selfRef.current;
      if (!canvas || !self) { raf = requestAnimationFrame(tick); return; }

      // --- moving the local player ---------------------------------------------------------
      // While a direction is held the player glides: a continuous position moved straight along
      // the wished direction, with the tile (what the server and other players see) following it.
      // A tapped route is walked tile by tile instead, and the drawn position chases it.
      const lag = Math.hypot(self.x - self.rx, self.y - self.ry);
      const arrived = lag < 0.08 && self.speed < 0.4;
      const held = heldRef.current;
      const pace = shiftRef.current || pathRef.current.length > 10 ? RUN_SPEED : WALK_SPEED;
      const sdt = dt / 1000;
      // Keys and the joystick are relative to the screen; in 3D the camera can be swung round, so
      // "up" means away from the camera, whichever way that is on the map.
      const yaw = view3d ? worldRef.current?.heading ?? 0 : 0;
      const toWorld = (sx: number, sy: number): [number, number] | null => {
        if (!sx && !sy) return null;
        let wx = Math.cos(yaw) * sx - Math.sin(yaw) * sy, wy = -Math.sin(yaw) * sx - Math.cos(yaw) * sy;
        // within a few degrees of an axis: straight along it, so corridors don't cause sidesteps
        if (Math.abs(wx) < Math.abs(wy) * 0.14) wx = 0;
        if (Math.abs(wy) < Math.abs(wx) * 0.14) wy = 0;
        const len = Math.hypot(wx, wy);
        return [wx / len, wy / len];
      };
      const SCREEN: Record<Direction, [number, number]> = { up: [0, 1], down: [0, -1], left: [-1, 0], right: [1, 0] };
      const has = (d: Direction) => (held.includes(d) ? 1 : 0);
      const wish = toWorld(has('right') - has('left'), has('up') - has('down'))
        ?? (touchDirRef.current ? toWorld(...SCREEN[touchDirRef.current]) : null);
      if (wish) {
        glideRef.current = true;
        tapsRef.current = [];
      } else if (tapsRef.current.length) {
        // a key pressed and released within one frame: one tile that way
        const w = toWorld(...SCREEN[tapsRef.current.shift()!])!;
        pathRef.current = [Math.abs(w[0]) >= Math.abs(w[1]) ? (w[0] > 0 ? 'right' : 'left') : (w[1] > 0 ? 'down' : 'up')];
      }
      if (!wish && pathRef.current.length) glideRef.current = false;

      let dir: Direction | undefined;
      // pressing a direction while seated stands you up (as walking away does on the server)
      if (wish && self.seat && selfSeatRef.current && standSentRef.current !== selfSeatRef.current) {
        standSentRef.current = selfSeatRef.current; // once per seat: the server's reply clears it
        sitRef.current(null);
      }
      if (glideRef.current && (!self.seat || wish)) {
        const REACH = 0.22; // how far towards a solid tile the body may lean out of its own (0.5 would touch it)
        const cx = Math.round(self.rx);
        const cy0 = Math.round(self.ry);
        let tvx = wish ? wish[0] * pace : 0, tvy = wish ? wish[1] * pace : 0;
        if (wish) {
          // walking straight into something small (a desk, a notice board): steer round it if the way past is clear
          const sx = Math.sign(wish[0]), sy = Math.sign(wish[1]);
          const nearer = (off: number) => (off >= 0 ? [1, -1] : [-1, 1]);
          if (sx && Math.abs(wish[1]) < 0.3 && !isWalkable(cx + sx, cy0) && (self.rx - cx) * sx > REACH - 0.1) {
            const side = nearer(self.ry - cy0).find((sd) => isWalkable(cx, cy0 + sd) && isWalkable(cx + sx, cy0 + sd));
            if (side) tvy = side * pace;
          } else if (sy && Math.abs(wish[0]) < 0.3 && !isWalkable(cx, cy0 + sy) && (self.ry - cy0) * sy > REACH - 0.1) {
            const side = nearer(self.rx - cx).find((sd) => isWalkable(cx + sd, cy0) && isWalkable(cx + sd, cy0 + sy));
            if (side) tvx = side * pace;
          }
        }
        // speed up and slow down over a moment rather than instantly
        const k = 1 - Math.exp(-sdt * (wish ? 9 : 14));
        self.vx += (tvx - self.vx) * k;
        self.vy += (tvy - self.vy) * k;
        // one axis at a time, stopping short of anything solid
        const fromX = self.rx, fromY = self.ry;
        Object.assign(self, moveBody({ x: self.rx, y: self.ry }, { x: self.vx, y: self.vy }, sdt, isWalkable, REACH));
        // cutting a corner the tile couldn't follow (between a wall and a door, say): don't, rather
        // than walk in and be pulled back
        const doorAt = (x: number, y: number) => doorTilesRef.current.has(`${x},${y}`);
        if (followStep(self, { x: self.rx, y: self.ry }, { x: self.vx, y: self.vy }, isWalkable, doorAt) === 'stuck') {
          self.ry = fromY; self.vy = 0;
          if (followStep(self, { x: self.rx, y: self.ry }, { x: self.vx, y: 0 }, isWalkable, doorAt) === 'stuck') { self.rx = fromX; self.vx = 0; }
        }
        if (!wish && Math.hypot(self.vx, self.vy) < 0.05) self.vx = self.vy = 0; // stands where it stopped
        if (wish && Math.hypot(self.vx, self.vy) < 0.4) { self.heading = Math.atan2(wish[0], wish[1]); } // pushing against a wall: face it

        // the tile follows, a step at a time (the server accepts one tile per move, 60 ms apart)
        if (now - lastStepRef.current >= FOLLOW_STEP_MS) {
          const step = followStep(self, { x: self.rx, y: self.ry }, { x: self.vx, y: self.vy }, isWalkable, doorAt);
          if (step === 'stuck') {
            // the body cut a corner the tile can't follow: bring it back to its tile
            self.rx = self.x; self.ry = self.y; self.vx = self.vy = 0;
          } else if (step) {
            self.x = step.x;
            self.y = step.y;
            lastStepRef.current = now;
            paceRef.current = pace;
            moveUser(self.x, self.y);
          }
        }
      } else {
        const stepMs = 1000 / pace;
        const canStep = lag < 1.4 && now - lastStepRef.current >= stepMs;
        dir = canStep ? pathRef.current.shift() : undefined;
        if (dir) {
          const [dx, dy] = DIR_DELTA[dir];
          const nx = self.x + dx, ny = self.y + dy;
          if (isWalkable(nx, ny)) {
            self.x = nx;
            self.y = ny;
            lastStepRef.current = now;
            lastDirRef.current = dir;
            paceRef.current = pace;
            moveUser(nx, ny);
          } else {
            // the route got blocked: turn to face it, and drop the route rather than walk into the wall
            if (self.speed < 0.4) { self.heading = HEADING[dir]; self.dir = dir; }
            pathRef.current = [];
            targetRef.current = null;
          }
        }
      }
      // reached a tapped bench or board: use it
      const target = targetRef.current;
      if (target && pathRef.current.length === 0 && arrived && !dir) {
        targetRef.current = null;
        if (target.interact) {
          const hit = findInteraction(elementsRef.current, self.x, self.y);
          if (hit) {
            interactionRef.current = hit;
            interact();
          }
        }
      }

      // Everyone not gliding is drawn chasing a point with a little inertia: the local player on a
      // tapped route chases the middle of their next step (so a staircase of steps is walked as a
      // straight line), other players their predicted position.
      const ease = 1 - Math.exp(-sdt * 13);
      for (const a of [self, ...othersRef.current.values()]) {
        if (!(a.self && glideRef.current)) {
          let aimX = a.x, aimY = a.y;
          if (a.self) {
            const route = pathRef.current;
            if (route.length) {
              // half a step ahead: on a staircase of steps these midpoints lie on one straight line
              const [d1x, d1y] = DIR_DELTA[route[0]!];
              aimX += d1x / 2; aimY += d1y / 2;
            }
          } else if (a.px !== undefined && a.py !== undefined) {
            const last = a.steps?.[a.steps.length - 1]?.[0] ?? 0;
            if (now - last > 750) { const stop = Math.exp(-sdt * 8); a.evx = (a.evx ?? 0) * stop; a.evy = (a.evy ?? 0) * stop; } // they have stopped
            const pull = 1 - Math.exp(-sdt * 1.6);
            a.px += (a.evx ?? 0) * sdt + (a.x - a.px) * pull;
            a.py += (a.evy ?? 0) * sdt + (a.y - a.py) * pull;
            // never more than most of a tile from where the server says they are
            a.px = Math.min(a.x + 0.8, Math.max(a.x - 0.8, a.px));
            a.py = Math.min(a.y + 0.8, Math.max(a.y - 0.8, a.py));
            aimX = a.px; aimY = a.py;
          }
          const tx = aimX - a.rx, ty = aimY - a.ry, d = Math.hypot(tx, ty);
          const top = a.self ? paceRef.current : Math.max(WALK_SPEED, Math.hypot(a.evx ?? 0, a.evy ?? 0) * 1.2, d * 3.4);
          const want = d < 0.01 ? 0 : Math.min(top * (d > 1.8 ? d / 1.8 : 1), d / Math.max(sdt, 0.001));
          a.vx += ((d ? (tx / d) * want : 0) - a.vx) * ease;
          a.vy += ((d ? (ty / d) * want : 0) - a.vy) * ease;
          a.rx += a.vx * sdt;
          a.ry += a.vy * sdt;
          if (d < 0.01 && Math.hypot(a.vx, a.vy) < 0.05) { a.rx = aimX; a.ry = aimY; a.vx = a.vy = 0; }
        }
        a.speed = Math.hypot(a.vx, a.vy);
        if (a.speed > 0.4) {
          a.heading = Math.atan2(a.vx, a.vy);
          const ax = Math.abs(a.vx), ay = Math.abs(a.vy);
          if (ax > ay * 1.2) a.dir = a.vx > 0 ? "right" : "left";
          else if (ay > ax * 1.2) a.dir = a.vy > 0 ? "down" : "up";
        }
      }

      // resize to the container
      const parent = canvas.parentElement;
      const cw = parent?.clientWidth ?? window.innerWidth, ch = parent?.clientHeight ?? window.innerHeight;
      const world = view3d ? worldRef.current : null;
      const actorList = [self, ...othersRef.current.values()];
      if (world) {
        // 3D: the world is drawn on the WebGL canvas underneath; this canvas only carries the labels
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
          canvas.width = Math.round(cw * dpr);
          canvas.height = Math.round(ch * dpr);
        }
        const ctx = canvas.getContext("2d")!;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cw, ch);
        world.resize(cw, ch, dpr);
        const t = targetRef.current;
        if ((t?.since ?? 0) !== shownTargetRef.current) { shownTargetRef.current = t?.since ?? 0; world.setTarget(t, now); }
        const ids = [selfId, ...othersRef.current.keys()];
        const views: ActorView[] = actorList.map((a, i) => ({
          id: ids[i]!, x: a.seat ? a.seat.x : a.rx, y: a.seat ? a.seat.y : a.ry, heading: a.heading, speed: a.speed,
          avatar: a.avatar, seated: !!a.seat, seatFacing: indoors ? Math.PI : 0, self: !!a.self,
        }));
        try {
          world.frame(now, dt, { x: views[0]!.x, y: views[0]!.y }, views);
        } catch (err) {
          // keep the loop (and movement) alive; drop to the 2D map
          console.warn('3D view failed, using the 2D map', err);
          setGlOk(false);
        }
        anchor = (a: Actor) => {
          const p = world.project(a.seat ? a.seat.x : a.rx, a.seat ? a.seat.y : a.ry, a.seat ? 0.86 : 1.1);
          // behind the camera: park the label off-screen
          return p.visible ? { cx: Math.round(p.x), top: Math.round(p.y) + 8 } : { cx: -9999, top: -9999 };
        };
        actorList.forEach((a) => drawName(ctx, a));
        const speakers: [string, Actor][] = [[selfId, self], ...othersRef.current.entries()];
        drawBubbles(ctx, speakers, now);
        drawEmotes(ctx, speakers, now);
      } else {
      anchor = anchor2d;
      // backing store at device resolution: pixel art scales by a whole factor on retina
      // screens instead of being upscaled by the compositor, and canvas text stays sharp
      const dpr = Math.min(3, Math.max(1, Math.round((window.devicePixelRatio || 1) * 2) / 2));
      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr);
        canvas.height = Math.round(ch * dpr);
      }
      const ctx = canvas.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;

      // Rooms are small, so indoors the view is magnified (whole pixels only) to fill the screen.
      const worldW = dims.w * TILE, worldH = dims.h * TILE;
      const zoom = indoors ? Math.max(1, Math.min(2, Math.floor(Math.min(cw / worldW, ch / worldH)))) : 1;
      const vw = cw / zoom, vh = ch / zoom;
      // camera follows the player, clamped to the world (centred if the world is smaller)
      const camX = worldW <= vw ? (worldW - vw) / 2 : Math.max(0, Math.min(self.rx * TILE + TILE / 2 - vw / 2, worldW - vw));
      const camY = worldH <= vh ? (worldH - vh) / 2 : Math.max(0, Math.min(self.ry * TILE + TILE / 2 - vh / 2, worldH - vh));

      ctx.fillStyle = indoors ? "#141318" : "#2f3b2a";
      ctx.fillRect(0, 0, cw, ch);
      cameraRef.current = { x: Math.round(camX), y: Math.round(camY), zoom };
      ctx.save();
      ctx.scale(zoom, zoom);
      ctx.translate(-Math.round(camX), -Math.round(camY));
      const bg = backgroundRef.current;
      if (bg && bg.area === shownAreaRef.current && bg.width === dims.w && bg.height === dims.h) { // (not the last area's while the next loads)
        // only the chunks in view are drawn (and rendered the first time they're seen)
        const sx = Math.max(0, Math.floor(camX)), sy = Math.max(0, Math.floor(camY));
        const sw = Math.min(dims.w * TILE - sx, Math.ceil(vw) + 2), sh = Math.min(dims.h * TILE - sy, Math.ceil(vh) + 2);
        if (sw > 0 && sh > 0) bg.draw(ctx, sx, sy, sw, sh);
      }
      if (targetRef.current) {
        // a pulsing ring on the tile being walked to
        const t = targetRef.current;
        const pulse = 0.5 + 0.5 * Math.sin((now - t.since) / 140);
        ctx.strokeStyle = `rgba(52, 211, 153, ${0.55 + 0.4 * pulse})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(t.x * TILE + TILE / 2, t.y * TILE + TILE - 6, 9 + 3 * pulse, 4 + 1.5 * pulse, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // objects and players, sorted by their bottom edge so nearer things overlap farther ones
      const actors = [self, ...othersRef.current.values()];
      const drawables: { bottom: number; draw: () => void }[] = [
        ...sprites.objects.map((e) => ({
          bottom: e.y + e.element.height,
          draw: () => {
            const img = imageCache.get(e.element.imageUrl);
            if (ready(img)) ctx.drawImage(img, e.x * TILE, e.y * TILE, e.element.width * TILE, e.element.height * TILE);
          },
        })),
        // seated players sort just in front of their bench
        ...actors.map((a) => ({ bottom: (a.seat ? a.seat.y : a.ry) + 1 + 0.02, draw: () => drawActor(ctx, a, now) })),
      ];
      drawables.sort((a, b) => a.bottom - b.bottom);
      drawables.forEach((d) => d.draw());

      for (const e of sprites.top) {
        const img = imageCache.get(e.element.imageUrl);
        if (ready(img)) ctx.drawImage(img, e.x * TILE, e.y * TILE, e.element.width * TILE, e.element.height * TILE);
      }
      // screens: idle ones show a title card; the one playing in this room has the video laid
      // over it by <WatchParty>, so only its black backing is drawn here
      for (const sc of screens) {
        const [l, t, r, b] = sc.inset;
        const x = sc.x * TILE + l, y = sc.y * TILE + t, sw = sc.width * TILE - l - r, sh = sc.height * TILE - t - b;
        if (sw < 20 || sh < 12) continue;
        const live = watchingRef.current.get(sc.screenId);
        ctx.save();
        if (live) {
          ctx.fillStyle = "#000";
          ctx.fillRect(x, y, sw, sh);
          if (liveRef.current?.screenId !== sc.screenId) {
            ctx.fillStyle = "#e11d48";
            ctx.fillRect(x + 4, y + 4, 26, 11);
            ctx.font = `700 8px ${canvasFont}`;
            ctx.fillStyle = "#fff"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
            ctx.fillText("LIVE", x + 8, y + 10);
          }
        } else {
          const g = ctx.createLinearGradient(x, y, x, y + sh);
          g.addColorStop(0, "#1b2230"); g.addColorStop(1, "#0b0e14");
          ctx.fillStyle = g;
          ctx.fillRect(x, y, sw, sh);
          // a soft projector glow sweeping across, and the call to action
          const sweep = (now / 3200) % 1;
          const glow = ctx.createRadialGradient(x + sw * sweep, y + sh * 0.4, 2, x + sw * sweep, y + sh * 0.4, sw * 0.6);
          glow.addColorStop(0, "rgba(110,231,183,0.10)"); glow.addColorStop(1, "rgba(110,231,183,0)");
          ctx.fillStyle = glow;
          ctx.fillRect(x, y, sw, sh);
          if (sh >= 40) {
            const cx = x + sw / 2, cy = y + sh / 2 - 6, rr = Math.min(12, sh / 6);
            ctx.strokeStyle = "rgba(245,247,242,0.55)"; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(cx, cy, rr + 6, 0, Math.PI * 2); ctx.stroke();
            ctx.fillStyle = "rgba(245,247,242,0.8)";
            ctx.beginPath(); ctx.moveTo(cx - rr * 0.45, cy - rr * 0.7); ctx.lineTo(cx + rr * 0.75, cy); ctx.lineTo(cx - rr * 0.45, cy + rr * 0.7); ctx.closePath(); ctx.fill();
            ctx.font = `700 9px ${canvasFont}`;
            ctx.textAlign = "center"; ctx.textBaseline = "middle";
            ctx.fillStyle = "rgba(245,247,242,0.7)";
            ctx.fillText("Press T to watch together", cx, cy + rr + 16);
          }
        }
        ctx.restore();
      }
      // lights down: while a show runs on a cinema or projector screen in this room, the room
      // dims and the screen throws a cool wash of light over the front rows
      const show = liveRef.current;
      if (indoors && show && (show.label === 'cinema screen' || show.label === 'projector screen')) {
        ctx.save();
        ctx.fillStyle = "rgba(4,5,9,0.58)";
        ctx.fillRect(0, 0, worldW, worldH);
        const cx = (show.x + show.width / 2) * TILE, cy = (show.y + show.height) * TILE;
        const wash = ctx.createRadialGradient(cx, cy, 8, cx, cy, show.width * TILE * 0.9);
        const flicker = 0.10 + 0.03 * Math.sin(now / 230) + 0.02 * Math.sin(now / 97);
        wash.addColorStop(0, `rgba(150,180,255,${flicker})`);
        wash.addColorStop(1, "rgba(150,180,255,0)");
        ctx.fillStyle = wash;
        ctx.fillRect(0, 0, worldW, worldH);
        ctx.restore();
      }
      actors.forEach((a) => drawName(ctx, a));
      const speakers: [string, Actor][] = [[selfId, self], ...othersRef.current.entries()];
      drawBubbles(ctx, speakers, now);
      drawEmotes(ctx, speakers, now);
      ctx.restore();

      // a gentle vignette pulls the eye to the middle of the screen, where you are
      if (!vignette || vignette.w !== cw || vignette.h !== ch || vignette.indoors !== indoors) {
        const g = ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.35, cw / 2, ch / 2, Math.hypot(cw, ch) / 2);
        g.addColorStop(0, "rgba(8,14,10,0)");
        g.addColorStop(1, indoors ? "rgba(8,6,12,0.42)" : "rgba(8,20,12,0.30)");
        vignette = { w: cw, h: ch, indoors, fill: g };
      }
      ctx.fillStyle = vignette.fill;
      ctx.fillRect(0, 0, cw, ch);
      }

      // HUD updates that don't need 60fps
      if (now - lastPlaceCheck > 250) {
        lastPlaceCheck = now;
        setPlace(indoors ? `Inside ${area!.name}` : nearestPlace(places, self.x, self.y));
        const px = self.seat ? self.seat.x : self.x, py = self.seat ? self.seat.y : self.y;
        const live = screens.filter((sc) => watchingRef.current.has(sc.screenId))
          .sort((p, q) => screenDistance(p, px, py) - screenDistance(q, px, py))[0] ?? null;
        if (live?.screenId !== liveRef.current?.screenId) {
          liveRef.current = live;
          setLiveScreen(live);
        }
        const near = nearestScreen(screens, px, py);
        if (near?.screenId !== screenRef.current?.screenId) {
          screenRef.current = near;
          setScreen(near);
        }
        const hit = self.seat ? null : findInteraction(elementsRef.current, self.x, self.y);
        if (JSON.stringify(hit) !== JSON.stringify(interactionRef.current)) {
          interactionRef.current = hit;
          setInteraction(hit);
        }
      }
      if (now - lastMinimap > 100) {
        lastMinimap = now;
        drawMinimap(self);
      }

      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [dims, waiting, isWalkable, sprites, moveUser, selfId, places, indoors, area, interact, screens, view3d]);

  // Where the shown screen's picture is on the page (the video is laid over it), and how loud
  // the room's copy is from where you stand: full within 2 tiles, silent 14 tiles away.
  const rectOf = useCallback((sc: ScreenSpot | null): Rect | null => {
    const cam = cameraRef.current;
    if (!sc || !canvasRef.current) return null;
    if (view3dRef.current) {
      // in 3D: the room's screen, or outdoors the screen's cut-out; null while it can't be seen
      const [l, t, r, b] = sc.inset;
      const w = sc.width * TILE, h = sc.height * TILE;
      return worldRef.current?.screenRect(sc.screenId, { x: sc.x, y: sc.y, w: sc.width, h: sc.height, inset: [l / w, t / h, r / w, b / h] }) ?? null;
    }
    const [l, t, r, b] = sc.inset;
    return {
      left: (sc.x * TILE + l - cam.x) * cam.zoom,
      top: (sc.y * TILE + t - cam.y) * cam.zoom,
      width: (sc.width * TILE - l - r) * cam.zoom,
      height: (sc.height * TILE - t - b) * cam.zoom,
    };
  }, []);
  const worldRect = useCallback(() => rectOf(shownScreen), [rectOf, shownScreen]);

  // A shared screen plays on the room's own screen when there is one: the TV, projector or cinema
  // screen nearest the presenter when they started (and not one already running a watch party).
  const presenterId = media.sharing ? selfId : media.remote.find((r) => r.screen)?.userId ?? null;
  const [shareSpot, setShareSpot] = useState<ScreenSpot | null>(null);
  useEffect(() => {
    if (!presenterId) { setShareSpot(null); return; }
    setShareSpot((cur) => {
      const open = screens.filter((sc) => !watching.has(sc.screenId));
      if (cur && open.some((sc) => sc.screenId === cur.screenId)) return cur; // stays put while they present
      // a computer lab without a big screen: the monitors carry it (in 3D, where they are real screens)
      const lab = view3d && indoors && areaElements.some((e) => e.element.id === 'campus-pc-desk');
      if (!open.length) return lab ? cur?.screenId === 'monitors' ? cur : { screenId: 'monitors', label: 'computer screens', x: 0, y: 0, width: 0, height: 0, inset: [0, 0, 0, 0] } : null;
      const who = presenterId === selfId ? selfRef.current : othersRef.current.get(presenterId);
      if (!who) return null;
      const px = who.seat ? who.seat.x : who.x, py = who.seat ? who.seat.y : who.y;
      return open.sort((p, q) => screenDistance(p, px, py) - screenDistance(q, px, py))[0]!;
    });
  }, [presenterId, screens, watching, selfId, view3d, indoors, areaElements]);
  const screenMount = useMemo<ScreenMount | null>(() => {
    // in 3D only rooms have real screens to play on; the open-air screen is a flat cut-out there
    if (!shareSpot || (view3d && !indoors)) return null;
    return {
      label: shareSpot.label,
      attach: (video) => {
        shareVideoRef.current = video ? { id: shareSpot.screenId, video } : null;
        if (view3d) worldRef.current?.showOnScreen(shareSpot.screenId, video);
        return view3d;
      },
      rect: () => rectOf(shareSpot),
    };
  }, [shareSpot, view3d, indoors, rectOf]);
  const proximity = useCallback(() => {
    const sc = shownScreen, self = selfRef.current;
    if (!sc || !self) return 0;
    const d = screenDistance(sc, self.seat ? self.seat.x : self.x, self.seat ? self.seat.y : self.y);
    return Math.max(0, Math.min(1, 1 - (d - 2) / 12));
  }, [shownScreen]);

  // --- tap / click to walk ------------------------------------------------------------------
  const pressRef = useRef<{ x: number; y: number; id: number } | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const draggedRef = useRef(false);
  const walkToTileRef = useRef<(x: number, y: number) => void>(() => undefined);
  const walkTo = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current, self = selfRef.current;
    if (!canvas || !self || !dims) return;
    const r = canvas.getBoundingClientRect();
    const cam = cameraRef.current;
    const world = worldRef.current, px = clientX - r.left, py = clientY - r.top;
    if (world) {
      // clicked on another player's body (in 3D they stand up off the ground): message them
      // (the one in front, lowest on screen, when two overlap)
      let hit: { uid: string; a: Actor; at: number } | null = null;
      for (const [uid, a] of othersRef.current) {
        const ax = a.seat ? a.seat.x : a.rx, ay = a.seat ? a.seat.y : a.ry;
        const feet = world.project(ax, ay, 0), head = world.project(ax, ay, a.seat ? 0.86 : 1.0);
        const tall = feet.y - head.y;
        if (feet.visible && tall > 4 && py >= head.y - tall * 0.1 && py <= feet.y && Math.abs(px - feet.x) <= tall * 0.3 && (!hit || feet.y > hit.at)) {
          hit = { uid, a, at: feet.y };
        }
      }
      if (hit) {
        setDmWith({ userId: hit.uid, username: hit.a.name, avatar: hit.a.avatar });
        return;
      }
    }
    const picked = world?.pick(px, py);
    if (world && !picked) return;
    const tx = picked ? picked.x : Math.floor(((clientX - r.left) / cam.zoom + cam.x) / TILE);
    const ty = picked ? picked.y : Math.floor(((clientY - r.top) / cam.zoom + cam.y) / TILE);
    walkToTileRef.current(tx, ty);
  }, [dims]);
  const walkToTile = useCallback((tx: number, ty: number) => {
    const self = selfRef.current;
    if (!self || !dims) return;
    if (tx < 0 || ty < 0 || tx >= dims.w || ty >= dims.h) return;
    // clicked another player (their feet tile, or on the flat map the tile their head is drawn on): message them
    const flat = !worldRef.current;
    for (const [uid, a] of othersRef.current) {
      const p = a.seat ?? { x: Math.round(a.rx), y: Math.round(a.ry) };
      if (tx === p.x && (ty === p.y || (flat && ty === p.y - 1))) {
        setDmWith({ userId: uid, username: a.name, avatar: a.avatar });
        return;
      }
    }
    // tapped something you can use (a bench, a board)? walk up to it and use it
    const usable = elementsRef.current.some((e) =>
      ['campus-notice-board', 'campus-sign-welcome', 'campus-sign-hostels', 'campus-bench', 'campus-chair', 'campus-chair-red',
        'campus-seat-row', 'campus-bench-long', 'campus-sofa'].includes(e.element.id) &&
      tx >= e.x && tx < e.x + e.element.width && ty >= e.y && ty < e.y + e.element.height);
    const exact = isWalkable(tx, ty) && !usable;
    // the middle of a forest or a building: nothing next to it to walk to, so don't search the
    // whole map to find that out
    if (!exact && ![-1, 0, 1].some((dx) => [-1, 0, 1].some((dy) => (dx || dy) && isWalkable(tx + dx, ty + dy)))) return;
    const goal = exact
      ? (x: number, y: number) => x === tx && y === ty
      // a blocked tile (a tree, a building, a bench): the nearest free tile next to it
      : (x: number, y: number) => Math.max(Math.abs(x - tx), Math.abs(y - ty)) <= 1 && !(x === tx && y === ty);
    const from = { x: self.x, y: self.y };
    const path = findPath(from, goal, isWalkable, doorTiles);
    if (!path) return;
    pathRef.current = path;
    // stand up first if seated (moving does that on the server too)
    if (selfSeatRef.current && path.length) sitRef.current(null);
    let end = { ...from };
    for (const d of path) { end = { x: end.x + DIR_DELTA[d][0], y: end.y + DIR_DELTA[d][1] }; }
    // already next to it (empty path): the game loop uses it on the next frame
    targetRef.current = { x: end.x, y: end.y, interact: usable, since: performance.now() };
  }, [dims, isWalkable, doorTiles]);
  walkToTileRef.current = walkToTile;
  // local development only: lets test scripts walk the player to a tile (window.__walkToTile(x, y))
  useEffect(() => {
    if (window.location.hostname !== 'localhost') return;
    (window as unknown as { __walkToTile?: (x: number, y: number) => void }).__walkToTile = (x, y) => walkToTileRef.current(x, y);
    (window as unknown as { __others?: () => unknown }).__others = () => [...othersRef.current.values()].map((a) => [a.rx, a.ry]);
    (window as unknown as { __cam?: () => unknown }).__cam = () => worldRef.current?.cameraPosition ?? null;
    (window as unknown as { __self?: () => unknown }).__self = () => selfRef.current && ({ x: selfRef.current.x, y: selfRef.current.y, rx: selfRef.current.rx, ry: selfRef.current.ry, area: areaRef.current, yaw: worldRef.current?.heading ?? null });
  }, []);

  if (error) return (
    <div role="alert" className="flex h-dvh flex-col items-center justify-center gap-3 bg-[#0e1813] p-8 text-center text-plate">
      <p className="font-pixel text-4xl leading-none">Couldn&apos;t open this space</p>
      <p className="max-w-[44ch] text-plate/70">It may have been deleted, or the server is unreachable. Check your connection and try again.</p>
      <Link href="/dashboard" className="mt-2 rounded-lg bg-plate px-4 py-2 font-bold text-sign-deep hover:bg-white">Back to dashboard</Link>
    </div>
  );
  if (!space) return (
    <div role="status" className="flex h-dvh items-center justify-center bg-[#2f3b2a] font-pixel text-3xl text-plate">Loading space…</div>
  );

  return (
    <div className="relative h-dvh w-full overflow-hidden overscroll-none bg-[#2f3b2a]">
      <div className={cn('absolute z-20 flex max-w-[calc(100%-1.5rem)] flex-wrap items-start gap-2', touch ? 'left-3 top-3' : 'left-4 top-4')}>
        {/* the icon rail is hidden on small screens, so the way out lives here */}
        <Link href="/dashboard" aria-label="Leave space" title="Leave space"
          className="flex size-10 items-center justify-center rounded-lg hud text-white hover:bg-[#1d2e26]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70 md:hidden">
          <ArrowLeft className="size-5" />
        </Link>
        <div className={cn('max-w-full rounded-xl hud text-white', touch ? 'max-w-[11rem] px-3 py-1.5' : 'max-w-sm px-4 py-3')}>
          <h2 className={cn('flex items-center gap-1.5 truncate font-bold', touch ? 'text-sm' : 'text-base')}>
            {meta?.visibility === 'Private' && <Lock className="size-4 shrink-0 opacity-70" aria-label="Private space" />}
            {meta?.visibility === 'Public' && <Globe className="size-4 shrink-0 opacity-70" aria-label="Public space" />}
            <span className="truncate">{meta?.name ?? space.name}</span>
          </h2>
          <p className={cn('flex items-center gap-1.5 text-white/75', touch ? 'text-xs' : 'text-sm')}>
            <span aria-hidden className="size-1.5 rounded-full bg-emerald-400 shadow-[0_0_0_3px_rgb(52_211_153/0.2)]" />
            <span className="tabular-nums">{users.size + 1}</span> online
          </p>
          {!touch && (
            <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-white/60">
              {([['WASD', 'walk'], ['Shift', 'run'], ['Enter', 'chat'], ['1–6', 'emote'], ['E', 'use'], ['M', 'map'], ...(view3d ? [['L', 'mouse look'], ['Scroll', 'zoom']] : [])] as string[][]).map(([k, label]) => (
                <span key={k} className="flex items-center gap-1">
                  <kbd className="rounded bg-white/10 px-1 py-px font-sans text-[10px] font-bold text-white/85 shadow-[inset_0_-1px_0_rgb(255_255_255/0.12)]">{k}</kbd>{label}
                </span>
              ))}
            </p>
          )}
          {indoors && <p className="mt-2 text-xs text-emerald-200">{/-\d+f$/.test(area!.id)
            ? 'Take the stairs (orange arrows) down to the ground floor.'
            : touch ? 'Step on the green mat to go back outside. Green arrows lead upstairs.' : 'Walk onto the green mat at the bottom to go back outside. Green arrows lead upstairs.'}</p>}
        </div>
        <button
          type="button"
          onClick={copyInvite}
          disabled={!shareLink}
          title={shareLink ? 'Copy a link to this space' : 'Only the owner can invite people to a private space'}
          className="flex h-10 items-center gap-2 rounded-lg hud px-3 text-sm font-semibold text-white transition hover:bg-[#1d2e26]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {copied ? <Check className="size-4 text-emerald-300" /> : <Link2 className="size-4" />}
          <span className={cn(touch && !copied && 'sr-only')}>{copied ? 'Link copied' : 'Invite'}</span>
        </button>
        {meta?.role === 'Owner' && (
          <SpaceSettings
            spaceId={id}
            value={{ name: meta.name, visibility: meta.visibility, inviteCode: meta.inviteCode }}
            onChange={(v) => setMeta((prev) => prev && { ...prev, ...v })}
            trigger={
              <button type="button" aria-label="Space settings"
                className="flex h-10 items-center gap-2 rounded-lg hud px-3 text-sm font-semibold text-white transition hover:bg-[#1d2e26]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70">
                <Settings className="size-4" /> <span className={cn(touch && 'sr-only')}>Settings</span>
              </button>
            }
          />
        )}
        <AvatarPicker
          currentUrl={selfAvatarUrl}
          onSaved={() => announceAvatarChange()}
          trigger={
            <button
              type="button"
              className="flex h-10 items-center gap-1.5 overflow-hidden rounded-lg hud pl-1 pr-3 text-sm font-semibold text-white transition hover:bg-[#1d2e26]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70"
            >
              {/* head-and-shoulders crop of the current avatar */}
              <span className="relative size-8 overflow-hidden rounded-md bg-[#84c669]">
                <AvatarSprite url={selfAvatar} className="absolute -left-6 -top-3" />
              </span>
              <span className={cn(touch && 'sr-only')}>Avatar</span>
            </button>
          }
        />
      </div>
      {place && (
        <div aria-live="polite" className={cn('pointer-events-none absolute z-20 flex items-center gap-1.5 truncate rounded-full hud font-medium text-white',
          touch ? 'right-3 top-[4.25rem] max-w-[55%] px-3 py-1 text-xs' : 'right-4 top-4 max-w-[60%] px-4 py-1.5 text-sm')}>
          {indoors ? <DoorOpen className="size-4 text-emerald-300" /> : <MapPin className="size-4 text-emerald-300" />}
          {indoors ? place : `Near ${place}`}
        </div>
      )}
      {touch && (
        <>
          <div className="absolute bottom-4 left-3 z-30" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
            <Joystick onDirection={setTouchDir} />
          </div>
          <div className="absolute bottom-4 right-3 z-30 flex flex-col items-end gap-2" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
            {showEmotes && (
              <div role="toolbar" aria-label="Emotes" className="grid grid-cols-3 gap-1 rounded-xl hud p-1">
                {EMOTES.map((e) => (
                  <button key={e.id} type="button" onClick={() => { sendEmote(e.id); setShowEmotes(false); }} aria-label={e.label}
                    className="flex size-10 items-center justify-center rounded-lg text-xl active:bg-white/20">
                    {e.emoji}
                  </button>
                ))}
              </div>
            )}
            {(selfSeat || interaction) && (
              <button type="button" onClick={interact}
                className="flex h-14 items-center gap-2 rounded-full bg-emerald-500 px-5 text-sm font-bold text-white shadow-xl active:bg-emerald-600">
                {selfSeat ? 'Stand up' : interaction?.kind === 'board' ? 'Read' : 'Sit'}
              </button>
            )}
            <div role="toolbar" aria-label="Voice, video, chat and emotes" className="flex gap-1 rounded-xl hud p-1.5">
              <MediaControls micOn={media.micOn} camOn={media.camOn} onMic={media.toggleMic} onCam={media.toggleCam} sharing={media.sharing} onShare={media.toggleScreen} />
              <button type="button" onClick={() => { setChatOpen(true); setShowEmotes(false); }} aria-label={unread ? `Chat, ${unread} new` : 'Chat'}
                className="relative flex size-10 items-center justify-center rounded-lg text-white active:bg-white/15">
                <MessageCircle className="size-5" />
                {unread > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-emerald-400 px-1 text-center text-[10px] font-bold leading-4 tabular-nums text-[#06281c]">
                    {unread > 9 ? '9+' : unread}
                  </span>
                )}
              </button>
              <button type="button" onClick={() => setShowEmotes((v) => !v)} aria-expanded={showEmotes} aria-label="Emotes"
                className={cn('flex size-10 items-center justify-center rounded-lg text-xl', showEmotes ? 'bg-white/20' : 'active:bg-white/15')}>
                😊
              </button>
            </div>
          </div>
        </>
      )}
      <div role="toolbar" aria-label="Voice, video and emotes" className={cn('absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 gap-1 rounded-xl hud p-1.5', touch && 'hidden')}>
        <MediaControls micOn={media.micOn} camOn={media.camOn} onMic={media.toggleMic} onCam={media.toggleCam} sharing={media.sharing} onShare={media.toggleScreen} />
        {EMOTES.map((e, i) => (
          <button
            key={e.id}
            type="button"
            onClick={() => sendEmote(e.id)}
            title={`${e.label} (${i + 1})`}
            aria-label={`${e.label}, key ${i + 1}`}
            className="relative flex size-10 items-center justify-center rounded-lg text-xl transition hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70"
          >
            {e.emoji}
            <span className="absolute bottom-0.5 right-1 text-[9px] font-semibold text-white/50">{i + 1}</span>
          </button>
        ))}
      </div>
      <div className={cn('absolute z-30 flex flex-col items-end gap-2', touch ? 'right-3 top-[6.5rem]' : 'bottom-4 right-4')}>
        {showMinimap && (
          <canvas
            ref={minimapRef}
            aria-label="Minimap"
            // (while waiting it still holds the last place's map)
            className={cn('hud rounded-xl p-0 ring-2 ring-[#0e1813]/70', waiting && 'invisible')}
            style={{ width: touch ? 140 : MINIMAP_W, height: dims ? Math.round((touch ? 140 : MINIMAP_W) * dims.h / dims.w) : 0 }}
          />
        )}
        <button
          type="button"
          onClick={() => setShowMinimap((v) => !v)}
          aria-pressed={showMinimap}
          className="flex h-8 items-center gap-1.5 rounded-lg hud px-3 text-xs font-semibold text-white hover:bg-[#1d2e26]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70"
        >
          <MapIcon className="size-3.5" /> {showMinimap ? 'Hide map' : 'Show map'}{!touch && ' (M)'}
        </button>
        {scene3d && glOk && (
          <button
            type="button"
            onClick={toggleView}
            aria-pressed={prefer3d}
            title={prefer3d ? 'Switch to the flat map' : 'Switch to the 3D view'}
            className="flex h-8 items-center gap-1.5 rounded-lg hud px-3 text-xs font-semibold text-white hover:bg-[#1d2e26]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70"
          >
            <Box className="size-3.5" /> {prefer3d ? '2D map' : '3D view'}{!touch && ' (V)'}
          </button>
        )}
        {view3d && !touch && (
          <button
            type="button"
            onClick={toggleLook}
            aria-pressed={mouseLook}
            title="Capture the mouse and look around by moving it, as in a game. Esc lets go. Holding the right mouse button does the same while it is down."
            className="flex h-8 items-center gap-1.5 rounded-lg hud px-3 text-xs font-semibold text-white hover:bg-[#1d2e26]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70"
          >
            <MousePointer2 className="size-3.5" /> Mouse look (L)
          </button>
        )}
        {touch && canFullscreen && (
          <button type="button" onClick={toggleFullscreen} aria-pressed={fullscreen}
            className="flex h-8 items-center gap-1.5 rounded-lg hud px-3 text-xs font-semibold text-white active:bg-[#1d2e26]/90">
            {fullscreen ? <Minimize className="size-3.5" /> : <Expand className="size-3.5" />} {fullscreen ? 'Exit full screen' : 'Full screen'}
          </button>
        )}
      </div>
      {waiting && (
        <div role="status" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-[#0e1813]/85 text-plate backdrop-blur-sm">
          <AvatarSprite url={selfAvatar} walking />
          <p className="font-pixel text-3xl leading-none">{indoors ? `Entering ${area!.name}…` : 'Walking to campus…'}</p>
        </div>
      )}
      {(selfSeat || interaction) && !touch && (
        <button
          type="button"
          onClick={interact}
          className="absolute bottom-[7.5rem] left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full hud py-1.5 pl-1.5 pr-4 text-sm font-medium text-white hover:bg-[#1d2e26]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70"
        >
          <kbd className="flex size-6 items-center justify-center rounded-md bg-white font-mono text-xs font-bold text-gray-900">E</kbd>
          {selfSeat ? 'Stand up' : interaction?.kind === 'board' ? `Read the ${interaction.label}` : 'Sit down'}
        </button>
      )}
      <NoticeBoard spaceId={id} boardId={openBoard?.id ?? null} title={openBoard?.title ?? ''} onClose={() => setOpenBoard(null)} />
      <ChatPanel compact={touch} open={touch ? chatOpen : undefined} onOpenChange={touch ? setChatOpen : undefined}
        people={people} dmWith={dmWith} onDmWithChange={(p) => { setDmWith(p); if (p && touch) setChatOpen(true); }} />
      {(screen ?? liveScreen) && !theater && (() => {
        const target = screen ?? liveScreen!;
        const live = watching.get(target.screenId);
        return (
          <button
            type="button"
            onClick={() => setTheater(target)}
            className={cn('absolute left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full hud py-1.5 pl-1.5 pr-4 text-sm font-medium text-white transition hover:bg-[#1d2e26]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70 animate-in fade-in-0 slide-in-from-bottom-2 duration-300',
              touch ? 'top-[8.5rem]' : 'bottom-[10rem]')}
          >
            <span className={cn('flex size-6 items-center justify-center rounded-md', live ? 'bg-rose-500 text-white' : 'bg-white text-gray-900')}>
              {touch ? <Clapperboard className="size-3.5" /> : <kbd className="font-mono text-xs font-bold">T</kbd>}
            </span>
            {live ? `Watch the show on the ${target.label}` : `Watch together on the ${target.label}`}
          </button>
        );
      })()}
      {shownScreen && (
        <WatchParty
          key={shownScreen.screenId}
          screen={shownScreen}
          mode={theater ? 'theater' : 'world'}
          onModeChange={(m) => { if (m !== 'theater') setTheater(null); }}
          worldRect={worldRect}
          proximity={proximity}
        />
      )}
      <MediaDock
        remote={media.remote}
        names={names}
        localStream={media.localStream}
        camOn={media.camOn}
        micOn={media.micOn}
        nearbyCount={media.nearbyCount}
        error={media.mediaError}
        screenStream={media.screenStream}
        sharing={media.sharing}
        onStopSharing={media.toggleScreen}
        screenMount={screenMount}
      />
      {mouseLook && (
        <p role="status" className="pointer-events-none absolute left-1/2 top-[4.5rem] z-30 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full hud px-3 py-1 text-xs font-medium text-white/90">
          Mouse look on
          <kbd className="rounded bg-white/10 px-1 py-px font-sans text-[10px] font-bold text-white/85">Esc</kbd>
          to release
        </p>
      )}
      {view3d && <canvas ref={glRef} aria-hidden className="absolute inset-0 h-full w-full" />}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full"
        style={{ imageRendering: view3d ? "auto" : "pixelated", touchAction: "none" }}
        onWheel={(e) => worldRef.current?.zoomBy(e.deltaY > 0 ? 1.1 : 1 / 1.1)}
        // a tap (or click) that didn't drag walks there
        // a tap (or click) that didn't drag walks there; in 3D a drag looks around and a pinch zooms
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (e.button === 2 && e.pointerType === 'mouse') {
            // right button held: look around for as long as it is down
            rightHeldRef.current = true;
            if (worldRef.current && !document.pointerLockElement) { holdLookRef.current = true; lockPointer(); }
            return;
          }
          if (document.pointerLockElement) return; // the pointer is captured: clicks don't point at anything
          pressRef.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
          pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          draggedRef.current = pointersRef.current.size > 1;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const pts = pointersRef.current, prev = pts.get(e.pointerId), world = worldRef.current;
          if (!prev || !world) return;
          if (pts.size === 1) {
            const p = pressRef.current;
            if (draggedRef.current || (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) >= 10)) {
              draggedRef.current = true;
              world.orbit(e.clientX - prev.x, e.clientY - prev.y);
            }
          } else if (pts.size === 2) {
            const other = [...pts.entries()].find(([id]) => id !== e.pointerId)![1];
            const before = Math.hypot(prev.x - other.x, prev.y - other.y), after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
            if (before > 0 && after > 0) world.zoomBy(before / after);
          }
          pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }}
        onPointerCancel={(e) => { pointersRef.current.delete(e.pointerId); pressRef.current = null; }}
        onPointerUp={(e) => {
          if (e.button === 2) {
            rightHeldRef.current = false;
            // not captured yet: holdLookRef stays set, so the capture is let go the moment it's granted
            if (holdLookRef.current && document.pointerLockElement) { holdLookRef.current = false; document.exitPointerLock(); }
            return;
          }
          const p = pressRef.current;
          pressRef.current = null;
          pointersRef.current.delete(e.pointerId);
          if (!draggedRef.current && p && p.id === e.pointerId && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 10) walkTo(e.clientX, e.clientY);
        }}
      />
    </div>
  );
};

export default SpaceGrid;
