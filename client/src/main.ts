import { io, type Socket } from "socket.io-client";
import {
  ARENA_SURFACES, BOOST, DEFAULT_SURFACE, MATCH, MAX_PLAYERS, SIMULATION, VEHICLES,
  type ArenaSurface, type ClientToServerEvents, type RoomState, type ServerToClientEvents, type VehicleClass, type WorldSnapshot,
} from "@car-sumo/shared";
import { createArenaView } from "./scene";
import { GameAudio } from "./audio";
import { cameraTarget, cycleTarget, formatElapsed } from "./hud";
import "./style.css";

function requiredElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Missing element: ${selector}`);
  }
  return element;
}

const status = requiredElement<HTMLParagraphElement>("#connection-status");
const viewport = requiredElement<HTMLElement>("#viewport");
const legend = requiredElement<HTMLElement>("#vehicle-legend");
const roomLabel = requiredElement<HTMLElement>("#room-label");
const roomMembers = requiredElement<HTMLElement>("#room-members");
const roomError = requiredElement<HTMLElement>("#room-error");
const nicknameInput = requiredElement<HTMLInputElement>("#nickname");
const soloButton = requiredElement<HTMLButtonElement>("#solo-button");
const practiceButton = requiredElement<HTMLButtonElement>("#practice-button");
const createButton = requiredElement<HTMLButtonElement>("#create-button");
const leaveButton = requiredElement<HTMLButtonElement>("#leave-button");
const joinForm = requiredElement<HTMLFormElement>("#join-form");
const codeInput = requiredElement<HTMLInputElement>("#room-code");
const joinButton = requiredElement<HTMLButtonElement>("#join-button");
const lobbyPanel = requiredElement<HTMLElement>("#lobby-panel");
const lobbyTitle = requiredElement<HTMLElement>("#lobby-title");
const lobbyInfo = requiredElement<HTMLElement>("#lobby-info");
const playerList = requiredElement<HTMLElement>("#player-list");
const readyButton = requiredElement<HTMLButtonElement>("#ready-button");
const startButton = requiredElement<HTMLButtonElement>("#start-button");
const lobbyHint = requiredElement<HTMLElement>("#lobby-hint");
const carButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-car-id]"));
const surfaceOwner = requiredElement<HTMLElement>("#surface-owner");
const surfaceOptions = requiredElement<HTMLElement>("#surface-options");
const practiceOptions = requiredElement<HTMLElement>("#practice-options");
const practiceCar = requiredElement<HTMLSelectElement>("#practice-car");
const practiceSurface = requiredElement<HTMLSelectElement>("#practice-surface");
const surfaceIds = Object.keys(ARENA_SURFACES) as ArenaSurface[];
const carIds = Object.keys(VEHICLES) as VehicleClass[];
const matchOverlay = requiredElement<HTMLElement>("#match-overlay");
const overlayTitle = requiredElement<HTMLElement>("#overlay-title");
const overlayDetail = requiredElement<HTMLElement>("#overlay-detail");
const controls = requiredElement<HTMLElement>(".controls");
const driveControls = requiredElement<HTMLElement>("#drive-controls");
const spectatorControls = requiredElement<HTMLElement>("#spectator-controls");
const hud = requiredElement<HTMLElement>("#game-hud");
const hudName = requiredElement<HTMLElement>("#hud-name");
const hudCar = requiredElement<HTMLElement>("#hud-car");
const hudTimer = requiredElement<HTMLElement>("#hud-timer");
const hudAlive = requiredElement<HTMLElement>("#hud-alive");
const hudSpeed = requiredElement<HTMLElement>("#hud-speed");
const boostStatus = requiredElement<HTMLElement>("#boost-status");
const speedFill = requiredElement<HTMLElement>("#speed-fill");
const soundButton = requiredElement<HTMLButtonElement>("#sound-button");
const audio = new GameAudio();
const view = createArenaView(viewport);

const keys = new Set<string>();
const controlKeys = new Set(["KeyW", "ArrowUp", "KeyS", "ArrowDown", "KeyA", "ArrowLeft", "KeyD", "ArrowRight", "Space"]);
const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({ autoConnect: false });
let sequence = 0;
let isDriver = false;
let room: RoomState | null = null;
let rejoinCode: string | undefined;
let pending = false;
let latestSnapshot: WorldSnapshot | undefined;
let followedId: string | undefined;
// The last surface and car this player picked; new rooms start with them.
let preferredSurface: ArenaSurface = DEFAULT_SURFACE;
let preferredCar: VehicleClass = carIds[0];

nicknameInput.maxLength = MATCH.maxNicknameLength;
const surfaceButtons = surfaceIds.map((id) => {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.surfaceId = id;
  const name = document.createElement("strong");
  name.textContent = ARENA_SURFACES[id].name;
  const hint = document.createElement("span");
  hint.textContent = ARENA_SURFACES[id].hint;
  button.append(name, hint);
  surfaceOptions.append(button);
  return button;
});
for (const id of surfaceIds) {
  practiceSurface.append(new Option(`${ARENA_SURFACES[id].name} · ${ARENA_SURFACES[id].hint}`, id));
}
for (const id of carIds) {
  practiceCar.append(new Option(VEHICLES[id].name, id));
}

function myPlayer(state: RoomState | null) {
  return state?.players.find((player) => player.id === socket.id);
}
for (const button of carButtons) {
  const config = VEHICLES[button.dataset.carId as VehicleClass];
  const stats = button.querySelector<HTMLElement>("[data-car-stats]");
  if (stats) {
    stats.textContent = `${config.mass.toLocaleString("en-US")} kg · ${config.maxSpeed} m/s`;
  }
}

function setStatus(text: string, connected: boolean): void {
  if (status.textContent !== text) {
    status.textContent = text;
  }
  status.dataset.connected = String(connected);
}

function colorHex(color: number): string {
  return `#${color.toString(16).padStart(6, "0")}`;
}

