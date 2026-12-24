import type { PlayerSnapshot } from "@car-sumo/shared";

export function cameraTarget(players: PlayerSnapshot[], localId: string | undefined, previous?: string): string | undefined {
  const living = players.filter((player) => player.alive);
  if (living.some((player) => player.id === localId)) {
    return localId;
  }
  return living.find((player) => player.id === previous)?.id ?? living[0]?.id;
}

export function cycleTarget(players: PlayerSnapshot[], previous: string | undefined, direction: number): string | undefined {
  const living = players.filter((player) => player.alive);
  const index = living.findIndex((player) => player.id === previous);
  if (!living.length) {
    return undefined;
  }
  return living[(index < 0 ? 0 : (index + direction + living.length) % living.length)].id;
}

export function formatElapsed(elapsedMs: number): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  return `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}
