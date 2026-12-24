import type { InputState } from "@car-sumo/shared";

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function validateInput(value: unknown): InputState | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }

  const { sequence, throttle, steering, brake, handbrake } = value as Record<string, unknown>;

  if (
    !isFiniteNumber(sequence) ||
    !Number.isSafeInteger(sequence) ||
    sequence < 0 ||
    !isFiniteNumber(throttle) ||
    !isFiniteNumber(steering) ||
    !isFiniteNumber(brake) ||
    typeof handbrake !== "boolean"
  ) {
    return null;
  }

  return {
    sequence,
    throttle: clamp(throttle, -1, 1),
    steering: clamp(steering, -1, 1),
    brake: clamp(brake, 0, 1),
    handbrake,
  };
}