function renderLobby(): void {
  const state = room;
  lobbyPanel.hidden = state?.matchState !== "LOBBY";
  if (!state || lobbyPanel.hidden) {
    return;
  }

  const me = state.players.find((player) => player.id === socket.id);
  const solo = state.mode === "solo";
  const isHost = state.hostId === socket.id;
  const enabled = socket.connected && !pending;
  const countReady = state.players.filter((player) => player.ready).length;

  lobbyTitle.textContent = solo ? "Solo vs bots" : state.round > 0 ? `Round ${state.round + 1} lobby` : "Match lobby";
  lobbyInfo.textContent = solo ? `Round ${state.round + 1}` : `${state.players.length} / ${MAX_PLAYERS} players · ${countReady} ready`;
  playerList.replaceChildren();

  for (const player of state.players) {
    const row = document.createElement("li");
    const name = document.createElement("span");
    name.className = "lobby-player-name";
    const swatch = document.createElement("i");
    swatch.style.backgroundColor = colorHex(player.color);
    name.append(swatch, player.name);
    if (player.id === socket.id) {
      name.append(" (you)");
    }
    if (!solo && player.id === state.hostId) {
      const host = document.createElement("small");
      host.textContent = "Host";
      name.append(host);
    }

    const car = document.createElement("span");
    car.className = "lobby-car-name";
    car.textContent = VEHICLES[player.carId].name;

    const ready = document.createElement("span");
    ready.className = "ready-label";
    ready.dataset.ready = String(player.ready);
    ready.hidden = solo && player.id === socket.id;
    ready.textContent = solo ? "Bot" : player.ready ? "Ready" : "Not ready";
    row.append(name, car, ready);
    playerList.append(row);
  }

  for (const button of carButtons) {
    const selected = me?.carId === button.dataset.carId;
    button.setAttribute("aria-pressed", String(selected));
    button.disabled = !enabled || !me;
  }

  for (const button of surfaceButtons) {
    button.setAttribute("aria-pressed", String(state.surface === button.dataset.surfaceId));
    button.disabled = !enabled || !isHost;
  }
  surfaceOwner.textContent = isHost ? "" : "· chosen by the host";

  readyButton.hidden = solo;
  startButton.textContent = solo && state.round > 0 ? "Play again" : "Start match";
  readyButton.textContent = me?.ready ? "Unready" : "Ready";
  readyButton.disabled = !enabled || !me;
  startButton.hidden = !isHost;
  startButton.disabled = !enabled || state.players.length < MATCH.minPlayers || (!solo && countReady !== state.players.length);
  lobbyHint.hidden = solo;
  lobbyHint.textContent = state.players.length < MATCH.minPlayers ? "Invite at least one more player." :
    countReady !== state.players.length ? "Every player must be ready." :
      isHost ? "Everyone is ready. Start the match." : "Waiting for the host to start.";
}

