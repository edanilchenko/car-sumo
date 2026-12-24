import { createServer } from "node:http";
import RAPIER from "@dimforge/rapier3d-compat";
import { Server, type Socket } from "socket.io";
import {
  SERVER_PORT, SIMULATION,
  type ClientToServerEvents, type RoomState, type ServerToClientEvents,
} from "@car-sumo/shared";
import { createGameHandler } from "./http.js";
import { RoomManager, type GameRoom } from "./rooms.js";

await RAPIER.init();

const rooms = new RoomManager();
const host = process.env.HOST || "127.0.0.1";
const httpServer = createServer(createGameHandler(process.env.NODE_ENV === "production"));
const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, { serveClient: false });
type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents>;
const publishedStates = new WeakMap<GameRoom, RoomState>();

function publishRoom(room: GameRoom | undefined): void {
  if (!room?.playerCount) {
    return;
  }

  const state = room.state();
  const previous = publishedStates.get(room);
  publishedStates.set(room, state);
  const target = io.to(room.code);
  target.emit("room:state", state);

  if (state.mode !== "multiplayer") {
    return;
  }
  if (state.matchState === "COUNTDOWN" && state.countdown !== null &&
    (previous?.matchState !== "COUNTDOWN" || previous.countdown !== state.countdown)) {
    target.emit("match:countdown", room.code, state.round, state.countdown);
  } else if (state.matchState === "PLAYING" && previous?.matchState !== "PLAYING") {
    target.emit("match:started", room.code, state.round);
  } else if (state.matchState === "FINISHED" && state.result && previous?.matchState !== "FINISHED") {
    target.emit("match:ended", room.code, state.result);
  }
}

function enterRoom(socket: GameSocket, result: ReturnType<RoomManager["join"]>): void {
  if (!result.ok) {
    socket.emit("room:error", result.error);
    return;
  }

  if (result.previous) {
    void socket.leave(result.previous.code);
    publishRoom(result.previous);
  }
  void socket.join(result.room.code);
  publishRoom(result.room);
}

function lobbyAction(socket: GameSocket, action: (room: GameRoom) => string | undefined): void {
  const room = rooms.getRoom(socket.id);
  if (!room) {
    socket.emit("room:error", "Join a room first.");
    return;
  }
  const error = action(room);
  if (error) {
    socket.emit("room:error", error);
  } else {
    publishRoom(room);
  }
}

io.on("connection", (socket) => {
  console.log(`Client connected: ${socket.id}`);

  socket.on("bootstrap:ping", () => {
    socket.emit("bootstrap:pong");
  });

  socket.on("room:create", (mode, nickname, surface, carId) => {
    enterRoom(socket, rooms.create(socket.id, mode, nickname, surface, carId));
  });

  socket.on("room:join", (code, nickname) => {
    enterRoom(socket, rooms.join(socket.id, code, nickname));
  });

  socket.on("room:leave", () => {
    const room = rooms.leave(socket.id);
    if (room) {
      void socket.leave(room.code);
      publishRoom(room);
    }
    socket.emit("room:state", null);
  });

  socket.on("player:selectCar", (carId) => {
    lobbyAction(socket, (room) => room.selectCar(socket.id, carId));
  });

  socket.on("room:setSurface", (surface) => {
    lobbyAction(socket, (room) => room.setSurface(socket.id, surface));
  });

  socket.on("player:ready", (ready) => {
    lobbyAction(socket, (room) => room.setReady(socket.id, ready));
  });

  socket.on("match:start", () => {
    lobbyAction(socket, (room) => room.startMatch(socket.id, performance.now()));
  });

  socket.on("player:boost", () => {
    rooms.getRoom(socket.id)?.requestBoost(socket.id);
  });

  socket.on("player:input", (message) => {
    rooms.getRoom(socket.id)?.acceptInput(socket.id, message, performance.now());
  });

  socket.on("disconnect", () => {
    console.log(`Client disconnected: ${socket.id}`);
    publishRoom(rooms.leave(socket.id));
  });
});

const stepMs = 1000 / SIMULATION.tickRate;
const snapshotInterval = SIMULATION.tickRate / SIMULATION.snapshotRate;
let serverTick = 0;
let previousTime = performance.now();
let accumulator = 0;

const simulationTimer = setInterval(() => {
  const now = performance.now();
  accumulator += Math.min(now - previousTime, 250);
  previousTime = now;

  while (accumulator >= stepMs) {
    serverTick++;
    accumulator -= stepMs;

    for (const room of rooms.activeRooms) {
      const update = room.step(now);
      for (const impact of update.impacts) {
        io.to(room.code).emit("vehicle:impact", room.code, room.state().round, impact);
      }
      for (const id of update.eliminated) {
        io.to(room.code).emit("player:eliminated", room.code, id);
      }
      if (update.stateChanged) {
        publishRoom(room);
      }
      if (serverTick % snapshotInterval === 0) {
        io.to(room.code).volatile.emit("world:snapshot", room.snapshot(serverTick, Date.now()));
      }
    }
  }
}, stepMs);

httpServer.listen(SERVER_PORT, host, () => {
  console.log(`Game server listening at http://${host}:${SERVER_PORT}`);
});

let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  clearInterval(simulationTimer);
  void io.close().finally(() => rooms.dispose());
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
