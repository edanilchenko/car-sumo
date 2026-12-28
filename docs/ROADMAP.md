# Development Roadmap

## M0 — Project Bootstrap (20 min)

- [x] Initialize npm workspaces.
- [x] Configure TypeScript.
- [x] Initialize Vite client.
- [x] Initialize Socket.IO server.
- [x] Create shared package.
- [x] Configure development scripts.

Acceptance:
Client and server start with `npm run dev`.

**Status: Completed. Acceptance criteria verified.**

- Vite client starts on http://127.0.0.1:5173 and the Socket.IO server on port 3001.
- Browser displays `Connected to game server. Ping/pong verified.`
- A Socket.IO round trip through the Vite proxy passes with both HTTP polling and WebSocket.
- `npm run typecheck` passes for all three workspaces.
- `npm run build --workspace @car-sumo/client` succeeds.
- Verified locally with Node.js 25.7.0 and npm 11.10.1.

## M1 — Single Vehicle (45 min)

- [x] Create Three.js scene.
- [x] Create circular arena.
- [x] Add lighting and camera.
- [x] Initialize server-side Rapier.
- [x] Create primitive vehicle.
- [x] Implement keyboard controls.
- [x] Synchronize vehicle state.

Acceptance:
One player can drive around the arena.

**Status: Completed. Acceptance criteria verified.**

- Three.js renders a 25 m radius arena and a primitive car with a following camera.
- The browser sends keyboard input; Rapier advances the authoritative car at 60 Hz.
- Socket.IO sends vehicle position, rotation and velocity at 20 Hz.
- Verified driving and steering in the browser, including the practice reset by reloading.
- `npm test --workspace @car-sumo/server` passes the physics and input validation tests.
- All three TypeScript checks and the Vite client build pass.
- WebSocket smoke check receives successive snapshots and the original M0 ping/pong.

## M2 — Core Gameplay (40 min)

- [x] Implement vehicle collisions.
- [x] Implement falling and elimination.
- [x] Tune arcade vehicle handling.
- [x] Add spawn positions.
- [x] Implement three vehicle configurations.

Acceptance:
Vehicles can push each other off the arena.

**Status: Completed. Acceptance criteria verified.**

- Rapier resolves collisions between dynamic vehicles, with distinct masses and engine, steering and grip settings for Compact, Niva and Heavy SUV.
- Cars spawn at evenly spaced positions facing the center of the circular arena.
- Falling below the elimination threshold removes the physics body and marks its authoritative snapshot as eliminated.
- The practice session has one player-controlled Compact and two neutral server-controlled targets.
- Browser collision test pushed the Niva off the arena. The Compact also fell, and the live Socket.IO snapshots confirmed both eliminations.
- Automated collision tests verify that each vehicle class can push a target off the edge and brake before falling, including Compact versus Heavy SUV.
- All six server tests, workspace type checks and the Vite build pass.

## M3 — Multiplayer (60 min)

- [x] Support multiple clients.
- [x] Create and join rooms.
- [x] Synchronize players.
- [x] Interpolate snapshots.
- [x] Handle disconnections.
- [x] Validate client inputs.

Acceptance:
Two browser windows can play together.

**Status: Completed. Acceptance criteria verified.**

- Create, join and leave six-character coded rooms with independent Rapier worlds and up to eight human players.
- Each player sends only input. The server validates payloads, rejects stale sequences and foreign inputs, and broadcasts authoritative room-specific snapshots.
- Vehicle transforms interpolate through a 100 ms client-side buffer.
- Disconnected players lose their vehicle; host ownership transfers and empty rooms are deleted.
- Two independent browser sessions created and joined the same room, drove their respective cars and saw one another move.
- A live three-client Socket.IO check verified two independent inputs, room isolation, invalid join handling, host transfer and empty-room cleanup.
- All ten server tests, two interpolation tests, workspace type checks and Vite build pass.

## M4 — Match Lifecycle (40 min)

- [x] Lobby interface.
- [x] Car selection.
- [x] Ready state.
- [x] Countdown.
- [x] Elimination.
- [x] Winner detection.
- [x] Restart match.

Acceptance:
Players can complete multiple rounds.

**Status: Completed. Acceptance criteria verified.**

