import assert from "node:assert/strict";
import { test } from "node:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { ARENA, BOOST, NEUTRAL_INPUT, SIMULATION, VEHICLES, type InputState, type VehicleClass } from "@car-sumo/shared";
import { validateInput } from "./input.js";
import { ArenaWorld, spawnPosition } from "./physics.js";

await RAPIER.init();

test("the car accelerates, steers, and brakes on the arena", () => {
  const world = new ArenaWorld();
  const entries = [{ id: "driver", carId: "compact" }] as const;
  world.reset(entries);

  function step(ticks: number, input: Partial<InputState> = {}) {
    const inputs = new Map([["driver", { ...NEUTRAL_INPUT, ...input }]]);
    for (let index = 0; index < ticks; index++) {
      world.step(inputs);
    }
    return world.snapshots()[0];
  }

  const spawn = step(20);
  assert.ok(Math.abs(spawn.position.y - VEHICLES.compact.height / 2) < 0.05);

  const forward = step(90, { throttle: 1 });
  assert.ok(forward.position.z < ARENA.spawnRadius - 3);
  assert.ok(forward.velocity.z < -5);

  const turn = step(45, { throttle: 1, steering: 1 });
  assert.ok(turn.rotation.y < -0.2);
  assert.ok(turn.position.x > 0.5);

  const stopped = step(60, { handbrake: true });
  assert.ok(Math.hypot(stopped.velocity.x, stopped.velocity.z) <
    Math.hypot(turn.velocity.x, turn.velocity.z) * 0.3);

  world.reset(entries);
  step(20);
  const reverse = step(90, { throttle: -1, brake: 1 });
  assert.ok(reverse.position.z > ARENA.spawnRadius + 2);
  assert.ok(reverse.velocity.z > 3);
});

test("a boost accelerates once, then requires a full recharge before another tap", () => {
  const world = new ArenaWorld();
  try {
    const entries = [{ id: "driver", carId: "compact" }] as const;
    world.reset(entries);
    const idle = new Map<string, InputState>();
    world.requestBoost("driver");
    for (let i = 0; i < BOOST.durationTicks; i++) {
      world.step(idle);
      world.requestBoost("driver");
    }
    const burst = world.snapshots()[0];
    assert.ok(burst.velocity.z < -7);
    assert.equal(burst.boostTicks, BOOST.cooldownTicks + 1);
    world.step(idle);
    const cooling = world.snapshots()[0];
    assert.equal(cooling.boostTicks, BOOST.cooldownTicks);
    assert.ok(cooling.velocity.z > burst.velocity.z);

    for (let i = 0; i < BOOST.cooldownTicks; i++) {
      world.requestBoost("driver");
      world.step(idle);
    }
    const ready = world.snapshots()[0];
    assert.equal(ready.boostTicks, 0);
    world.requestBoost("driver");
    world.step(idle);
    assert.ok(world.snapshots()[0].velocity.z < ready.velocity.z - 0.2);

    world.reset(entries);
    assert.equal(world.snapshots()[0].boostTicks, 0);
  } finally {
    world.dispose();
  }
});

test("braking cancels boost and blocks activation on all chassis", () => {
  const world = new ArenaWorld();
  try {
    for (const carId of Object.keys(VEHICLES) as VehicleClass[]) {
      world.reset([{ id: "driver", carId }]);
      const brake = new Map([["driver", { ...NEUTRAL_INPUT, brake: 1, throttle: -1 }]]);
      world.requestBoost("driver");
      world.step(brake);
      assert.equal(world.snapshots()[0].boostTicks, 0);
      world.requestBoost("driver");
      world.step(new Map([["driver", { ...NEUTRAL_INPUT, throttle: 1 }]]));
      assert.ok(world.snapshots()[0].velocity.z < -0.1);
      world.step(new Map([["driver", { ...NEUTRAL_INPUT, handbrake: true }]]));
      assert.equal(world.snapshots()[0].boostTicks, BOOST.cooldownTicks);
    }
  } finally {
    world.dispose();
  }
});

