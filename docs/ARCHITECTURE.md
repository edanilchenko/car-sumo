# Technical Architecture

## Repository

npm workspaces monorepo:

/client   - Three.js, Vite, TypeScript
/server   - Node.js, Socket.IO, Rapier
/shared   - Types, events, game configuration

## Client Responsibilities

- Render the 3D world.
- Capture keyboard input.
- Send input to the server.
- Receive authoritative world snapshots.
- Interpolate vehicle transforms.
- Manage camera, UI, audio and visual effects.

## Server Responsibilities

- Manage rooms and players.
- Validate incoming messages.
- Manage match lifecycle.
- Simulate authoritative physics.
- Apply vehicle controls.
- Detect eliminations.
- Determine the winner.
- Broadcast world snapshots.
- Clean up disconnected players and empty rooms.

## Networking

Transport: Socket.IO.

Physics simulation: fixed 60 Hz timestep.
Snapshot broadcasting: 20 Hz.
Client rendering: requestAnimationFrame.

Each room has an independent physics world.

Clients send inputs, never vehicle transforms.

## Client-to-Server Events

- room:create
- room:join
- room:leave
- player:selectCar
- room:setSurface
- player:ready
- match:start
- player:input
- player:boost

## Server-to-Client Events

- room:state
- room:error
- match:countdown
- match:started
- world:snapshot
- player:eliminated
- match:ended

## Input State

- sequence
- throttle
- steering
- brake
- handbrake

Validate and clamp all input values.

## World Snapshot

- serverTick
- timestamp
- matchState
- players:
  - id
  - position
  - rotation
  - velocity
  - alive
  - boostTicks

## Match State Machine

LOBBY -> COUNTDOWN -> PLAYING -> FINISHED -> LOBBY

## Physics Implementation

Use Rapier 3D on the server.

Each vehicle consists of:

- Dynamic rigid body.
- Simplified box collider.
- Configurable mass.
- Linear and angular damping.
- Forward acceleration force.
- Steering torque.
- Lateral grip force.
- Ground contact detection.

Keep the center of mass and stability appropriate
for arcade gameplay.

Eliminate vehicles when they fall below a
configurable vertical threshold.

## Configuration

Store tunable values centrally:

- Arena radius.
- Car dimensions.
- Vehicle mass.
- Engine force.
- Steering strength.
- Grip.
- Maximum speed.
- Physics tick rate.
- Snapshot rate.

## Deployment

Development:
- Vite development server.
- Node.js game server.

Production:
- Build static client assets.
- Serve client and Socket.IO from the same origin.
- Docker container.
- Reverse proxy with WebSocket support.

## Testing

Prioritize tests for:

- Room lifecycle.
- Match state transitions.
- Input validation.
- Spawn positions.
- Player elimination.
- Winner detection.
- Disconnect handling.

No database, Redis or microservices for MVP.

## M0 — Development Bootstrap

- Use npm workspaces with strict TypeScript in all three packages.
- Use Node.js 22.18 or newer. Vite loads the shared TypeScript configuration, and the server uses tsx for development.
- The client connects to its own origin. Vite forwards `/socket.io` to the local game server, including WebSocket upgrades. Development requires no CORS configuration and uses the same Socket.IO URL strategy as production.
- The shared package contains the server port and typed Socket.IO ping/pong events. Both packages consume the same types. The development tools consume the shared TypeScript source directly. Resolve production server packaging as part of M6.
- Add Three.js and Rapier when the scene and physics are implemented in M1.

### Local development

From the repository root:

```sh
npm install
npm run dev
```

Open http://127.0.0.1:5173. The page opens a private practice arena
with two targets. For multiplayer, enter a nickname and select Create room.
Open the same URL in another browser tab or window, enter a nickname and
the six-character room code, then select Join. Each player selects a car
and presses Ready. The host starts the match after everyone is ready.
After a three-second countdown, use W / S or up / down to accelerate,
brake and reverse, A / D or left / right to steer, and Space for the
handbrake. Click Enable sound to hear the engine and collisions. Push other
cars off the arena. If eliminated, use Q / E to switch spectator targets. The winner is displayed for
five seconds and the next lobby opens automatically. Players can ready
up and start another round without creating a new room.

