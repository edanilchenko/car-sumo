import { Quaternion } from "three";
import {
  SIMULATION, type PlayerSnapshot, type WorldSnapshot,
} from "@car-sumo/shared";

interface Frame {
  snapshot: WorldSnapshot;
  receivedAt: number;
}

export class SnapshotBuffer {
  private frames: Frame[] = [];

  clear(): void {
    this.frames = [];
  }

  push(snapshot: WorldSnapshot, receivedAt: number): void {
    const last = this.frames.at(-1);
    if (last?.snapshot.roomCode === snapshot.roomCode) {
      if (snapshot.serverTick <= last.snapshot.serverTick || snapshot.round < last.snapshot.round) {
        return;
      }
      if (last.snapshot.round !== snapshot.round) {
        this.clear();
      }
    } else {
      this.clear();
    }

    this.frames.push({ snapshot, receivedAt });
    if (this.frames.length > 32) {
      this.frames.shift();
    }
  }

  sample(now: number): PlayerSnapshot[] {
    const latest = this.frames.at(-1);
    if (!latest) {
      return [];
    }

    const renderAt = now - SIMULATION.interpolationDelayMs;
    while (this.frames.length > 2 && this.frames[1].receivedAt <= renderAt) {
      this.frames.shift();
    }

    const before = this.frames[0];
    const after = this.frames[1];
    if (!after || before.receivedAt === after.receivedAt || renderAt >= latest.receivedAt) {
      return latest.snapshot.players;
    }

    const alpha = Math.max(0, Math.min(1,
      (renderAt - before.receivedAt) / (after.receivedAt - before.receivedAt),
    ));

    // Latest presence and elimination information is authoritative immediately.
    return latest.snapshot.players.map((player) => {
      const a = before.snapshot.players.find((entry) => entry.id === player.id);
      const b = after.snapshot.players.find((entry) => entry.id === player.id);
      if (!player.alive || !a?.alive || !b?.alive) {
        return player;
      }

      const rotation = new Quaternion(a.rotation.x, a.rotation.y, a.rotation.z, a.rotation.w)
        .slerp(new Quaternion(b.rotation.x, b.rotation.y, b.rotation.z, b.rotation.w), alpha);

      return {
        ...player,
        position: {
          x: a.position.x + (b.position.x - a.position.x) * alpha,
          y: a.position.y + (b.position.y - a.position.y) * alpha,
          z: a.position.z + (b.position.z - a.position.z) * alpha,
        },
        rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w },
      };
    });
  }
}
