import assert from "node:assert/strict";
import { test } from "node:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { MATCH, NEUTRAL_INPUT, SIMULATION } from "@car-sumo/shared";
import { RoomManager } from "./rooms.js";

await RAPIER.init();

test("solo has one private driver, three opponents and no ready gate", () => {
  const manager = new RoomManager();
  try {
    const result = manager.create("driver", "solo", "Sam", "ice", "heavy");
    assert.ok(result.ok);
    const { room } = result;
    assert.equal(room.playerCount, 1);
    assert.equal(room.state().hostId, "driver");
    assert.equal(manager.join("other", room.code).ok, false);
    const [driver, ...bots] = room.state().players;
    assert.equal(driver.carId, "heavy");
    assert.equal(room.state().surface, "ice");
    assert.deepEqual(bots.map((bot) => bot.carId), ["compact", "niva", "heavy"]);
    assert.equal(new Set(room.state().players.map((p) => p.color)).size, 4);
    assert.equal(room.selectCar("driver", "niva"), undefined);
    assert.equal(room.setSurface("driver", "wet"), undefined);
    assert.equal(room.startMatch("driver", 0), undefined);
    assert.ok(room.selectCar("driver", "compact"));
    assert.ok(room.setSurface("driver", "rubber"));
    const start = room.snapshot(0, 0).players;
    room.step(1000);
    assert.deepEqual(room.snapshot(1, 1000).players, start);
    const now = MATCH.countdownSeconds * 1000;
    room.step(now);
    assert.equal(room.acceptInput(bots[0].id, NEUTRAL_INPUT, now), false);
    for (let i = 0; i < SIMULATION.tickRate; i++) {
      room.step(now + i * 1000 / SIMULATION.tickRate);
    }
    const [me, ...moving] = room.snapshot(60, now + 1000).players;
    assert.ok(Math.abs(me.velocity.z) < 0.1);
    assert.ok(moving.every((car) => Math.hypot(car.velocity.x, car.velocity.z) > 1));
    manager.leave("driver");
    assert.equal(Array.from(manager.activeRooms).length, 0);
  } finally {
    manager.dispose();
  }
});

test("bots collide in solo, driver elimination ends the round and replay resets all four cars", () => {
  const manager = new RoomManager();
  try {
    const result = manager.create("driver", "solo", "Sam", "concrete");
    assert.ok(result.ok);
    const { room } = result;
    assert.equal(room.startMatch("driver", 0), undefined);
    let now = MATCH.countdownSeconds * 1000;
    room.step(now);
    let collision = false;
    for (let i = 0; i < SIMULATION.tickRate * 12; i++) {
      now += 1000 / SIMULATION.tickRate;
      room.acceptInput("driver", { ...NEUTRAL_INPUT, sequence: i, throttle: -1, brake: 1 }, now);
      const update = room.step(now);
      if (update.impacts.some((impact) => !impact.players.includes("driver"))) {
        collision = true;
      }
      if (update.eliminated.includes("driver")) {
        break;
      }
    }
    assert.ok(collision);
    assert.equal(room.state().matchState, "FINISHED");
    assert.equal(room.state().players[0].alive, false);
    assert.ok(room.state().result);
    now += MATCH.resultDurationMs;
    room.step(now);
    assert.equal(room.state().matchState, "LOBBY");
    assert.equal(room.startMatch("driver", now), undefined);
    assert.equal(room.state().round, 2);
    assert.equal(room.state().result, null);
    assert.equal(room.snapshot(0, now).players.filter((p) => p.alive && !p.boostTicks).length, 4);
  } finally {
    manager.dispose();
  }
});