Use Reset practice or Practice for a new solo session. Leave room
disconnects your car from the current arena. The Node server listens on
127.0.0.1:3001. Press Ctrl+C to stop both processes.

Checks:

```sh
npm run typecheck
npm test
npm run build --workspace @car-sumo/client
```

### Milestone integration decisions

- M1 needs the authoritative input/snapshot path before full room support in M3. Start with a single development session. Validate client input before applying it to physics, beginning in M1. A TypeScript payload type alone provides no runtime validation.
- M2 needs multiple physics bodies before M3 supports joining rooms. Use simple server-controlled test vehicles for collisions and elimination. M3 adds remote players and room management; M4 uses the elimination result to determine the winner and manage rounds.
- Keep physics on a fixed 60 Hz server timestep and publish snapshots every third simulation tick (20 Hz). Incoming input updates the player's control state, and the next simulation tick applies it. These decisions keep simulation timing independent of the client frame rate and network arrival times.

## M1 — Single Vehicle

- One Rapier world contains a fixed circular platform and a dynamic box chassis. The first connected socket controls the car; subsequent sockets can see the same practice session. When the driver disconnects, the car resets and an available socket can take control.
- The chassis is stabilized by limiting rotation to the vertical axis. A ground raycast enables engine force, steering torque and lateral grip when the car is supported. Gravity remains active when it leaves the platform.
- Arena and vehicle dimensions, forces, mass, damping and simulation rates are shared configuration. The car's forward direction is negative Z at spawn. The server uses a single compact-car configuration until M2 introduces vehicle choice.
- The client sends signed throttle and steering, brake and handbrake at 20 Hz. S / Down requests braking while moving forward, followed by reverse. The server clamps finite inputs, rejects malformed and stale sequences, accepts commands only from the current driver, and returns to neutral control after 500 ms without valid input.
- Rapier steps forward by a fixed 1/60 second. A monotonic-clock accumulator determines how many steps to run, with a limited catch-up window. Every third tick sends the authoritative position, rotation and velocity.
- The browser applies received transforms directly and smooths the following camera. World snapshot interpolation belongs to M3.
- Reloading resets the single-player practice car. Falling follows gravity, and elimination and round flow belong to M2 and M4.

## M2 — Core Gameplay

- The arena manages a separate dynamic Rapier body per vehicle in the same physics world. Rapier resolves contact forces and momentum exchange between box colliders. The chassis remain upright and are free to rotate around Y. Ground checks target the arena collider so vehicle contact never supplies ground traction.
- Shared configurations define Compact (900 kg, 22 m/s, 6500 N), Niva (1300 kg, 18 m/s, 8500 N) and Heavy SUV (2200 kg, 15 m/s, 11000 N). Each also has its own dimensions, braking, reverse speed, grip and steering parameters. Lateral grip and damping keep handling controllable while still allowing collision momentum. The speed limit constrains engine drive force so impacts retain their physical momentum.
- Spawn positions are equally spaced along a 10 m radius, with every car facing the arena center. Spawns are computed for the number of vehicles in the session.
- When a vehicle falls below Y = -6 m, the server removes its body, retains an `alive: false` snapshot and emits one reliable `player:eliminated` event. An eliminated driver can no longer control a car. The client removes eliminated meshes and displays the elimination state. The match lifecycle consumes this result in M4.
- The practice session spawns a local Compact, a green Niva and a blue Heavy SUV. The two targets have neutral controls and respond to physical impacts. Reloading restarts practice. Multiple human drivers and room ownership belong to M3.

## M3 — Multiplayer

- The room manager maintains a socket-to-room index and one ArenaWorld per room. Codes are server-generated six-character hexadecimal strings, case-insensitive when joining. Practice rooms are private, multiplayer rooms accept up to eight sockets, and invalid joins preserve the player's current room.
- M3 uses immediate free-play. Players receive an automatic name, vehicle class and unique color. New arrivals receive a safe free spawn on the ring without resetting existing vehicles. Host identity is the first remaining member. The nickname, selection, readiness and match lifecycle belong to M4.
- Each socket is authorized only for its current room and its own living vehicle. The server validates inputs at runtime, clamps finite controls, rejects stale sequences and uses neutral input after 500 ms without valid updates. Socket.IO rooms scope all state, elimination events and 20 Hz snapshots.
- Clients buffer snapshots for 100 ms using local receive time, interpolate position and quaternion rotation, and hold the latest state if new snapshots are late. Room codes and monotonic tick checks discard stale data. The latest snapshot determines membership and elimination immediately.
- Leaving or disconnecting removes the member's physics body and input. Host ownership transfers to the next member and an empty room releases its Rapier world. Reconnecting clients attempt to rejoin their previous multiplayer room if it still exists.
- The single-player practice arena remains available and resets with its own private room. Multiplayer rooms contain human players only.