test("spawn positions are spaced around the arena and face its center", () => {
  const positions = Array.from({ length: 8 }, (_, index) => spawnPosition(index, 8, "heavy"));
  for (const { position, rotation } of positions) {
    assert.ok(Math.abs(Math.hypot(position.x, position.z) - ARENA.spawnRadius) < 0.001);
    assert.ok(Math.abs(-2 * rotation.y * rotation.w + position.x / ARENA.spawnRadius) < 0.001);
    assert.ok(Math.abs(2 * rotation.y ** 2 - 1 + position.z / ARENA.spawnRadius) < 0.001);
  }
  for (let index = 0; index < positions.length; index++) {
    const a = positions[index].position;
    const b = positions[(index + 1) % positions.length].position;
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > VEHICLES.heavy.length);
  }
});

test("all three configurations accelerate and use their own dimensions", () => {
  for (const carId of Object.keys(VEHICLES) as VehicleClass[]) {
    const world = new ArenaWorld();
    world.reset([{ id: "driver", carId }]);
    const inputs = new Map([["driver", { ...NEUTRAL_INPUT, throttle: 1 }]]);
    for (let i = 0; i < 100; i++) {
      world.step(inputs);
    }
    const player = world.snapshots()[0];
    assert.equal(player.carId, carId);
    assert.ok(player.velocity.z < -4);
    assert.ok(Math.abs(player.position.y - VEHICLES[carId].height / 2) < 0.05);
  }
});

test("each vehicle class can push a target off the platform without falling", () => {
  const pairs = [
    ["compact", "niva"],
    ["compact", "heavy"],
    ["niva", "heavy"],
    ["heavy", "compact"],
  ] as const;

  for (const [driverClass, targetClass] of pairs) {
    const world = new ArenaWorld();
    const entries = [
      { id: "driver", carId: driverClass },
      { id: "target", carId: targetClass },
    ] as const;
    world.reset(entries);
    const forward = new Map([["driver", { ...NEUTRAL_INPUT, throttle: 1 }]]);
    const brake = new Map([["driver", { ...NEUTRAL_INPUT, handbrake: true }]]);
    const eliminated: string[] = [];
    let braking = false;
    let moved = false;

    for (let tick = 0; tick < 720; tick++) {
      const target = world.snapshots()[1];
      if (target.position.z < -ARENA.spawnRadius - 1) {
        moved = true;
      }
      if (target.position.z < -ARENA.radius) {
        braking = true;
      }
      eliminated.push(...world.step(braking ? brake : forward));
    }

    const [driver, target] = world.snapshots();
    assert.ok(moved, `${driverClass} should move ${targetClass} on contact`);
    assert.ok(driver.alive, `${driverClass} should remain on the arena`);
    assert.equal(target.alive, false);
    assert.ok(target.position.y < ARENA.eliminationY);
    assert.deepEqual(eliminated, ["target"]);
    assert.deepEqual(world.step(forward), []);
    assert.deepEqual(world.snapshots()[1], target);

    world.reset(entries);
    assert.ok(world.snapshots().every((player) => player.alive));
  }
});

test("tight turns keep each chassis on the deck all the way to the rim", () => {
  const world = new ArenaWorld();
  try {
    for (const carId of Object.keys(VEHICLES) as VehicleClass[]) {
      for (const steering of [-1, 1]) {
        world.reset([{ id: "driver", carId }]);
        const inputs = new Map([["driver", { ...NEUTRAL_INPUT, throttle: 1, steering }]]);
        // The old cylinder lost contact on the Niva after ~210 ticks at radius 20 m.
        for (let tick = 0; tick < SIMULATION.tickRate * 10; tick++) {
          world.step(inputs);
          const { position, alive } = world.snapshots()[0];
          const radius = Math.hypot(position.x, position.z);
          if (radius > ARENA.radius) {
            break;
          }
          assert.ok(alive && position.y >= VEHICLES[carId].height / 2 - 0.02,
            `${carId} sank at radius ${radius} on tick ${tick}, steering ${steering}`);
        }
      }
    }
  } finally {
    world.dispose();
  }
});