function renderMatchOverlay(): void {
  const state = room;
  controls.hidden = state?.matchState !== "PLAYING";
  hud.hidden = !state || state.matchState === "LOBBY" || !latestSnapshot;
  matchOverlay.hidden = true;
  if (!state || state.mode === "practice") {
    return;
  }

  let title = "";
  let detail = "";
  let kind = "";

  if (state.matchState === "COUNTDOWN") {
    title = String(state.countdown ?? MATCH.countdownSeconds);
    detail = `Round ${state.round} · Get ready!`;
    kind = "countdown";
  } else if (state.matchState === "FINISHED" && state.result) {
    title = state.result.winnerId === socket.id ? "You win!" :
      state.result.winnerName ? `${state.result.winnerName} wins!` : "Draw!";
    detail = "Returning to the lobby for another round…";
    const remaining = state.players.filter((player) => player.alive).length;
    if (state.mode === "solo" && !myPlayer(state)?.alive && remaining > 0) {
      title = "Knocked out!";
      detail = `${remaining} ${remaining === 1 ? "bot" : "bots"} left · Round ${state.round}`;
    }
    kind = "result";
  }

  if (title) {
    matchOverlay.hidden = false;
    matchOverlay.dataset.kind = kind;
    overlayTitle.textContent = title;
    overlayDetail.textContent = detail;
  }
}

function renderRoomPanel(): void {
  const enabled = socket.connected && !pending;
  const solo = room?.mode === "solo";
  soloButton.disabled = !enabled;
  soloButton.hidden = room?.mode === "solo" && room.matchState === "LOBBY";
  soloButton.textContent = solo ? "Restart solo" : "Play vs bots";
  practiceButton.disabled = !enabled;
  createButton.disabled = !enabled;
  joinButton.disabled = !enabled;
  codeInput.disabled = !enabled;
  nicknameInput.disabled = !enabled;
  leaveButton.disabled = !enabled || !room;

  roomLabel.textContent = solo ? "Solo" : room?.mode === "multiplayer" ? `Room ${room.code}` :
    room?.mode === "practice" ? "Practice" : "No room";
  roomMembers.textContent = room?.mode === "solo" ? `1 driver · ${room.players.length - 1} bots` :
    room?.mode === "multiplayer" ? `${room.players.length} / ${MAX_PLAYERS} players` :
    room?.mode === "practice" ? "1 driver · 2 targets" : "";
  practiceButton.textContent = room?.mode === "practice" ? "Reset practice" : "Practice";
  practiceOptions.hidden = room?.mode !== "practice";
  practiceSurface.disabled = !enabled;
  practiceCar.disabled = !enabled;
  const me = myPlayer(room);
  if (room) {
    practiceSurface.value = room.surface;
  }
  if (me) {
    practiceCar.value = me.carId;
  }

  legend.replaceChildren();
  legend.hidden = room?.matchState === "LOBBY";
  // Practice targets are the two classes the driver did not choose.
  const entries = room?.mode === "practice" && me ? [
    { name: `${VEHICLES[me.carId].name} (you)`, color: me.color },
    ...carIds.filter((id) => id !== me.carId).map((id) => ({ name: VEHICLES[id].name, color: VEHICLES[id].color })),
  ] : room?.players.map((player) => ({
    name: `${player.name}${player.id === socket.id ? " (you)" : ""} · ${VEHICLES[player.carId].name}`,
    color: player.color,
  })) ?? [];

  for (const entry of entries) {
    const label = document.createElement("span");
    const swatch = document.createElement("i");
    swatch.style.backgroundColor = colorHex(entry.color);
    label.append(swatch, entry.name);
    legend.append(label);
  }

  renderLobby();
  renderMatchOverlay();
}


