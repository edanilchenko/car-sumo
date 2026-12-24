import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlayerSnapshot, WorldSnapshot } from "@car-sumo/shared";
import { SnapshotBuffer } from "../src/interpolation.ts";

function player(id: string, x: number, alive = true): PlayerSnapshot {
  return {
    id, carId: "compact", color: 0xf48135, alive,
    position: { x, y: 1, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    velocity: { x: 0, y: 0, z: 0 },
    boostTicks: 0,
  };
}

function frame(tick: number, players: PlayerSnapshot[], roomCode = "ABCDEF", round = 1): WorldSnapshot {
  return { roomCode, round, elapsedMs: 0, serverTick: tick, timestamp: tick * 1000 / 60, matchState: "PLAYING", players };
}

test("interpolates position and normalized shortest-path rotation between snapshots", () => {
  const buffer = new SnapshotBuffer();
  const start = player("a", 0);
  const end = { ...player("a", 10), rotation: { x: 0, y: 1, z: 0, w: 0 } };
  buffer.push(frame(0, [start]), 0);
  buffer.push(frame(3, [end]), 50);

  const halfway = buffer.sample(125)[0];
  assert.equal(halfway.position.x, 5);
  assert.ok(Math.abs(halfway.rotation.y - Math.SQRT1_2) < 0.0001);
  assert.ok(Math.abs(halfway.rotation.w - Math.SQRT1_2) < 0.0001);
  assert.equal(buffer.sample(200)[0].position.x, 10);
});

test("ignores old ticks, removes departed players, and clears room changes", () => {
  const buffer = new SnapshotBuffer();
  buffer.push(frame(3, [player("a", 0), player("b", 2)]), 0);
  buffer.push(frame(6, [player("a", 5, false), player("c", 10)]), 50);
  buffer.push(frame(3, [player("a", 99), player("b", 2)]), 60);
  const latest = buffer.sample(125);
  assert.deepEqual(latest.map((p) => p.id), ["a", "c"]);
  assert.equal(latest[0].alive, false);
  assert.equal(latest[1].position.x, 10);

  buffer.push(frame(0, [player("other", 20)], "FEDCBA"), 80);
  assert.deepEqual(buffer.sample(100).map((p) => p.id), ["other"]);
  buffer.clear();
  assert.deepEqual(buffer.sample(100), []);
});


test("a new round never interpolates from the previous round", () => {
  const buffer = new SnapshotBuffer();
  buffer.push(frame(3, [player("a", 20)]), 0);
  buffer.push(frame(6, [player("a", 25)]), 50);
  buffer.push(frame(9, [player("a", -10)], "ABCDEF", 2), 75);
  buffer.push(frame(6, [player("a", 99)], "ABCDEF", 1), 80);
  assert.equal(buffer.sample(100)[0].position.x, -10);
});
