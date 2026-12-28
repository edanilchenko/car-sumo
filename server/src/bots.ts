import {
  ARENA, ARENA_SURFACES, NEUTRAL_INPUT, SIMULATION, type ArenaSurface, type PlayerSnapshot,
} from "@car-sumo/shared";

interface BotMemory {
  // Negative values count down the reversing maneuver after a standstill.
  stuckSteps: number;
}

export function driveBot(
  memory: BotMemory, car: PlayerSnapshot, cars: readonly PlayerSnapshot[], surface: ArenaSurface,
) {
  const { position, velocity, rotation } = car;
  let target: PlayerSnapshot | undefined;
  let distance = Infinity;
  for (const other of cars) {
    if (other.id === car.id) {
      continue;
    }
    const gap = Math.hypot(other.position.x - position.x, other.position.z - position.z);
    if (gap < distance) {
      distance = gap;
      target = other;
    }
  }
  if (!target) {
    return { input: NEUTRAL_INPUT, boost: false };
  }

  // Aim just ahead of a moving opponent. Shorten the lead at contact to keep pushing.
  const lead = Math.min(0.65, Math.max(0, distance - 4) / 20);
  const dx = target.position.x + target.velocity.x * lead - position.x;
  const dz = target.position.z + target.velocity.z * lead - position.z;
  const fx = -2 * rotation.y * rotation.w;
  const fz = 2 * rotation.y * rotation.y - 1;
  const speed = fx * velocity.x + fz * velocity.z;
  const handling = ARENA_SURFACES[surface];

  // Look farther ahead on slippery decks. Back away if the nose points off the edge.
  const horizon = 0.35 / handling.steering;
  const projectedRadius = Math.hypot(position.x + velocity.x * horizon, position.z + velocity.z * horizon);
  const facingOut = fx * position.x + fz * position.z > 0;
  const danger = projectedRadius > ARENA.radius - 1 && facingOut && speed > 2;

  // After a prolonged nose-to-nose standstill, make space for another run-up.
  if (memory.stuckSteps >= 0) {
    const blocked = distance < 5 && Math.hypot(velocity.x, velocity.z) < 1.5;
    memory.stuckSteps = blocked ? memory.stuckSteps + 1 : 0;
    if (memory.stuckSteps >= SIMULATION.inputRate) {
      memory.stuckSteps = -SIMULATION.inputRate;
    }
  }
  if (memory.stuckSteps < 0) {
    memory.stuckSteps++;
    if (facingOut || projectedRadius < ARENA.radius - 6) {
      return { input: { ...NEUTRAL_INPUT, throttle: -1, brake: 1, steering: 0.55 }, boost: false };
    }
  }
  if (danger) {
    return { input: { ...NEUTRAL_INPUT, throttle: -1, brake: 1 }, boost: false };
  }

  const ahead = dx * fx + dz * fz;
  const right = -dx * fz + dz * fx;
  const angle = Math.atan2(right, ahead);
  const steering = Math.max(-1, Math.min(1, angle * 1.8));
  const turning = Math.abs(angle) > 0.8;
  const brake = turning && speed > 7 * handling.steering;
  const boost = car.boostTicks === 0 && Math.abs(angle) < 0.24 && distance > 2 && distance < 15 &&
    projectedRadius < ARENA.radius * 0.65;
  return {
    input: { ...NEUTRAL_INPUT, throttle: turning ? 0.8 : 1, steering, brake: Number(brake) },
    boost,
  };
}