function renderHud(snapshot: WorldSnapshot): void {
  const me = snapshot.players.find((player) => player.id === socket.id);
  const target = snapshot.players.find((player) => player.id === followedId);
  const alive = snapshot.players.filter((player) => player.alive).length;
  const watching = Boolean(me && !me.alive && target);
  const name = room?.players.find((player) => player.id === target?.id)?.name ??
    (target ? VEHICLES[target.carId].name : "");
  const speed = target ? Math.hypot(target.velocity.x, target.velocity.z) : 0;
  const config = target ? VEHICLES[target.carId] : undefined;

  hud.hidden = snapshot.matchState === "LOBBY";
  hudName.textContent = watching ? `Watching ${name}` : name || "Eliminated";
  const surface = room ? ARENA_SURFACES[room.surface].name : "";
  hudCar.textContent = [watching ? "Spectator" : config?.name, surface].filter(Boolean).join(" · ");
  hudTimer.textContent = formatElapsed(snapshot.elapsedMs);
  hudAlive.textContent = `${alive} / ${snapshot.players.length}`;
  hudSpeed.textContent = target ? String(Math.round(speed * 3.6)) : "—";
  speedFill.style.width = config ? `${Math.min(speed / config.maxSpeed, 1) * 100}%` : "0%";
  if (me?.alive) {
    const ticks = me.boostTicks;
    if (ticks > BOOST.cooldownTicks) {
      boostStatus.textContent = "Active";
      boostStatus.dataset.state = "active";
    } else if (ticks > 0) {
      const seconds = Math.ceil(ticks * 10 / SIMULATION.tickRate) / 10;
      boostStatus.textContent = `${seconds.toFixed(1)}s`;
      boostStatus.dataset.state = "charging";
    } else {
      boostStatus.textContent = "Ready";
      boostStatus.dataset.state = "ready";
    }
  }
  driveControls.hidden = !me?.alive;
  spectatorControls.hidden = Boolean(me?.alive) || alive < 2;
  controls.hidden = snapshot.matchState !== "PLAYING" || (driveControls.hidden && spectatorControls.hidden);

  audio.engine(speed, Boolean(me?.alive && (keys.has("KeyW") || keys.has("ArrowUp") ||
    keys.has("KeyS") || keys.has("ArrowDown"))), config?.mass ?? 900, snapshot.matchState === "PLAYING" && Boolean(target));
}

function stopPresentation(): void {
  latestSnapshot = undefined;
  followedId = undefined;
  hud.hidden = true;
  audio.engine(0, false, 900, false);
}

function changeSpectator(direction: number): void {
  if (!latestSnapshot || latestSnapshot.matchState !== "PLAYING" || isDriver) {
    return;
  }
  followedId = cycleTarget(latestSnapshot.players, followedId, direction);
  view.follow(followedId);
  renderHud(latestSnapshot);
}

function refreshSoundButton(): void {
  soundButton.textContent = !audio.isEnabled ? "Sound off" : audio.isRunning ? "Sound on" : "Enable sound";
  soundButton.setAttribute("aria-pressed", String(audio.isEnabled && audio.isRunning));
}

async function unlockSound(): Promise<void> {
  await audio.unlock();
  refreshSoundButton();
}

soundButton.addEventListener("click", () => {
  audio.setEnabled(!(audio.isEnabled && audio.isRunning));
  void unlockSound();
});
function unlockFromGesture(event: Event): void {
  if (event.target instanceof HTMLElement && event.target.closest("#sound-button")) {
    return;
  }
  void unlockSound();
}
window.addEventListener("pointerdown", unlockFromGesture);
window.addEventListener("keydown", unlockFromGesture);
document.addEventListener("visibilitychange", () => audio.updateVolume());

function sendInput(): void {
  if (!socket.connected || !isDriver || pending) {
    return;
  }

  const forward = keys.has("KeyW") || keys.has("ArrowUp");
  const reverse = keys.has("KeyS") || keys.has("ArrowDown");
  const left = keys.has("KeyA") || keys.has("ArrowLeft");
  const right = keys.has("KeyD") || keys.has("ArrowRight");

  socket.volatile.emit("player:input", {
    sequence: sequence++,
    throttle: Number(forward) - Number(reverse),
    steering: Number(right) - Number(left),
    brake: Number(reverse),
    handbrake: keys.has("Space"),
  });
}

