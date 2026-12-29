# 🌐 VirtuSpace — A 2D and 3D Metaverse Platform

Welcome to **VirtuSpace**, a real-time metaverse where users can explore, interact, and collaborate in custom-built virtual spaces. Whether it's virtual classrooms, office rooms, lounges, or event halls, VirtuSpace enables meaningful digital presence through pixel-art and 3D environments and seamless multiplayer interactions.

**Live:** [metaverse-web-orpin.vercel.app](https://metaverse-web-orpin.vercel.app) (3D, with **V** for the 2D map) ·
also at [metaverse-web-v2.vercel.app](https://metaverse-web-v2.vercel.app)

---

## 🚀 Features

- 🗺️ **Interactive 2D Worlds**  
  Walk, sit, and chat in tile-based spaces designed for social and professional engagement.

- 🏛️ **3D Campus View**  
  The generated campus maps can also be explored in 3D (three.js): real building outlines from
  OpenStreetMap, roads, trees that sway in the wind, parked cars and bikes, lighting that follows the time
  of day in India, and rooms with ceilings, furniture and staircases. Characters walk, run, sit and act
  out emotes. A third-person camera follows you; hold the right mouse button (or press **L**) to look
  around like in a game. Shared screens play on the room's TV, projector or computer monitors. Press
  **V** to switch to the flat 2D map at any time.

- 🎨 **Map Editor (ZEP-style)**  
  Build and customize rooms like offices, cafés, or campuses with a drag-and-drop canvas editor.

- 🧍‍♂️ **Multiplayer Avatars**  
  See others in real time. Each user has a pixel avatar with emotes and presence indicators.

- 🧠 **AI-Powered Assistance** *(Coming Soon)*  
  Virtual assistant NPCs and productivity bots using LLMs.

- 💬 **Real-Time Chat**  
  Space-wide chat with history, speech bubbles above avatars, and emotes (keys 1–6).

- 🎙️ **Proximity Voice & Video**  
  Turn on your mic or camera and talk to anyone within 4 tiles; audio fades with distance and the call
  ends when you walk away. Media is peer-to-peer (WebRTC); the WebSocket server only relays the handshake.

- 📌 **Interactive Spots**  
  Walk up to a notice board and press **E** to read and pin notes (they update live for everyone), or
  sit on a bench, chair or sofa. Corkboards hang around the campus and inside every building.

- 🏫 **Walk into buildings**  
  Step on the mat in front of any building to go inside: departments with a classroom and computer
  lab, the library, hostels with a common room, the canteen, auditorium, workshop, admin block and
  dispensary. People outside can't see or hear you until you step back out on the green exit mat.

- 📱 **Works on phones**  
  Walk with the on-screen joystick or just tap where you want to go (tap a bench or a notice board to
  walk up and use it). Chat, emotes, mic and camera sit in one toolbar, there's a full-screen button, and
  every page has a phone layout with a menu. Clicking to walk works with a mouse too.

- 🔐 **Authentication & Space Permissions**  
  Each space is Private (members only, joined with the owner's invite link), Unlisted (anyone with the
  link) or Public (listed on the Explore page). Owners manage visibility, invite links and members.

- 📦 **Plugin Architecture**  
  Extend the platform with custom widgets, games, or tools inside rooms.

---

## 🛠️ Built With

- **Frontend**: Next.js, TailwindCSS, Canvas API (2D), three.js (3D)
- **Backend**: Node.js, WebSocket
- **Database**: PostgreSQL with Prisma ORM  
- **Realtime**: WebSocket server (presence, movement, chat) + peer-to-peer WebRTC (voice/video)  
- **Assets**: Custom 32×32 pixel sprites (top-down RPG style); CC0 3D characters, props and textures
  (Quaternius, ambientCG, Poly Haven — see `apps/web/public/world3d/CREDITS.md`)

---

## 📸 Preview

### Live demo: the 3D campus

[![Manik, Harsh, Prasoon and Piyushmani on the live 3D campus](./docs/media/campus-cinematic.jpg)](./docs/media/campus-cinematic.mp4)

A single-camera, cinematic recording from the live site ([metaverse-web-v2.vercel.app](https://metaverse-web-v2.vercel.app))
with four players in one space: **Manik**, **Harsh**, **Prasoon** and **Piyushmani**. Late-afternoon light
over the main gate: they greet each other, chat, walk up to the Main Building and celebrate while the
camera circles them. [Watch the video](./docs/media/campus-cinematic.mp4) (37 s).

The full documentation is also available as a Word document: [docs/VirtuSpace-Documentation.docx](./docs/VirtuSpace-Documentation.docx).

### Controls

| Key / input | Action |
|---|---|
| **W A S D** / arrows | walk (in 3D, relative to the camera) |
| **Shift** | run |
| **Right mouse button** (hold) or **L** | mouse look in 3D (**Esc** releases) |
| Drag / **Q** / **R** / scroll / pinch | orbit, turn and zoom the 3D camera |
| Click or tap | walk there (click a player to message them) |
| **Enter** | chat · **1–6** emotes · **E** use a bench or notice board |
| **V** | switch between 3D and 2D · **M** minimap |

### The 2D campus map

![GEC Bilaspur campus map](./tools/campus-map/preview.jpg)

The default map is a stylized **GEC Bilaspur (Koni) campus**: main gate on Korba Road, admin block with the flag and fountain plaza, the seven department blocks, central library, workshop, auditorium, canteen, dispensary, sports ground, and the boys', girls' and first-year hostels. Every building can be entered:

![Building interiors](./tools/campus-map/preview-interiors.png)

---

## 🧪 How to Run Locally

```bash
# 1. Clone the repo
git clone https://github.com/Mnkubusb/metaverse.git
cd metaverse

# 2. Install dependencies
pnpm install

# 3. Setup environment variables
cp .env.example .env
# The default DATABASE_URL points to the local Docker Postgres instance

# 4. Start Postgres
pnpm db:up

# 5. Apply the existing Prisma migrations
pnpm db:migrate

# 6. Generate Prisma client
pnpm db:generate

# 7. Seed the element catalogue, avatars and the default GEC Bilaspur campus map (safe to re-run)
pnpm db:seed

# 8. Run the apps
pnpm start:http
pnpm start:ws
pnpm --dir apps/web run dev
```

The local services will be available at:

- Web app: `http://localhost:3002`
- HTTP API: `http://localhost:3000/api/v1`
- WebSocket server: `ws://localhost:3001`
- Postgres: `postgresql://postgres:postgres@localhost:5433/metaverse`

If you were previously using a Neon connection string, replace it in your local `.env` with the Docker URL from `.env.example`.

### Checks

Every pull request and push to `main` runs `.github/workflows/ci.yml`: typecheck, unit tests, map
generator tests, lint and build all three apps, migrate and seed a fresh Postgres, start the API and
WebSocket servers, and run `scripts/smoke-test.mjs` (sign-up, permissions, space creation, movement,
presence, chat, emotes). Run them locally with:

```bash
node scripts/smoke-test.mjs                                     # against your own servers
node --experimental-strip-types apps/web/test/follow.test.mjs   # 3D movement: how the tile follows the player
node apps/ws/test/move-limit.test.mjs                           # server move rate limit
node apps/ws/test/blocked-tiles.test.mjs                        # collision rules
uv run --with pillow --with pytest pytest tools/campus-map/tests -q
```

### Admin accounts

Sign-up always creates a regular user. To give an account admin access (map editor, elements, avatars):

```bash
pnpm db:make-admin <username>   # then sign in again to get an admin token
```

### Deploying

The whole project can run on Vercel + Neon + a Redis (Upstash); the realtime server can alternatively run
on Render as one long-lived process.

| Part | Host | Notes |
|---|---|---|
| Web app (`apps/web`) | Vercel | Next.js; two projects with the same app: `metaverse-web` (deploys from `main`) and `metaverse-web-v2` (deployed by hand) |
| HTTP API (`apps/http`) | Vercel (serverless function) | Express runs as one function via `apps/http/api/index.ts` |
| WebSocket server (`apps/ws`) | Vercel (WebSocket function) **or** Render | on Vercel it needs `REDIS_URL`, see below |
| Database | Neon Postgres | reachable from all of them |
| Redis | Upstash (Vercel Marketplace) or any Redis | only for the WebSocket server on Vercel / several instances |

**How the WebSocket server runs on Vercel.** Vercel Functions can hold WebSocket connections (public beta
since mid-2026), but each connection is pinned to whichever function instance accepted it, and a connection
is closed when the function reaches its maximum duration (5 minutes on Hobby, up to 800 s on Pro via
`maxDuration` in `apps/ws/vercel.json`). So the server keeps its rooms in memory *per instance* and, when
`REDIS_URL` is set, mirrors them through Redis (`apps/ws/src/bus.ts`): who is in each space is stored in a
hash, every broadcast is published on a per-space channel, and each instance heartbeats a key so players on
an instance that died are dropped within about a minute. The client reconnects with backoff and rejoins
when a connection is cut, so the 5-minute limit shows as a one-second blip. CI runs the smoke test against
two instances sharing Redis to keep this working.

Redis usage is roughly one command per player movement step (a publish) plus a presence write every two
seconds while moving; a free Upstash database (500k commands/month) covers light use, and a paid one costs
about $0.20 per 100k commands beyond that. Without `REDIS_URL` the Vercel function refuses connections
with a clear message rather than silently splitting players across instances.

Secrets live only in each host's environment settings, never in git or Docker images.
Generate the JWT secret once with `openssl rand -base64 48` and use the **same** value everywhere.

**1. Database (Neon).** Run the migrations and seed from your machine with the Neon URL in `.env`:

```bash
pnpm db:migrate && pnpm db:seed
pnpm db:make-admin <your-username>   # after signing up on the live site
```

**2. API on Vercel.** New Project → import this repo → Root Directory `apps/http` (framework: Other;
`apps/http/vercel.json` sets the rest). Environment variables:

```bash
DATABASE_URL=<Neon connection string>
JWT_SECRET=<the shared secret>
ALLOWED_ORIGIN=https://<your-web-app>.vercel.app   # comma-separate extra origins, e.g. a preview URL
```

The API is then served at `https://<api-project>.vercel.app/api/v1`.
Each API deploy runs `prisma migrate deploy` first (see `apps/http/vercel.json`), so schema changes reach
the database with the code that needs them. Seeding stays manual: `pnpm db:seed` rebuilds spaces from the maps.
When a map changed, seed right after the deploy (its old pictures are gone) and then redeploy the WebSocket
server, which keeps the old layout of any space that was open.

**3a. WebSocket server on Vercel.** Create a Redis database first (Vercel dashboard → Storage → Upstash
Redis, or any Redis with a `rediss://` URL). Then New Project → import this repo → Root Directory `apps/ws`
(framework: Other; `apps/ws/vercel.json` sets the rest and the function's `maxDuration`). Fluid Compute
must be on (it is the default for new projects). Environment variables:

```bash
DATABASE_URL=<Neon connection string>
JWT_SECRET=<the shared secret>
REDIS_URL=<rediss://... from Upstash>
```

It's served at `wss://<ws-project>.vercel.app`. Opening that URL in a browser answers `ok` when Redis is
configured (the function is also reachable directly at `/api`; use `wss://<ws-project>.vercel.app/api` as the
WebSocket URL if the root path ever fails to upgrade).

**3b. WebSocket server on Render (alternative).** Dashboard → New → Blueprint → this repo. `render.yaml`
creates `metaverse-ws`; fill in `DATABASE_URL` and `JWT_SECRET` (`REDIS_URL` only if you run more than one
instance). It's served at `wss://metaverse-ws-xxxx.onrender.com`. Free Render services sleep after 15 minutes
without traffic and take about a minute to wake up.

**4. Web app on Vercel.** In the existing web project, set:

```bash
NEXT_PUBLIC_API_URL=https://<api-project>.vercel.app/api/v1
NEXT_PUBLIC_WS_URL=wss://<ws-project>.vercel.app      # or the Render URL
```

and redeploy. With `NODE_ENV=production`, the API and WebSocket server refuse to start with a
`JWT_SECRET` shorter than 32 characters.

**5. The second web project (v2).** `metaverse-web-v2` was the 3D version before it reached `main`. It has the same
root directory (`apps/web`) and the same `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_WS_URL`, so both sites
share one API, WebSocket server and database. Set its Node.js version to **22.x** (the newer default fails
the build). It isn't connected to Git; deploy it from the repo root of the branch you want live:

```bash
VERCEL_ORG_ID=<team id> VERCEL_PROJECT_ID=<metaverse-web-v2 project id> npx vercel deploy --prod --yes
```

Add its URL to the API's `ALLOWED_ORIGIN` (comma-separated) or sign-in is blocked by CORS.

The Docker images in `docker/` still work on any container host (pass the same variables with
`--env-file`). The old EC2 workflows in `.github/workflows` now only run when started by hand.

### Avatars

The eight avatars (Classic, CSE Blue, Crimson, Forest, Violet, Rose, Charcoal, Teal) are recoloured
versions of `apps/web/public/Characters/WalkAnimations.png`, generated by `tools/avatars/generate.py`
into `apps/web/public/avatars/`. Edit `VARIANTS` there, re-run it, then `pnpm db:seed`.
Players pick one from the **Avatar** button in a space or **My avatar** on the dashboard; the change
shows up live for everyone in the space.

### Editing the campus map

The campus art and layout are generated by `tools/campus-map/generate.py` (needs Python 3 + Pillow) and
cover the whole GEC Bilaspur campus, about 1 km × 1 km, as OpenStreetMap outlines it. Two cached inputs:

- `osm/gec-bilaspur.osm.json`: roads, named buildings, lawns and the campus boundary from OpenStreetMap
  (`fetch_osm.py`). Buildings and campus roads outside the boundary are left out.
- `osm/extra-buildings.json`: buildings OpenStreetMap doesn't have yet (the Girls Hostel, staff quarters),
  traced from satellite imagery by Google Open Buildings and Microsoft, via Overture Maps
  (`fetch_buildings.py`).

Hand fixes live in `campusmap/corrections.py`: roof colours, courtyards, storeys per building, and names for
the satellite-traced buildings (`EXTRA`, by Overture id; outlines sharing a name become one building).

```bash
uv run --with pillow python tools/campus-map/generate.py   # writes apps/web/public/campus/*.png and packages/db/prisma/maps/*.json
pnpm db:seed                                              # updates the map templates in the database
```

The full campus is about 360 × 380 tiles. To keep spaces light, roads are placed as 4 × 4-tile pictures and
deep forest as 6 × 6-tile canopy blocks (a test keeps the map under 15,000 placements), and the 2D view draws
the ground in 32 × 32-tile chunks as they come into view instead of one huge picture.

The generator checks that nothing overlaps, that every door can be reached and leads somewhere walkable,
that every seat has a free tile next to it, and that no part of a room is boxed off by furniture.
New spaces created from the template pick up the changes; existing spaces keep their own copy.

**3D scenes.** The generator also writes `apps/web/public/campus/scenes/<map id>.json`: building outlines
(with courtyards and storeys), roads, ground areas, props and doors, which `apps/web/lib/world3d` turns
into the 3D world. Collision still comes from the tile map, so the two always agree. Each scene records how
many outdoor placements its map has; a space whose own elements differ (edited, or made from an older
version of the map) opens in 2D instead of showing a 3D world that doesn't match where players can walk.
Rooms are built in 3D straight from the space's placements, so they need no scene file.

**Interiors** live in `tools/campus-map/interiors.py`: the furniture sprites and one template per kind of
building (`classroom`, `lab`, `dept`, `library`, `hostel`, `canteen`, `admin`, `auditorium`, `workshop`,
`dispensary`). `build_interiors()` in `generate.py` gives each building placed with `put_building()` a room
of its own and two door placements: the mat outside leads to the room's spawn, the green mat inside leads
back to the tile in front of the building.

Each room is an **area** of the map (`areas` column, `area` on every placement); doors are placements with a
target (`toArea`, `toX`, `toY`). The WebSocket server keeps one walkable grid per area and moves a player
who steps on a door to its target (a `teleported` message), so the client never decides where doors lead.

Element layers control drawing order and collision:

| Layer        | Drawn                              | Blocks movement (when `static`) |
|--------------|------------------------------------|---------------------------------|
| `floor`      | first                              | never                           |
| `wall`       | after floor                        | whole footprint                 |
| `objects`    | depth-sorted with players          | bottom row only                 |
| `topObjects` | above players                      | never                           |

---

## 📁 Project Structure

```
apps/web              # Next.js frontend
  components/space    #   the game screen (2D canvas, HUD, media, watch party)
  lib/world3d         #   the 3D renderer (scene, buildings, rooms, characters, models)
  lib/follow.ts       #   3D movement rules (tested in apps/web/test)
  public/campus       #   2D sprites, maps' 3D scenes
  public/world3d      #   3D textures, characters and models (CC0)
apps/http             # REST API (Express)
apps/ws               # WebSocket server: presence, movement, chat, media signalling
packages/db           # Prisma schema, migrations, seed, generated maps
tools/campus-map      # map generator (OpenStreetMap → tiles, interiors, 3D scenes)
docs                  # ER diagram, demo media
```

---

## 🧠 Future Roadmap

- 🌍 User-generated worlds with teleportation
- 🎒 Private study rooms and timetables inside departments
- 🕹️ Mini-games inside rooms
- 🌐 Public and private metaverse hubs
- 🤖 AI-generated room layout suggestions

---

## 🤝 Contributing

Contributions, ideas, and feedback are welcome!  
1. Fork the project  
2. Create a feature branch  
3. Submit a pull request  
4. Join the Discord (coming soon) to collaborate live!

---

## 📄 License

This project is licensed under the MIT License.

---

## 👨‍💻 Built by Manik Chand Sahu

> Full-stack Web Developer | Next.js Expert | Building immersive digital experiences

[🔗 Portfolio](https://manik-chand-sahu.vercel.app) • [🐦 Twitter](https://twitter.com/ManikChandSahu6) • [💼 LinkedIn](https://linkedin.com/in/manik-chand-sahu)