- Players enter nicknames, create or join a lobby, select one of the three cars and toggle readiness.
- The host can start when at least two players are present and all players are ready.
- A server-controlled three-second countdown freezes movement until play begins.
- Falling eliminates a vehicle; the final surviving player wins, with a draw if no players survive in the same tick.
- Results stay visible for five seconds before players return to the same lobby with readiness reset and selected cars preserved.
- Two independent browser sessions completed two rounds in the same room with different winners, changed a car between rounds and returned to the third-round lobby.
- Two complete rounds also passed the live Socket.IO integration check, including countdown events, frozen positions, elimination, winner events and lobby reset.
- All fourteen server tests, three client interpolation tests, workspace type checks and Vite build pass.

## M5 — Visual Polish (45 min)

- [x] Replace primitive cars with GLB models.
- [x] Add decorative wheels.
- [x] Improve lighting and shadows.
- [x] Add HUD.
- [x] Add collision and engine sounds.
- [x] Add spectator camera.

Acceptance:
The game looks and feels like a playable prototype.

**Status: Completed. Acceptance criteria verified.**

- Three original Blender-exported GLB vehicles replace the primitive boxes, with class-specific details, recolorable paint and four animated wheel pivots.
- The arena has textured markings, a hazard edge, directional shadows, improved lighting and a low-poly background.
- The HUD shows nickname or spectator target, vehicle class, speed, authoritative round time and remaining vehicles. Countdown and match results remain visible.
- Web Audio generates speed-dependent engine sound and collision effects from Rapier contact events, with an enable/mute control. Both live clients received the same collision cue and the browser confirmed a running AudioContext. System audio capture was unavailable for subjective listening verification.
- After elimination, a spectator follows a living vehicle and can switch views with Q / E; verified in practice and a three-player browser round.
- All fifteen server tests, six client tests, workspace type checks and the Vite build pass. The build includes all three GLB assets.

## M6 — Deployment (30 min)

- [x] Production build.
- [x] Dockerfile.
- [x] Docker Compose.
- [x] Multiplayer smoke test.
- [x] Deployment documentation.

Acceptance:
The game is accessible through a public URL.

**Status: Completed. Public acceptance verified.**

- Built the Vite client and bundled the Node game server with shared TypeScript.
- Launched one health-checked Docker Compose service behind the host's existing Nginx.
- Verified valid HTTPS and HTTP redirects for both carsumo.de and www.carsumo.de.
- Opened https://carsumo.de/ in the browser and confirmed practice state and live HUD updates.
- Verified the client bundle, three GLBs, Socket.IO WebSocket and HTTP polling, lobby, countdown and both players moving in the same match over the public URL.
- Workspace type checks, all 21 automated tests and both production builds pass.
- See [Deployment](DEPLOYMENT.md) for startup, verification, updates and rollback.

## Arena edge regression

- [x] Prevent loss of support during hard turns inside the platform.
- [x] Verify all three chassis stay supported during partial overhang and fall on straight and diagonal exits. Existing push-off, elimination and match tests still pass.

## Shift boost

- [x] Add a short forward boost on either Shift key in practice and multiplayer.
- [x] Show boost availability and recharge time in the driving controls.

## Arena surfaces

- [x] Add four arena surfaces with different grip: Rubber, Concrete, Wet and Ice.
- [x] The host chooses the surface in the lobby. Practice switches surface and restarts on the spot.
- [x] Each surface has its own deck texture and finish. The HUD shows the current surface.
- [x] Tests check that each slipperier surface has weaker acceleration and braking and more sliding. They also cover host-only, lobby-only, invalid values and practice restarts. Concrete handling is unchanged, and the existing tests still pass.

## Recognizable car models

- [x] Replace the generic cars with low-poly models of a hatchback (Compact), a Niva-style 4x4 and a boxy off-roader (Heavy SUV), with no brand logos.
- [x] Match collider heights to the new proportions and derive wheel spin from each model's tyre radius.
- [x] Each GLB stays under 250 KB. Model, physics and match tests pass, and a headless browser screenshot shows all three cars painted in player colors.

## Practice car choice

- [x] Practice drivers choose Compact, Niva or Heavy SUV from the room panel. The other two classes become targets, and practice restarts on the spot.
- [x] The choice carries over to Reset practice and newly created rooms. Tests cover the target set, colors, revival after elimination, invalid classes and the creator's initial car.

## Solo vs bots

- [x] Add a private solo lobby, car and surface selection, and a one-click start.
- [x] Run three server-controlled cars with steering, braking, boost and recovery.
- [x] Resolve the round on victory, elimination or draw, then allow a rematch.
- [x] Test room isolation, driving, collisions, replay and cleanup.