window.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLElement && event.target.closest("input, textarea, button, select, [contenteditable]")) {
    return;
  }
  if ((event.code === "KeyQ" || event.code === "KeyE") && !isDriver && !event.repeat) {
    changeSpectator(event.code === "KeyQ" ? -1 : 1);
  }
  if ((event.code === "ShiftLeft" || event.code === "ShiftRight") && isDriver &&
      !event.repeat && socket.connected && !pending) {
    socket.emit("player:boost");
  }
  if (controlKeys.has(event.code) && isDriver) {
    event.preventDefault();
    keys.add(event.code);
  }
});

window.addEventListener("keyup", (event) => {
  if (controlKeys.has(event.code) && keys.has(event.code)) {
    event.preventDefault();
    keys.delete(event.code);
  }
});

function clearInput(): void {
  keys.clear();
  sendInput();
}

window.addEventListener("blur", clearInput);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearInput();
  }
});
requiredElement<HTMLElement>("#room-panel").addEventListener("focusin", clearInput);
lobbyPanel.addEventListener("focusin", clearInput);

function requestRoom(action: () => void): void {
  if (!socket.connected || pending) {
    return;
  }
  clearInput();
  roomError.textContent = "";
  pending = true;
  renderRoomPanel();
  action();
}

soloButton.addEventListener("click", () =>
  requestRoom(() => socket.emit("room:create", "solo", nicknameInput.value.trim(), preferredSurface, preferredCar)));
practiceButton.addEventListener("click", () =>
  requestRoom(() => socket.emit("room:create", "practice", nicknameInput.value.trim(), preferredSurface, preferredCar)));
createButton.addEventListener("click", () =>
  requestRoom(() => socket.emit("room:create", "multiplayer", nicknameInput.value.trim(), preferredSurface, preferredCar)));
leaveButton.addEventListener("click", () => requestRoom(() => socket.emit("room:leave")));
joinForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const code = codeInput.value.trim().toUpperCase();
  requestRoom(() => socket.emit("room:join", code, nicknameInput.value.trim()));
});

function chooseCar(carId: VehicleClass): void {
  preferredCar = carId;
  if (myPlayer(room)?.carId !== carId) {
    requestRoom(() => socket.emit("player:selectCar", carId));
  }
}
for (const button of carButtons) {
  button.addEventListener("click", () => chooseCar(button.dataset.carId as VehicleClass));
}
practiceCar.addEventListener("change", () => {
  chooseCar(practiceCar.value as VehicleClass);
  // Return focus so arrow keys drive the car instead of changing the selection.
  view.focus();
});
function chooseSurface(surface: ArenaSurface): void {
  preferredSurface = surface;
  if (room?.surface !== surface) {
    requestRoom(() => socket.emit("room:setSurface", surface));
  }
}
for (const button of surfaceButtons) {
  button.addEventListener("click", () => chooseSurface(button.dataset.surfaceId as ArenaSurface));
}
practiceSurface.addEventListener("change", () => {
  chooseSurface(practiceSurface.value as ArenaSurface);
  // Return focus so arrow keys drive the car instead of changing the selection.
  view.focus();
});
readyButton.addEventListener("click", () => {
  const me = room?.players.find((player) => player.id === socket.id);
  if (me) {
    requestRoom(() => socket.emit("player:ready", !me.ready));
  }
});
startButton.addEventListener("click", () => requestRoom(() => socket.emit("match:start")));

socket.on("connect", () => {
  sequence = 0;
  setStatus("Connected · Opening room", true);
  socket.emit("bootstrap:ping");
  requestRoom(() => {
    if (rejoinCode) {
      codeInput.value = rejoinCode;
      socket.emit("room:join", rejoinCode, nicknameInput.value.trim());
    } else {
      socket.emit("room:create", "practice", nicknameInput.value.trim(), preferredSurface, preferredCar);
    }
  });
});

