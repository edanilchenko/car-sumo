export const SERVER_PORT = 3001;
export const MAX_PLAYERS = 8;
export const MATCH = {
  minPlayers: 2,
  countdownSeconds: 3,
  resultDurationMs: 5000,
  maxNicknameLength: 20,
} as const;

export const SIMULATION = {
  tickRate: 60,
  snapshotRate: 20,
  inputRate: 20,
  inputTimeoutMs: 500,
  interpolationDelayMs: 100,
} as const;

export const BOOST = {
  durationTicks: 0.6 * SIMULATION.tickRate,
  cooldownTicks: 4 * SIMULATION.tickRate,
  acceleration: 15,
  extraSpeed: 9,
} as const;

export const ARENA = {
  radius: 25,
  height: 1.2,
  spawnRadius: 10,
  eliminationY: -6,
  surfaceFriction: 0.065,
} as const;

// Multipliers applied to every vehicle's handling while it drives on the deck.
// grip: lateral tyre grip; traction: engine, brake and boost force;
// steering: yaw rate; friction: deck contact friction; damping: rolling
// resistance. Lower friction and damping make pushed cars glide farther.
export const ARENA_SURFACES = {
  rubber: { name: "Rubber", hint: "Extra grip", grip: 1.35, traction: 1.15, steering: 1.05, friction: 1.5, damping: 1.3 },
  concrete: { name: "Concrete", hint: "Standard", grip: 1, traction: 1, steering: 1, friction: 1, damping: 1 },
  wet: { name: "Wet", hint: "Slides in turns", grip: 0.45, traction: 0.75, steering: 0.9, friction: 0.6, damping: 0.75 },
  ice: { name: "Ice", hint: "Very slippery", grip: 0.12, traction: 0.5, steering: 0.75, friction: 0.15, damping: 0.35 },
} as const;

export type ArenaSurface = keyof typeof ARENA_SURFACES;
export const DEFAULT_SURFACE: ArenaSurface = "concrete";

export const VEHICLE_PHYSICS = {
  linearDamping: 0.18,
  angularDamping: 0.6,
  groundTolerance: 0.15,
  handbrakeGrip: 1.6,
  handbrakeDrag: 2.8,
  restitution: 0.08,
  impactMinSpeed: 1.5,
} as const;

export const VEHICLES = {
  compact: {
    name: "Compact",
    color: 0xf48135,
    width: 1.8,
    height: 1.35,
    length: 3.8,
    mass: 900,
    engineForce: 6500,
    brakeForce: 11000,
    maxSpeed: 22,
    maxReverseSpeed: 8,
    grip: 5,
    steeringStrength: 5000,
    maxSteeringRate: 1.85,
  },
  niva: {
    name: "Niva",
    color: 0x43ae94,
    width: 2,
    height: 1.7,
    length: 4.1,
    mass: 1300,
    engineForce: 8500,
    brakeForce: 15000,
    maxSpeed: 18,
    maxReverseSpeed: 7,
    grip: 4.5,
    steeringStrength: 6800,
    maxSteeringRate: 1.5,
  },
  heavy: {
    name: "Heavy SUV",
    color: 0x6499e4,
    width: 2.25,
    height: 1.95,
    length: 4.6,
    mass: 2200,
    engineForce: 11000,
    brakeForce: 24000,
    maxSpeed: 15,
    maxReverseSpeed: 6,
    grip: 4,
    steeringStrength: 10000,
    maxSteeringRate: 1.15,
  },
} as const;

export type VehicleClass = keyof typeof VEHICLES;

export interface InputState {
  sequence: number;
  throttle: number;
  steering: number;
  brake: number;
  handbrake: boolean;
}

export const NEUTRAL_INPUT: Readonly<InputState> = {
  sequence: 0,
  throttle: 0,
  steering: 0,
  brake: 0,
  handbrake: false,
};

export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export interface Rotation extends Vector3 {
  w: number;
}

export interface VehicleImpact {
  players: [string, string];
  speed: number;
  position: Vector3;
}

export interface PlayerSnapshot {
  id: string;
  carId: VehicleClass;
  color: number;
  position: Vector3;
  rotation: Rotation;
  velocity: Vector3;
  boostTicks: number;
  alive: boolean;
}

export type RoomMode = "practice" | "solo" | "multiplayer";
export type MatchState = "LOBBY" | "COUNTDOWN" | "PLAYING" | "FINISHED";

export interface RoundResult {
  round: number;
  winnerId: string | null;
  winnerName: string | null;
}

export interface RoomPlayer {
  id: string;
  name: string;
  carId: VehicleClass;
  color: number;
  alive: boolean;
  ready: boolean;
}

export interface RoomState {
  code: string;
  mode: RoomMode;
  hostId: string | null;
  matchState: MatchState;
  surface: ArenaSurface;
  round: number;
  countdown: number | null;
  result: RoundResult | null;
  players: RoomPlayer[];
}

export interface WorldSnapshot {
  roomCode: string;
  serverTick: number;
  timestamp: number;
  elapsedMs: number;
  matchState: MatchState;
  round: number;
  players: PlayerSnapshot[];
}

export interface ClientToServerEvents {
  "bootstrap:ping": () => void;
  "room:create": (mode: RoomMode, nickname?: string, surface?: ArenaSurface, carId?: VehicleClass) => void;
  "room:join": (code: string, nickname?: string) => void;
  "room:leave": () => void;
  "player:selectCar": (carId: VehicleClass) => void;
  "room:setSurface": (surface: ArenaSurface) => void;
  "player:ready": (ready: boolean) => void;
  "match:start": () => void;
  "player:boost": () => void;
  "player:input": (input: InputState) => void;
}

export interface ServerToClientEvents {
  "bootstrap:pong": () => void;
  "room:state": (state: RoomState | null) => void;
  "room:error": (message: string) => void;
  "match:countdown": (roomCode: string, round: number, seconds: number) => void;
  "match:started": (roomCode: string, round: number) => void;
  "match:ended": (roomCode: string, result: RoundResult) => void;
  "world:snapshot": (snapshot: WorldSnapshot) => void;
  "player:eliminated": (roomCode: string, id: string) => void;
  "vehicle:impact": (roomCode: string, round: number, impact: VehicleImpact) => void;
}
