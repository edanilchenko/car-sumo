import assert from "node:assert/strict";
import { test } from "node:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { MATCH, MAX_PLAYERS, NEUTRAL_INPUT, SIMULATION, VEHICLES } from "@car-sumo/shared";
import { RoomManager, type GameRoom } from "./rooms.js";

await RAPIER.init();

function readyAndStart(room: GameRoom, time: number): void {
  for (const player of room.state().players) {
    assert.equal(room.setReady(player.id, true), undefined);
  }
  assert.equal(room.startMatch(room.state().hostId!, time), undefined);
  room.step(time + MATCH.countdownSeconds * 1000);
}

test("players join by code, retain lobby members, and clean up on leave", () => {
  const manager = new RoomManager();
  try {
    const created = manager.create("first", "multiplayer");
    assert.ok(created.ok);
    const room = created.room;
    assert.match(room.code, /^[A-F0-9]{6}$/);
    const original = room.state().players[0];

    const joined = manager.join("second", room.code.toLowerCase());
    assert.ok(joined.ok);
    assert.equal(joined.room, room);
    assert.deepEqual(room.state().players[0], original);
    assert.equal(room.snapshot(0, 0).players.length, 0);
    assert.deepEqual(room.state().players.map((player) => player.carId), ["compact", "niva"]);
    assert.equal(room.state().hostId, "first");

    assert.ok(manager.join("second", room.code).ok);
    assert.equal(room.playerCount, 2);

    manager.leave("first");
    assert.equal(room.state().hostId, "second");
    assert.deepEqual(room.state().players.map((player) => player.id), ["second"]);
    manager.leave("second");
    assert.equal(Array.from(manager.activeRooms).length, 0);
    assert.equal(manager.join("third", room.code).ok, false);
  } finally {
    manager.dispose();
  }
});

test("practice rooms are private and failed joins preserve membership", () => {
  const manager = new RoomManager();
  try {
    const practice = manager.create("first", "practice");
    assert.ok(practice.ok);
    assert.equal(practice.room.snapshot(0, 0).players.length, 3);

    const multiplayer = manager.create("second", "multiplayer");
    assert.ok(multiplayer.ok);
    assert.equal(manager.join("second", practice.room.code).ok, false);
    assert.equal(manager.join("second", { code: multiplayer.room.code }).ok, false);
    assert.equal(manager.create("second", "invalid").ok, false);
    assert.equal(manager.getRoom("second"), multiplayer.room);

    const joined = manager.join("first", multiplayer.room.code);
    assert.ok(joined.ok);
    assert.equal(joined.previous, practice.room);
    assert.equal(Array.from(manager.activeRooms).length, 1);
    assert.equal(multiplayer.room.playerCount, 2);
  } finally {
    manager.dispose();
  }
});

test("rooms support eight players with distinct positions and colors", () => {
  const manager = new RoomManager();
  try {
    const created = manager.create("player-1", "multiplayer");
    assert.ok(created.ok);
    const room = created.room;

    for (let i = 2; i <= MAX_PLAYERS; i++) {
      assert.ok(manager.join(`player-${i}`, room.code).ok);
    }
    assert.equal(manager.join("extra", room.code).ok, false);
    readyAndStart(room, 0);
    const players = room.snapshot(0, 0).players;
    assert.equal(players.length, MAX_PLAYERS);
    assert.equal(new Set(players.map((p) => p.color)).size, MAX_PLAYERS);

    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        const a = players[i].position;
        const b = players[j].position;
        assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 5);
      }
    }
  } finally {
    manager.dispose();
  }
});

test("two independent inputs only affect their room and stale or foreign inputs fail", () => {
  const manager = new RoomManager();
  try {
    const first = manager.create("a", "multiplayer");
    const second = manager.create("c", "practice");
    assert.ok(first.ok && second.ok);
    const room = first.room;
    assert.ok(manager.join("b", room.code).ok);
    readyAndStart(room, 0);
    const initial = room.snapshot(0, 0).players;
    const other = second.room.snapshot(0, 0).players[0];

    assert.equal(room.acceptInput("c", { ...NEUTRAL_INPUT, throttle: 1 }, 0), false);
    assert.equal(room.acceptInput("a", { ...NEUTRAL_INPUT, throttle: NaN }, 0), false);
    for (let tick = 0; tick < 60; tick++) {
      const now = MATCH.countdownSeconds * 1000 + tick * 1000 / SIMULATION.tickRate;
      assert.ok(room.acceptInput("a", { ...NEUTRAL_INPUT, sequence: tick, throttle: 1 }, now));
      assert.ok(room.acceptInput("b", { ...NEUTRAL_INPUT, sequence: tick, throttle: 1 }, now));
      room.step(now);
      second.room.step(now);
    }

    const players = room.snapshot(60, 1000).players;
    assert.ok(players[0].position.z < initial[0].position.z - 2);
    assert.ok(players[1].position.z > initial[1].position.z + 2);
    const isolated = second.room.snapshot(60, 1000).players[0];
    assert.ok(Math.abs(isolated.position.z - other.position.z) < 0.01);
    assert.equal(room.acceptInput("a", { ...NEUTRAL_INPUT, sequence: 59, throttle: -1 }, 4000), false);
    const beforeTimeout = Math.abs(players[0].velocity.z);
    for (let tick = 90; tick < 120; tick++) {
      room.step(MATCH.countdownSeconds * 1000 + tick * 1000 / SIMULATION.tickRate);
    }
    assert.ok(Math.abs(room.snapshot(120, 2000).players[0].velocity.z) < beforeTimeout);
  } finally {
    manager.dispose();
  }
});

test("practice drivers pick any car and the other two classes become targets", () => {
  const manager = new RoomManager();
  try {
    assert.equal(manager.create("x", "practice", "", undefined, "tank").ok, false);
    const created = manager.create("a", "practice", "", "ice", "heavy");
    assert.ok(created.ok);
    const room = created.room;
    const cars = () => room.snapshot(0, 0).players.map(({ id, carId, color }) => ({ id, carId, color }));
    assert.equal(room.state().surface, "ice");
    assert.deepEqual(cars(), [
      { id: "a", carId: "heavy", color: VEHICLES.heavy.color },
      { id: "practice-compact", carId: "compact", color: VEHICLES.compact.color },
      { id: "practice-niva", carId: "niva", color: VEHICLES.niva.color },
    ]);

    let now = 0;
    for (let tick = 0; tick < 600 && room.state().players[0].alive; tick++) {
      now += 1000 / SIMULATION.tickRate;
      room.acceptInput("a", { ...NEUTRAL_INPUT, sequence: tick, throttle: 1 }, now);
      room.step(now);
    }
    assert.equal(room.state().players[0].alive, false);

    assert.equal(room.selectCar("a", "niva"), undefined);
    assert.equal(room.state().players[0].alive, true);
    assert.equal(room.state().players[0].carId, "niva");
    assert.equal(room.state().players[0].color, VEHICLES.niva.color);
    assert.deepEqual(cars().map(({ carId }) => carId), ["niva", "compact", "heavy"]);
    assert.ok(room.snapshot(0, 0).players.every((player) => player.alive));
    assert.equal(room.state().surface, "ice");
    assert.match(room.selectCar("a", "__proto__")!, /Invalid/);
    assert.match(room.setReady("a", true)!, /lobby/);

    const multiplayer = manager.create("b", "multiplayer", "", undefined, "heavy");
    assert.ok(multiplayer.ok);
    assert.equal(multiplayer.room.state().players[0].carId, "heavy");
  } finally {
    manager.dispose();
  }
});