## M4 — Match Lifecycle

- Multiplayer rooms start in LOBBY, without active physics bodies. Nicknames are trimmed and validated on the server (up to 20 characters, with a generated player name if blank). Members choose their vehicle class and readiness in the lobby. Changing a class clears that player's ready state. The first connected member is host, and only the host can start a round when there are at least two players and everyone is ready.
- At match start, the server spawns all participants at equally spaced positions, resets controls and enters COUNTDOWN for three seconds. Physics and input are disabled during COUNTDOWN. Reliable match events report the countdown, PLAYING transition and result.
- The server accepts inputs only in PLAYING from living members. After each simulation step, it processes all eliminations together. One surviving player wins; simultaneous elimination of all remaining players results in a draw.
- FINISHED freezes the physics for five seconds and preserves the winner's identity and name. The server then clears physics bodies and returns to LOBBY, resets readiness and preserves nicknames and vehicle selections. The host can start subsequent rounds in the same room.
- New players can join only during LOBBY. A departure during COUNTDOWN cancels the countdown and clears readiness. A departure during PLAYING is handled by removing the vehicle and checking the surviving players. Host transfer and empty-room cleanup continue to work.
- Room state includes the current phase, round number, countdown and result. Snapshots carry the round number so the client clears interpolation at a new round and ignores stale room or round snapshots. The practice room retains its immediate single-player behavior.

## M5 — Visual Polish

- Original low-poly GLB files live in `assets/cars`. The Blender generation script is included alongside them. Vite imports the assets into the client build. The renderer loads each class once, reuses its geometry, clones the paint material for player colors and animates the four decorative wheel pivots from authoritative vehicle speed. A primitive fallback is available if a model fails to load.
- Arena rendering uses a deterministic procedural surface texture, a flush high-contrast edge, dynamic directional shadows, a hemisphere fill and distant scenery. Visual geometry leaves authoritative collider sizes and gameplay handling unchanged.
- The server includes elapsed playing time in snapshots. It remains zero during the countdown, advances with the fixed physics timestep, freezes at the result and resets in the next lobby. The HUD derives speed and remaining vehicle count from snapshots.
- Rapier collision-start events between vehicle colliders generate impact cues using their pre-step relative speed and contact location. Ground contact is ignored. Room-scoped events deliver the cues to clients. The browser synthesizes engine and impact sounds with the Web Audio API; the engine pitch follows vehicle speed and class. Audio unlocks on user interaction and can be muted, with background-tab output disabled.
- Eliminated players automatically follow a surviving vehicle. Q / E switches targets, and the camera chooses another survivor when the current target disappears. The local player's camera takes priority at the start of a new round. The HUD labels the watched player and shows the watched vehicle's speed.

## M6 — Deployment

- One non-root Node process serves Socket.IO and the Vite build on the same origin. The server bundles shared TypeScript with esbuild. Rapier and Socket.IO remain external production dependencies. The HTTP handler loads only the entry HTML and allowed hashed JS, CSS and GLB assets, with a separate /healthz route.
- Compose binds host loopback port 3001. Nginx terminates TLS for carsumo.de and www.carsumo.de and forwards the original request path, including polling and WebSocket upgrades. Certbot manages the installed TLS configuration.
- The runtime filesystem is read-only, with bounded logs, a memory limit, health checks and a restart policy. Rooms reside in a single process and expire on restart. See [Deployment](DEPLOYMENT.md) for operations and the public two-player smoke test.

## Arena edge contact fix

