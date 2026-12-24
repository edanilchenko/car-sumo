import assert from "node:assert/strict";
import { test } from "node:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { MATCH, NEUTRAL_INPUT, SIMULATION } from "@car-sumo/shared";
import { RoomManager, type GameRoom } from "./rooms.js";

await RAPIER.init();

function readyAndStart(room: GameRoom, now: number): void {
  const state = room.state();
  for (const player of state.players) {
    assert.equal(room.setReady(player.id, true), undefined);
  }
  assert.equal(room.startMatch(state.hostId!, now), undefined);
  room.step(now + MATCH.countdownSeconds * 1000);
  assert.equal(room.state().matchState, "PLAYING");
}

test("host start validates lobby state, vehicle selection, readiness, and frozen countdown", () => {
  const manager = new RoomManager();
  try {
    const created = manager.create("a", "multiplayer", "Alice");
    assert.ok(created.ok);
    const room = created.room;
    assert.equal(room.state().matchState, "LOBBY");
    assert.match(room.startMatch("a", 0)!, /two players/);
    assert.ok(manager.join("b", room.code, "Bob").ok);
    assert.deepEqual(room.state().players.map((player) => player.name), ["Alice", "Bob"]);
    assert.match(room.startMatch("b", 0)!, /host/);
    assert.match(room.startMatch("a", 0)!, /ready/);
    assert.match(room.selectCar("a", "__proto__")!, /Invalid/);
    assert.match(room.setReady("a", "true")!, /Invalid/);
    assert.equal(room.setReady("a", true), undefined);
    assert.equal(room.selectCar("a", "heavy"), undefined);
    assert.equal(room.state().players[0].ready, false);
    assert.equal(room.setReady("a", true), undefined);
    assert.equal(room.setReady("b", true), undefined);

    assert.equal(room.startMatch("a", 1000), undefined);
    assert.equal(room.state().countdown, 3);
    assert.equal(room.state().round, 1);
    const spawned = room.snapshot(0, 0).players;
    assert.equal(spawned[0].carId, "heavy");
    assert.equal(room.acceptInput("a", { ...NEUTRAL_INPUT, throttle: 1 }, 1100), false);
    assert.equal(manager.join("late", room.code).ok, false);
    assert.match(room.selectCar("a", "compact")!, /lobby/);
    assert.match(room.setReady("a", false)!, /lobby/);
    room.step(2000);
    assert.equal(room.state().countdown, 2);
    room.step(3000);
    assert.equal(room.state().countdown, 1);
    assert.deepEqual(room.snapshot(50, 3000).players, spawned);
    assert.equal(room.snapshot(50, 3000).elapsedMs, 0);
    room.step(4000);
    assert.equal(room.state().matchState, "PLAYING");
    assert.equal(room.state().countdown, null);
    assert.equal(room.acceptInput("a", { ...NEUTRAL_INPUT, throttle: 1 }, 4000), true);
  } finally {
    manager.dispose();
  }
});

test("physical elimination finishes a round, returns to the lobby, and supports a second round", () => {
  const manager = new RoomManager();
  try {
    const created = manager.create("a", "multiplayer", "Alice");
    assert.ok(created.ok);
    const room = created.room;
    assert.ok(manager.join("b", room.code, "Bob").ok);

    let now = 0;
    let sequence = 0;
    for (const [loser, winner, winnerName] of [["a", "b", "Bob"], ["b", "a", "Alice"]]) {
      readyAndStart(room, now);
      now += MATCH.countdownSeconds * 1000;
      const eliminated: string[] = [];
      for (let tick = 0; tick < 600 && room.state().matchState === "PLAYING"; tick++) {
        now += 1000 / SIMULATION.tickRate;
        room.acceptInput(loser, { ...NEUTRAL_INPUT, sequence: sequence++, throttle: -1, brake: 1 }, now);
        eliminated.push(...room.step(now).eliminated);
      }

      assert.deepEqual(eliminated, [loser]);
      const ended = room.state();
      assert.equal(ended.matchState, "FINISHED");
      assert.equal(ended.result?.winnerId, winner);
      assert.equal(ended.result?.winnerName, winnerName);
      assert.equal(room.acceptInput(winner, { ...NEUTRAL_INPUT, sequence: sequence++, throttle: 1 }, now), false);
      const elapsed = room.snapshot(1, 0).elapsedMs;
      assert.ok(elapsed > 0);
      const frozen = room.snapshot(1, 0).players;
      room.step(now + MATCH.resultDurationMs - 1);
      assert.deepEqual(room.snapshot(2, 0).players, frozen);
      assert.equal(room.snapshot(2, 0).elapsedMs, elapsed);
      assert.equal(room.state().matchState, "FINISHED");
      now += MATCH.resultDurationMs;
      room.step(now);
      assert.equal(room.state().matchState, "LOBBY");
      assert.ok(room.state().players.every((player) => !player.ready && !player.alive));
      assert.equal(room.snapshot(3, 0).players.length, 0);
      assert.equal(room.snapshot(3, 0).elapsedMs, 0);
      assert.equal(room.state().result, null);
    }

    assert.equal(room.state().round, 2);
    assert.deepEqual(room.state().players.map((player) => player.name), ["Alice", "Bob"]);
  } finally {
    manager.dispose();
  }
});

test("disconnect cancels a countdown, transfers host, and resolves an active round", () => {
  const manager = new RoomManager();
  try {
    const created = manager.create("a", "multiplayer");
    assert.ok(created.ok);
    const room = created.room;
    assert.ok(manager.join("b", room.code).ok);
    assert.equal(room.setReady("a", true), undefined);
    assert.equal(room.setReady("b", true), undefined);
    assert.equal(room.startMatch("a", 0), undefined);
    manager.leave("a", 1000);
    assert.equal(room.state().matchState, "LOBBY");
    assert.equal(room.state().hostId, "b");
    assert.equal(room.state().players[0].ready, false);

    assert.ok(manager.join("c", room.code).ok);
    readyAndStart(room, 2000);
    manager.leave("c", 5100);
    assert.equal(room.state().matchState, "FINISHED");
    assert.equal(room.state().result?.winnerId, "b");
    room.step(5100 + MATCH.resultDurationMs);
    assert.equal(room.state().matchState, "LOBBY");
    assert.ok(manager.join("d", room.code).ok);
  } finally {
    manager.dispose();
  }
});

test("simultaneous physical eliminations produce a draw", () => {
  const manager = new RoomManager();
  try {
    const created = manager.create("a", "multiplayer");
    assert.ok(created.ok);
    const room = created.room;
    assert.ok(manager.join("b", room.code).ok);
    assert.equal(room.selectCar("b", "compact"), undefined);
    readyAndStart(room, 0);
    const eliminated: string[] = [];
    for (let tick = 0; tick < 600 && room.state().matchState === "PLAYING"; tick++) {
      const now = 3000 + tick * 1000 / SIMULATION.tickRate;
      for (const id of ["a", "b"]) {
        room.acceptInput(id, { ...NEUTRAL_INPUT, sequence: tick, throttle: -1, brake: 1 }, now);
      }
      eliminated.push(...room.step(now).eliminated);
    }
    assert.deepEqual(eliminated.sort(), ["a", "b"]);
    assert.equal(room.state().matchState, "FINISHED");
    assert.equal(room.state().result?.winnerId, null);
    assert.equal(room.state().result?.winnerName, null);
  } finally {
    manager.dispose();
  }
});
