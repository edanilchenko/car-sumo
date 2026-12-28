import { randomBytes } from "node:crypto";
import {
  ARENA_SURFACES, DEFAULT_SURFACE, MATCH, MAX_PLAYERS, NEUTRAL_INPUT, SIMULATION, VEHICLES,
  type ArenaSurface, type InputState, type MatchState, type RoomMode, type RoomPlayer,
  type RoomState, type RoundResult, type VehicleClass, type VehicleImpact, type WorldSnapshot,
} from "@car-sumo/shared";
import { driveBot } from "./bots.js";
import { validateInput } from "./input.js";
import { ArenaWorld } from "./physics.js";

const CAR_ORDER: VehicleClass[] = ["compact", "niva", "heavy"];
const PLAYER_COLORS = [
  VEHICLES.compact.color, VEHICLES.niva.color, VEHICLES.heavy.color,
  0xdc6ab5, 0xe6c65a, 0x9b83dc, 0x5ccee0, 0xdfe6ec,
];

function validSurface(value: unknown): value is ArenaSurface {
  return typeof value === "string" && Object.hasOwn(ARENA_SURFACES, value);
}

function validCar(value: unknown): value is VehicleClass {
  return typeof value === "string" && Object.hasOwn(VEHICLES, value);
}

function validNickname(value: unknown): value is string {
  return typeof value === "string" && value.trim().length <= MATCH.maxNicknameLength &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

interface Member extends RoomPlayer {
  slot: number;
  input: InputState;
  lastSequence: number;
  lastInputAt: number;
}

interface StepResult {
  eliminated: string[];
  impacts: VehicleImpact[];
  stateChanged: boolean;
}

export class GameRoom {
  private readonly world = new ArenaWorld();
  private readonly members = new Map<string, Member>();
  private readonly inputs = new Map<string, InputState>();

  private readonly bots = new Map<string, RoomPlayer & { stuckSteps: number }>();
  private botTick = 0;
  private matchState: MatchState;
  private round = 0;
  private countdown: number | null = null;
  private result: RoundResult | null = null;
  private phaseDeadline = 0;
  private elapsedMs = 0;

  constructor(readonly code: string, readonly mode: RoomMode, private surface: ArenaSurface = DEFAULT_SURFACE) {
    this.matchState = mode === "practice" ? "PLAYING" : "LOBBY";
    if (mode === "solo") {
      CAR_ORDER.forEach((carId, index) => {
        const id = `bot-${carId}`;
        this.bots.set(id, {
          id, carId, name: ["Bolt", "Drift", "Tank"][index], stuckSteps: 0,
          color: PLAYER_COLORS[index + 1], alive: false, ready: true,
        });
      });
    }
  }

  get playerCount(): number {
    return this.members.size;
  }

  private drivers(): RoomPlayer[] {
    return [...this.members.values(), ...this.bots.values()];
  }

  get canJoin(): boolean {
    return this.mode === "multiplayer" && this.matchState === "LOBBY";
  }

  addPlayer(id: string, nickname = "", preferredCar?: VehicleClass): boolean {
    if (this.members.has(id) ||
      this.playerCount >= (this.mode === "multiplayer" ? MAX_PLAYERS : 1) ||
      (this.mode === "multiplayer" && !this.canJoin)) {
      return false;
    }

    const reserved = new Set(Array.from(this.members.values(), (member) => member.slot));
    const slot = PLAYER_COLORS.findIndex((_, index) => !reserved.has(index));
    if (slot < 0) {
      return false;
    }

    const carId = preferredCar ?? CAR_ORDER[slot % CAR_ORDER.length];
    const member: Member = {
      id,
      name: nickname.trim() || `Player ${slot + 1}`,
      carId,
      color: PLAYER_COLORS[slot],
      alive: this.mode === "practice",
      ready: false,
      slot,
      input: NEUTRAL_INPUT,
      lastSequence: -1,
      lastInputAt: -Infinity,
    };
    this.members.set(id, member);

    if (this.mode === "practice") {
      this.resetPractice(member);
    }

    return true;
  }

  private resetPractice(member: Member): void {
    // The driver and the two targets each use their own class color.
    member.color = VEHICLES[member.carId].color;
    member.alive = true;
    member.input = NEUTRAL_INPUT;
    member.lastInputAt = -Infinity;
    this.elapsedMs = 0;
    this.inputs.clear();
    this.world.reset([
      { id: member.id, carId: member.carId, color: member.color },
      ...CAR_ORDER.filter((carId) => carId !== member.carId)
        .map((carId) => ({ id: `practice-${carId}`, carId })),
    ], this.surface);
  }

  removePlayer(id: string, now: number): void {
    if (!this.members.delete(id)) {
      return;
    }
    this.inputs.delete(id);
    this.world.remove(id);

    if (this.mode === "multiplayer") {
      if (this.matchState === "COUNTDOWN") {
        this.returnToLobby();
      } else if (this.matchState === "PLAYING" && this.playerCount > 0) {
        this.finishIfNeeded(now);
      }
    }
  }

  selectCar(id: string, value: unknown): string | undefined {
    const member = this.members.get(id);
    if (!member || (this.mode !== "practice" && this.matchState !== "LOBBY")) {
      return "Cars can be selected in the lobby.";
    }
    if (!validCar(value)) {
      return "Invalid vehicle class.";
    }
    if (this.mode === "practice") {
      // Practice restarts with the new car, and the other two classes become targets.
      member.carId = value;
      this.resetPractice(member);
    } else if (member.carId !== value) {
      member.carId = value;
      member.ready = false;
    }
    return undefined;
  }

  setSurface(id: string, value: unknown): string | undefined {
    const member = this.members.get(id);
    if (!member) {
      return "Join a room first.";
    }
    if (!validSurface(value)) {
      return "Invalid arena surface.";
    }
    if (this.mode === "practice") {
      // Practice restarts on the new surface so the change is felt immediately.
      this.surface = value;
      this.resetPractice(member);
      return undefined;
    }
    if (this.members.keys().next().value !== id) {
      return "Only the host can change the arena surface.";
    }
    if (this.matchState !== "LOBBY") {
      return "The arena surface can be changed in the lobby.";
    }
    if (this.surface !== value) {
      this.surface = value;
      // Everyone confirms readiness again for the new conditions.
      for (const other of this.members.values()) {
        other.ready = false;
      }
    }
    return undefined;
  }

  setReady(id: string, ready: unknown): string | undefined {
    const member = this.members.get(id);
    if (!member || !this.canJoin) {
      return "Readiness can be changed in the lobby.";
    }
    if (typeof ready !== "boolean") {
      return "Invalid ready state.";
    }
    member.ready = ready;
    return undefined;
  }

  startMatch(id: string, now: number): string | undefined {
    if (this.members.keys().next().value !== id) {
      return "Only the host can start a match.";
    }
    if (this.matchState !== "LOBBY") {
      return "The match is already underway.";
    }
    const drivers = this.drivers();
    if (drivers.length < MATCH.minPlayers) {
      return "At least two players are required.";
    }
    if (this.mode === "multiplayer" && Array.from(this.members.values()).some((member) => !member.ready)) {
      return "All players must be ready.";
    }

    this.round++;
    this.elapsedMs = 0;
    this.matchState = "COUNTDOWN";
    this.countdown = MATCH.countdownSeconds;
    this.result = null;
    this.phaseDeadline = now + MATCH.countdownSeconds * 1000;
    this.inputs.clear();

    for (const member of this.members.values()) {
      member.alive = true;
      member.input = NEUTRAL_INPUT;
      member.lastInputAt = -Infinity;
    }

    this.botTick = 0;
    for (const bot of this.bots.values()) {
      bot.alive = true;
      bot.stuckSteps = 0;
    }
    this.world.reset(drivers, this.surface);
    return undefined;
  }

  requestBoost(id: string): void {
    if (this.matchState === "PLAYING" && this.members.get(id)?.alive) {
      this.world.requestBoost(id);
    }
  }

  acceptInput(id: string, message: unknown, now: number): boolean {
    const member = this.members.get(id);
    if (this.matchState !== "PLAYING" || !member?.alive) {
      return false;
    }

    const input = validateInput(message);
    if (!input || input.sequence <= member.lastSequence) {
      return false;
    }

    member.input = input;
    member.lastSequence = input.sequence;
    member.lastInputAt = now;
    return true;
  }

  private updateBotInputs(): void {
    const cars = this.world.snapshots().filter((car) => car.alive && car.position.y >= 0);
    for (const car of cars) {
      const bot = this.bots.get(car.id);
      if (bot) {
        const { input, boost } = driveBot(bot, car, cars, this.surface);
        this.inputs.set(car.id, input);
        if (boost) {
          this.world.requestBoost(car.id);
        }
      }
    }
  }

  step(now: number): StepResult {
    if (this.matchState === "COUNTDOWN") {
      if (now >= this.phaseDeadline) {
        this.matchState = "PLAYING";
        this.countdown = null;
        return { eliminated: [], impacts: [], stateChanged: true };
      }

      const countdown = Math.ceil((this.phaseDeadline - now) / 1000);
      const changed = countdown !== this.countdown;
      this.countdown = countdown;
      return { eliminated: [], impacts: [], stateChanged: changed };
    }

    if (this.matchState === "FINISHED") {
      if (now >= this.phaseDeadline) {
        this.returnToLobby();
        return { eliminated: [], impacts: [], stateChanged: true };
      }
      return { eliminated: [], impacts: [], stateChanged: false };
    }

    if (this.matchState === "LOBBY") {
      return { eliminated: [], impacts: [], stateChanged: false };
    }

    for (const member of this.members.values()) {
      if (member.alive) {
        this.inputs.set(
          member.id,
          now - member.lastInputAt <= SIMULATION.inputTimeoutMs ? member.input : NEUTRAL_INPUT,
        );
      }
    }

    if (this.mode === "solo" && this.botTick++ % (SIMULATION.tickRate / SIMULATION.inputRate) === 0) {
      this.updateBotInputs();
    }

    this.elapsedMs += 1000 / SIMULATION.tickRate;
    const eliminated = this.world.step(this.inputs);
    const impacts = this.world.drainImpacts();
    for (const id of eliminated) {
      const member = this.members.get(id) ?? this.bots.get(id);
      if (member) {
        member.alive = false;
      }
      this.inputs.delete(id);
    }

    if (this.mode !== "practice" && eliminated.length > 0) {
      this.finishIfNeeded(now);
    }
    return { eliminated, impacts, stateChanged: eliminated.length > 0 };
  }

  private finishIfNeeded(now: number): void {
    const alive = this.drivers().filter((member) => member.alive);
    // End solo when the driver is out, even if several bots survived the same tick.
    const soloLoss = this.mode === "solo" && alive.every((driver) => this.bots.has(driver.id));
    if (alive.length > 1 && !soloLoss) {
      return;
    }

    const winner = alive.length === 1 ? alive[0] : undefined;
    this.matchState = "FINISHED";
    this.result = {
      round: this.round,
      winnerId: winner?.id ?? null,
      winnerName: winner?.name ?? null,
    };
    this.phaseDeadline = now + MATCH.resultDurationMs;
    this.inputs.clear();
  }

  private returnToLobby(): void {
    this.matchState = "LOBBY";
    this.elapsedMs = 0;
    this.countdown = null;
    this.result = null;
    this.inputs.clear();
    this.world.reset([]);
    for (const bot of this.bots.values()) {
      bot.alive = false;
    }

    for (const member of this.members.values()) {
      member.ready = false;
      member.alive = false;
      member.input = NEUTRAL_INPUT;
      member.lastInputAt = -Infinity;
    }
  }

  state(): RoomState {
    const players = this.drivers().map(({ id, name, carId, color, alive, ready }) => ({
      id, name, carId, color, alive, ready,
    }));
    return {
      code: this.code,
      mode: this.mode,
      hostId: players[0]?.id ?? null,
      matchState: this.matchState,
      surface: this.surface,
      round: this.round,
      countdown: this.countdown,
      result: this.result,
      players,
    };
  }

  snapshot(serverTick: number, timestamp: number): WorldSnapshot {
    return {
      roomCode: this.code,
      serverTick,
      timestamp,
      elapsedMs: Math.floor(this.elapsedMs),
      round: this.round,
      matchState: this.matchState,
      players: this.world.snapshots(),
    };
  }

  dispose(): void {
    this.members.clear();
    this.bots.clear();
    this.inputs.clear();
    this.world.dispose();
  }
}

type RoomResult =
  | { ok: true; room: GameRoom; previous?: GameRoom }
  | { ok: false; error: string };

export class RoomManager {
  private readonly rooms = new Map<string, GameRoom>();
  private readonly memberships = new Map<string, GameRoom>();

  get activeRooms(): Iterable<GameRoom> {
    return this.rooms.values();
  }

  getRoom(id: string): GameRoom | undefined {
    return this.memberships.get(id);
  }

  create(id: string, mode: unknown, nickname: unknown = "", requestedSurface?: unknown,
    requestedCar?: unknown): RoomResult {
    const surface = requestedSurface ?? DEFAULT_SURFACE;
    if (mode !== "practice" && mode !== "solo" && mode !== "multiplayer") {
      return { ok: false, error: "Invalid room type." };
    }
    if (!validNickname(nickname)) {
      return { ok: false, error: "Enter a nickname of up to 20 characters." };
    }
    if (!validSurface(surface)) {
      return { ok: false, error: "Invalid arena surface." };
    }
    const carId = requestedCar ?? undefined;
    if (carId !== undefined && !validCar(carId)) {
      return { ok: false, error: "Invalid vehicle class." };
    }

    let code: string;
    do {
      code = randomBytes(3).toString("hex").toUpperCase();
    } while (this.rooms.has(code));

    const room = new GameRoom(code, mode, surface);
    if (!room.addPlayer(id, nickname, carId)) {
      room.dispose();
      return { ok: false, error: "Could not create room." };
    }

    const previous = this.leave(id);
    this.rooms.set(code, room);
    this.memberships.set(id, room);
    return { ok: true, room, previous };
  }

  join(id: string, rawCode: unknown, nickname: unknown = ""): RoomResult {
    if (typeof rawCode !== "string" || !/^[A-F0-9]{6}$/i.test(rawCode.trim())) {
      return { ok: false, error: "Enter a valid six-character room code." };
    }
    if (!validNickname(nickname)) {
      return { ok: false, error: "Enter a nickname of up to 20 characters." };
    }

    const room = this.rooms.get(rawCode.trim().toUpperCase());
    if (!room || room.mode !== "multiplayer") {
      return { ok: false, error: "Room not found." };
    }

    if (this.memberships.get(id) === room) {
      return { ok: true, room };
    }

    if (!room.canJoin) {
      return { ok: false, error: "The match is underway. Join when the lobby reopens." };
    }
    if (room.playerCount >= MAX_PLAYERS) {
      return { ok: false, error: "Room is full." };
    }
    if (!room.addPlayer(id, nickname)) {
      return { ok: false, error: "Could not join room." };
    }

    const previous = this.leave(id);
    this.memberships.set(id, room);
    return { ok: true, room, previous };
  }

  leave(id: string, now = performance.now()): GameRoom | undefined {
    const room = this.memberships.get(id);
    if (!room) {
      return undefined;
    }

    this.memberships.delete(id);
    room.removePlayer(id, now);
    if (room.playerCount === 0) {
      this.rooms.delete(room.code);
      room.dispose();
    }
    return room;
  }

  dispose(): void {
    for (const room of this.rooms.values()) {
      room.dispose();
    }
    this.rooms.clear();
    this.memberships.clear();
  }
}