- The large Rapier cylinder could lose contact during sustained turns on the flat deck. The server now uses a single flat box for stable vertical contacts. The playable surface remains a 25 m radius disk, with no seams or walls.
- While the body's center is inside the disk and close to the deck, the car retains traction. At the edge Rapier projects the arena axis onto the rotated box chassis. The car stays supported while its footprint overlaps the disk. Once the entire chassis clears the rim, its collision mask drops only the deck, so gravity and car-to-car contacts continue until elimination at Y < -6 m.

## Shift boost

A single Shift press sends a reliable player:boost event for the current driver.
The server consumes the request on the next physics step and applies extra
forward force only while grounded. Each vehicle reports the ticks remaining
until ready. Values above the cooldown indicate an active burst. Braking or
reversing stops the burst. Respawning resets the timer.

## Arena surfaces

The arena keeps the same shape. Its surface changes how slippery it is.
Shared `ARENA_SURFACES` defines Rubber, Concrete (the default), Wet and Ice.
Each surface sets multipliers for lateral grip, traction (engine, brake,
handbrake drag and boost), steering rate, deck contact friction and linear
damping. Concrete uses 1 for every multiplier, so it handles exactly as
before. Vehicle tuning stays per class. The surface scales it.

- The room owns the surface and publishes it in `RoomState`. `room:create`
  accepts an optional initial surface. The client sends the player's last
  choice, so a reset practice stays on the same deck.
- In multiplayer only the host can send `room:setSurface`, and only in
  LOBBY. A change clears everyone's readiness. The surface carries over
  into later rounds.
- In practice any choice immediately respawns the driver and both targets
  on the new deck.
- The deck collider combines friction with Multiply. Its own coefficient
  is the surface's friction factor, so cars keep their configured friction
  between each other. Linear damping is set when a car spawns. Every round
  and practice reset spawns cars again.
- The client changes only the deck's procedural texture, roughness and
  metalness. Collider sizes stay the same.

## Recognizable car models

- `assets/cars/generate_models.py` builds all three GLB files in Blender.
  Compact is a hatchback, Niva is the compact Soviet 4x4 and Heavy SUV is a
  boxy German off-roader. The shapes copy recognizable proportions and
  features but have no manufacturer badges or logos.
- Each body is a side outline extruded across the car. It has cut-out wheel
  arches, a tapered glasshouse, flat window panes and bevelled detail boxes.
  Area-weighted custom normals keep large panels flat while bevelled edges
  shade round. Including wheels, the models have about 3,900 (Compact),
  4,700 (Niva) and 6,600 (Heavy SUV) triangles. Each file is under 250 KB.
- Collider heights match the models: Compact 1.35 m, Niva 1.7 m and
  Heavy SUV 1.95 m. Width, length, mass and handling are unchanged. Car
  rotation stays locked to yaw, so the taller boxes do not change
  collisions or tipping.
- The client measures each wheel's radius from its pivot when the model
  loads. Wheel spin always matches the model's tyre size.
- Regenerate with
  `blender --background --factory-startup --python assets/cars/generate_models.py -- assets/cars`
  (Blender 4.1 or newer). The client model test checks the result against
  the collider sizes.

## Practice car choice

- In practice, `player:selectCar` works at any time. It respawns the
  driver in the chosen class and replaces the targets with the other two
  classes (`practice-<class>`). The surface stays the same. In multiplayer
  rooms the event is still lobby-only.
- In practice every car uses its class color, so the driver never shares a
  color with a target. Multiplayer keeps the per-slot player colors.
- `room:create` accepts an optional initial car for the creator. The client
  sends the last car the player picked, whether in practice or a lobby, so
  Reset practice and new rooms keep that choice.

## Solo vs bots

- A private `solo` room belongs to one socket. Its three server drivers are
  part of the roster, snapshots and results. Only the human owns a socket,
  so leaving releases the entire world. Joining by code is disabled.
- Solo reuses the multiplayer lobby, countdown and result timer. Only the
  host can start. There is no readiness step. The last driver wins, and
  the round also ends if the human falls while multiple bots survive.
  In that case the result has no single winner and the HUD shows the number
  of surviving bots. Practice retains its two stationary targets.
- At the input rate, bots aim ahead of the closest opponent, check the edge
  and reverse out of jams. They send ordinary controls and boost requests
  through the same Rapier simulation as the player. No client runs bot AI.
