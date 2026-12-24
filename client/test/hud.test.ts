import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlayerSnapshot } from "@car-sumo/shared";
import { cameraTarget, cycleTarget, formatElapsed } from "../src/hud.ts";

function player(id: string, alive = true): PlayerSnapshot {
  return {
    id, alive, carId: "compact", color: 0xff8800,
    position: { x: 0, y: 1, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    boostTicks: 0,
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  };
}

test("spectator view follows living cars, cycles, and recovers from departure", () => {
  const players = [player("me"), player("a"), player("b"), player("c", false)];
  assert.equal(cameraTarget(players, "me", "b"), "me");
  const eliminated = [player("me", false), ...players.slice(1)];
  assert.equal(cameraTarget(eliminated, "me"), "a");
  assert.equal(cycleTarget(eliminated, "a", 1), "b");
  assert.equal(cycleTarget(eliminated, "a", -1), "b");
  assert.equal(cameraTarget(eliminated.filter((p) => p.id !== "b"), "me", "b"), "a");
  assert.equal(cameraTarget([player("me", false)], "me"), undefined);
});

test("round timer displays whole minutes and seconds", () => {
  assert.equal(formatElapsed(0), "00:00");
  assert.equal(formatElapsed(63999), "01:03");
  assert.equal(formatElapsed(3600000), "60:00");
});