socket.on("room:state", (state) => {
  const changedRoom = room?.code !== state?.code;
  const changedRound = room?.round !== state?.round;
  const changedPhase = room?.matchState !== state?.matchState;
  // Practice restarts in place when its surface or the driver's car changes.
  const restartedPractice = state?.mode === "practice" && room?.code === state.code &&
    (room.surface !== state.surface || myPlayer(room)?.carId !== myPlayer(state)?.carId);
  room = state;
  rejoinCode = state?.mode === "multiplayer" ? state.code : undefined;
  pending = false;
  roomError.textContent = "";

  view.setSurface(state?.surface ?? DEFAULT_SURFACE);
  if (changedRoom || changedRound || restartedPractice || (changedPhase && state?.matchState === "LOBBY")) {
    view.clear();
    stopPresentation();
  }

  if (changedRoom || changedRound || changedPhase || restartedPractice) {
    keys.clear();
    isDriver = false;
    if (state?.matchState !== "PLAYING") {
      audio.engine(0, false, 900, false);
    }
    if (state?.matchState === "PLAYING" || state?.matchState === "COUNTDOWN") {
      view.focus();
    }
  }

  if (!state) {
    setStatus("Connected · Create or join a room", true);
  } else if (state.matchState === "LOBBY") {
    setStatus("Connected · Match lobby", true);
  } else if (state.matchState === "COUNTDOWN") {
    setStatus(`Round ${state.round} · Starting soon`, true);
  } else if (state.matchState === "FINISHED") {
    setStatus(`Round ${state.round} · Finished`, true);
  }

  renderRoomPanel();
});

socket.on("room:error", (message) => {
  pending = false;
  roomError.textContent = message;
  if (!room) {
    rejoinCode = undefined;
    setStatus("Connected · Create or join a room", true);
  }
  renderRoomPanel();
});

socket.on("world:snapshot", (snapshot) => {
  if (!room || snapshot.roomCode !== room.code || snapshot.round !== room.round ||
      snapshot.matchState !== room.matchState) {
    return;
  }

  const player = snapshot.players.find((entry) => entry.id === socket.id);
  const wasDriver = isDriver;
  isDriver = snapshot.matchState === "PLAYING" && player?.alive === true;

  if (wasDriver !== isDriver) {
    keys.clear();
  }

  latestSnapshot = snapshot;
  followedId = cameraTarget(snapshot.players, socket.id, followedId);
  view.pushSnapshot(snapshot, followedId);
  renderHud(snapshot);
  if (room.matchState !== "PLAYING") {
    return;
  }

  if (player && !player.alive) {
    setStatus(room.mode === "practice" ? "Eliminated · Reset practice" : "Eliminated · Spectating", true);
  } else if (room.mode === "practice") {
    const targetsLeft = snapshot.players.filter((entry) => entry.alive && entry.id !== socket.id).length;
    setStatus(targetsLeft === 0 ? "All targets eliminated · Reset practice" :
      `Practice driver · ${targetsLeft} ${targetsLeft === 1 ? "target" : "targets"} left`, true);
  } else {
    setStatus(`Round ${room.round} · Playing`, true);
  }
});

socket.on("player:eliminated", (roomCode, id) => {
  if (room?.code === roomCode && id === socket.id) {
    keys.clear();
    isDriver = false;
    setStatus(room.mode === "practice" ? "Eliminated · Reset practice" : "Eliminated · Spectating", true);
  }
});

socket.on("vehicle:impact", (roomCode, round, impact) => {
  if (room?.code !== roomCode || room.round !== round || room.matchState !== "PLAYING") {
    return;
  }
  const target = latestSnapshot?.players.find((player) => player.id === followedId);
  const distance = target ? Math.hypot(target.position.x - impact.position.x, target.position.z - impact.position.z) : 20;
  audio.impact(impact.speed, impact.players.includes(followedId ?? "") ? 1 : Math.max(0, 1 - distance / 30));
});

socket.on("disconnect", () => {
  keys.clear();
  room = null;
  pending = false;
  isDriver = false;
  view.clear();
  stopPresentation();
  setStatus("Disconnected · Reconnecting", false);
  renderRoomPanel();
});

socket.on("connect_error", () => {
  pending = false;
  setStatus("Connection failed · Retrying", false);
  renderRoomPanel();
});

renderRoomPanel();
refreshSoundButton();
setInterval(sendInput, 1000 / SIMULATION.inputRate);
socket.connect();
