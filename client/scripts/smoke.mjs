import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { io } from "socket.io-client";

const url = new URL(process.argv[2] ?? "http://127.0.0.1:3001").origin;

function waitFor(socket, event, accept = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onMessage);
      reject(new Error(`Timed out waiting for ${event}`));
    }, 12000);
    function onMessage(...args) {
      if (accept(...args)) {
        clearTimeout(timer);
        socket.off(event, onMessage);
        resolve(args[0]);
      }
    }
    socket.on(event, onMessage);
  });
}

async function command(socket, name, args, accept) {
  const response = waitFor(socket, "room:state", accept);
  socket.emit(name, ...args);
  return response;
}

const page = await fetch(url, { signal: AbortSignal.timeout(10000) });
assert.equal(page.status, 200);
const html = await page.text();
assert.match(html, /<title>Car Sumo Arena<\/title>/);
const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
assert.ok(script, "Expected the production client");
const js = await fetch(new URL(script, url), { signal: AbortSignal.timeout(10000) });
assert.ok(js.ok);
const models = new Set((await js.text()).match(/\/assets\/[\w-]+\.glb/g));
assert.equal(models.size, 3);
for (const model of models) {
  const response = await fetch(new URL(model, url), { signal: AbortSignal.timeout(10000) });
  assert.ok(response.ok);
  assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 4).toString(), "glTF");
}

const [host, guest] = ["websocket", "polling"].map((transport) =>
  io(url, { transports: [transport], reconnection: false, autoConnect: false, forceNew: true }),
);
try {
  await Promise.all([host, guest].map(async (socket) => {
    const pong = waitFor(socket, "bootstrap:pong");
    socket.once("connect", () => socket.emit("bootstrap:ping"));
    socket.connect();
    await pong;
  }));
  const room = await command(host, "room:create", ["multiplayer", "Smoke A"], (s) => s?.matchState === "LOBBY");
  const joined = await command(guest, "room:join", [room.code, "Smoke B"], (s) => s?.players.length === 2);
  assert.equal(joined.code, room.code);
  await command(host, "player:ready", [true], (s) => s?.players.find((p) => p.id === host.id)?.ready);
  await command(guest, "player:ready", [true], (s) => s?.players.every((p) => p.ready));
  const playing = (s) => s.roomCode === room.code && s.matchState === "PLAYING" && s.players.length === 2;
  const initial = waitFor(host, "world:snapshot", playing);
  host.emit("match:start");
  const start = await initial;
  for (let sequence = 0; sequence < 20; sequence++) {
    for (const socket of [host, guest]) {
      socket.emit("player:input", { sequence, throttle: 1, steering: 0, brake: 0, handbrake: false });
    }
    await delay(50);
  }
  for (const socket of [host, guest]) {
    const frame = await waitFor(socket, "world:snapshot", playing);
    for (const player of start.players) {
      const moved = frame.players.find((p) => p.id === player.id);
      assert.ok(moved?.alive && Math.abs(moved.position.z - player.position.z) > 1);
    }
  }
  console.log(`PASS ${url}: HTML, JS, 3 GLBs, WebSocket, polling, two players moving in the same match.`);
} finally {
  host.disconnect();
  guest.disconnect();
}