test("chassis overhang stays supported and falls clear on straight and diagonal exits", () => {
  const world = new ArenaWorld();
  const reverse = new Map([["driver", { ...NEUTRAL_INPUT, throttle: -1, brake: 1 }]]);
  try {
    for (const carId of Object.keys(VEHICLES) as VehicleClass[]) {
      const car = VEHICLES[carId];
      for (const slot of [0, 1]) {
        world.reset([]);
        world.spawn({ id: "driver", carId }, slot, 8);
        let overhanging = false;
        let falling = false;
        for (let tick = 0; tick < SIMULATION.tickRate * 6; tick++) {
          world.step(reverse);
          const { position, velocity } = world.snapshots()[0];
          const radius = Math.hypot(position.x, position.z);
          if (radius > ARENA.radius && radius < ARENA.radius + car.length / 2 - 0.1) {
            overhanging = true;
            assert.ok(position.y >= car.height / 2 - 0.02);
          }
          if (velocity.y < -0.1 && radius > ARENA.radius) {
            falling = true;
            assert.ok(radius < ARENA.radius + Math.hypot(car.width, car.length) / 2 + 0.3);
            break;
          }
        }
        assert.ok(overhanging && falling, `${carId} at slot ${slot} must drive over the edge and fall`);
      }
    }
  } finally {
    world.dispose();
  }
});

test("an unassisted fall eliminates the driver once", () => {
  const world = new ArenaWorld();
  world.reset([{ id: "driver", carId: "compact" }]);
  const forward = new Map([["driver", { ...NEUTRAL_INPUT, throttle: 1 }]]);
  const eliminated: string[] = [];
  for (let tick = 0; tick < 600; tick++) {
    eliminated.push(...world.step(forward));
  }
  const driver = world.snapshots()[0];
  assert.deepEqual(eliminated, ["driver"]);
  assert.equal(driver.alive, false);
  assert.ok(driver.position.y < ARENA.eliminationY);
});

test("input validation clamps finite controls and rejects malformed input", () => {
  assert.deepEqual(
    validateInput({ ...NEUTRAL_INPUT, sequence: 1, throttle: 9, steering: -5, brake: 3 }),
    { ...NEUTRAL_INPUT, sequence: 1, throttle: 1, steering: -1, brake: 1 },
  );

  for (const message of [
    null, {}, { ...NEUTRAL_INPUT, sequence: -1 },
    { ...NEUTRAL_INPUT, throttle: NaN },
    { ...NEUTRAL_INPUT, handbrake: "true" },
  ]) {
    assert.equal(validateInput(message), null);
  }
});


test("real vehicle contact produces an impact event and ground contact stays silent", () => {
  const world = new ArenaWorld();
  try {
    world.reset([{ id: "driver", carId: "compact" }, { id: "target", carId: "niva" }]);
    for (let tick = 0; tick < 20; tick++) {
      world.step(new Map());
      assert.deepEqual(world.drainImpacts(), []);
    }

    const forward = new Map([["driver", { ...NEUTRAL_INPUT, throttle: 1 }]]);
    const impacts = [];
    for (let tick = 0; tick < 240; tick++) {
      world.step(forward);
      impacts.push(...world.drainImpacts());
      assert.deepEqual(world.drainImpacts(), []);
    }
    assert.ok(impacts.length > 0);
    assert.deepEqual(impacts[0].players.slice().sort(), ["driver", "target"]);
    assert.ok(impacts[0].speed > 1.5);
    assert.ok(Number.isFinite(impacts[0].position.x));
  } finally {
    world.dispose();
  }
});
