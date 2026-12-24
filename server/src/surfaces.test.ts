import assert from "node:assert/strict";
import { test } from "node:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { ARENA_SURFACES, MATCH, NEUTRAL_INPUT, type ArenaSurface, type InputState } from "@car-sumo/shared";
import { ArenaWorld } from "./physics.js";
import { RoomManager } from "./rooms.js";

await RAPIER.init();

function drive(surface: ArenaSurface) {
  const world = new ArenaWorld();
  try {
    world.reset([{ id: "driver", carId: "niva" }], surface);
    const run = (ticks: number, input: Partial<InputState>) => {
      const inputs = new Map([["driver", { ...NEUTRAL_INPUT, ...input }]]);
      for (let tick = 0; tick < ticks; tick++) {
        world.step(inputs);
      }
      return world.snapshots()[0];
    };

    run(20, {});
    const launched = run(150, { throttle: 1 });
    const speed = -launched.velocity.z;
    const turning = run(90, { throttle: 1, steering: 1 });
    // Sideways speed relative to the chassis heading shows how much the car slides.
    const { y, w } = turning.rotation;
    const right = { x: 1 - 2 * y * y, z: -2 * y * w };
    const slide = Math.abs(turning.velocity.x * right.x + turning.velocity.z * right.z) /
      Math.hypot(turning.velocity.x, turning.velocity.z);

    world.reset([{ id: "driver", carId: "niva" }]);
    run(20, {});
    run(150, { throttle: 1 });
    const { position: brakeStart, velocity: brakeVelocity } = world.snapshots()[0];
    let ticks = 0;
    while (ticks < 600 && world.snapshots()[0].velocity.z < -0.3) {
      run(1, { brake: 1 });
      ticks++;
    }
    const stopping = brakeStart.z - world.snapshots()[0].position.z;
    // Average deceleration is independent of the speed reached before braking.
    const deceleration = brakeVelocity.z ** 2 / (2 * stopping);
    return { speed, slide, deceleration };
  } finally {
    world.dispose();
  }
}

test("slipperier surfaces slow acceleration, increase sliding and lengthen braking", () => {
  const order: ArenaSurface[] = ["rubber", "concrete", "wet", "ice"];
  assert.deepEqual(Object.keys(ARENA_SURFACES).sort(), [...order].sort());
  const results = order.map(drive);
  for (let index = 1; index < results.length; index++) {
    const grippier = results[index - 1];
    const slippery = results[index];
    assert.ok(slippery.speed <= grippier.speed + 0.01, `${order[index]} accelerates no faster`);
    assert.ok(slippery.slide > grippier.slide, `${order[index]} slides more than ${order[index - 1]}`);
    assert.ok(slippery.deceleration < grippier.deceleration, `${order[index]} brakes weaker than ${order[index - 1]}`);
  }
  const [, concrete, , ice] = results;
  assert.ok(ice.deceleration < concrete.deceleration / 2);
  assert.ok(ice.slide > concrete.slide * 2.5);
});

test("the host chooses a lobby surface that is kept for every round", () => {
  const manager = new RoomManager();
  try {
    assert.equal(manager.create("x", "multiplayer", "", "lava").ok, false);
    const created = manager.create("a", "multiplayer", "Alice", "wet");
    assert.ok(created.ok);
    const room = created.room;
    assert.equal(room.state().surface, "wet");
    assert.ok(manager.join("b", room.code, "Bob").ok);

    assert.match(room.setSurface("b", "ice")!, /host/);
    assert.match(room.setSurface("a", "__proto__")!, /Invalid/);
    assert.match(room.setSurface("a", 3)!, /Invalid/);
    assert.equal(room.setReady("a", true), undefined);
    assert.equal(room.setReady("b", true), undefined);
    assert.equal(room.setSurface("a", "wet"), undefined);
    assert.ok(room.state().players.every((player) => player.ready));
    assert.equal(room.setSurface("a", "ice"), undefined);
    assert.equal(room.state().surface, "ice");
    assert.ok(room.state().players.every((player) => !player.ready));

    assert.equal(room.setReady("a", true), undefined);
    assert.equal(room.setReady("b", true), undefined);
    assert.equal(room.startMatch("a", 0), undefined);
    assert.match(room.setSurface("a", "rubber")!, /lobby/);
    room.step(MATCH.countdownSeconds * 1000);
    assert.equal(room.state().surface, "ice");
    manager.leave("b", 4000);
    room.step(4000 + MATCH.resultDurationMs);
    assert.equal(room.state().matchState, "LOBBY");
    assert.equal(room.state().surface, "ice");
  } finally {
    manager.dispose();
  }
});

test("changing the practice surface restarts practice on the new deck", () => {
  const manager = new RoomManager();
  try {
    const created = manager.create("a", "practice", "", "rubber");
    assert.ok(created.ok);
    const room = created.room;
    assert.equal(room.state().surface, "rubber");
    const spawned = room.snapshot(0, 0).players;

    let now = 0;
    for (let tick = 0; tick < 600 && room.state().players[0].alive; tick++) {
      now += 1000 / 60;
      room.acceptInput("a", { ...NEUTRAL_INPUT, sequence: tick, throttle: 1 }, now);
      room.step(now);
    }
    assert.equal(room.state().players[0].alive, false);

    assert.equal(room.setSurface("a", "ice"), undefined);
    assert.equal(room.state().surface, "ice");
    assert.equal(room.state().players[0].alive, true);
    assert.deepEqual(room.snapshot(0, 0).players, spawned);
    assert.equal(room.snapshot(0, 0).elapsedMs, 0);
    assert.match(room.setSurface("a", "mud")!, /Invalid/);
  } finally {
    manager.dispose();
  }
});
