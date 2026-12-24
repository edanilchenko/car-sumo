import RAPIER from "@dimforge/rapier3d-compat";
import {
  ARENA, NEUTRAL_INPUT, SIMULATION, VEHICLE_PHYSICS, VEHICLES,
  type InputState, type PlayerSnapshot, type Rotation, type Vector3, type VehicleClass, type VehicleImpact,
} from "@car-sumo/shared";

interface VehicleEntry {
  id: string;
  carId: VehicleClass;
  color?: number;
}

interface Spawn {
  position: Vector3;
  rotation: Rotation;
}

type ActiveVehicle = VehicleEntry & { color: number; body: RAPIER.RigidBody; collider: RAPIER.Collider };
type Vehicle = ActiveVehicle | { snapshot: PlayerSnapshot };

export function spawnPosition(index: number, count: number, carId: VehicleClass): Spawn {
  const angle = index * Math.PI * 2 / count;
  return {
    position: {
      x: Math.sin(angle) * ARENA.spawnRadius,
      y: VEHICLES[carId].height / 2 + 0.05,
      z: Math.cos(angle) * ARENA.spawnRadius,
    },
    rotation: { x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) },
  };
}

export class ArenaWorld {
  private readonly world: RAPIER.World;
  private readonly arena: RAPIER.Collider;
  private readonly vehicles = new Map<string, Vehicle>();
  private readonly eventQueue = new RAPIER.EventQueue(true);
  private readonly colliderVehicles = new Map<number, ActiveVehicle>();
  private impacts: VehicleImpact[] = [];

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = 1 / SIMULATION.tickRate;

    this.arena = this.world.createCollider(
      RAPIER.ColliderDesc.cylinder(ARENA.height / 2, ARENA.radius)
        .setTranslation(0, -ARENA.height / 2, 0)
        .setFriction(ARENA.surfaceFriction),
    );
  }

  reset(entries: readonly VehicleEntry[]): void {
    for (const id of this.vehicles.keys()) {
      this.remove(id);
    }

    this.impacts = [];
    entries.forEach((entry, index) => this.spawn(entry, index, entries.length));
  }

  spawn(entry: VehicleEntry, slot: number, count: number): void {
    if (this.vehicles.has(entry.id)) {
      throw new Error("Vehicle already exists");
    }

    const config = VEHICLES[entry.carId];
    const { position, rotation } = spawnPosition(slot, count, entry.carId);
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(position.x, position.y, position.z)
        .setRotation(rotation)
        .setLinearDamping(VEHICLE_PHYSICS.linearDamping)
        .setAngularDamping(VEHICLE_PHYSICS.angularDamping)
        .enabledRotations(false, true, false)
        .setCanSleep(false)
        .setCcdEnabled(true),
    );

    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(config.width / 2, config.height / 2, config.length / 2)
        .setMass(config.mass)
        .setFriction(ARENA.surfaceFriction)
        .setRestitution(VEHICLE_PHYSICS.restitution)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      body,
    );

    const vehicle = { ...entry, color: entry.color ?? config.color, body, collider };
    this.vehicles.set(entry.id, vehicle);
    this.colliderVehicles.set(collider.handle, vehicle);
  }

  remove(id: string): void {
    const vehicle = this.vehicles.get(id);
    if (vehicle && "body" in vehicle) {
      this.colliderVehicles.delete(vehicle.collider.handle);
      this.world.removeRigidBody(vehicle.body);
    }
    this.vehicles.delete(id);
  }

  dispose(): void {
    this.vehicles.clear();
    this.colliderVehicles.clear();
    this.eventQueue.free();
    this.world.free();
  }

  step(inputs: ReadonlyMap<string, InputState>): string[] {
    this.impacts = [];
    const velocities = new Map<number, Vector3>();
    for (const vehicle of this.vehicles.values()) {
      if (!("body" in vehicle)) {
        continue;
      }

      const { body, carId, id } = vehicle;
      velocities.set(vehicle.collider.handle, body.linvel());
      body.resetForces(true);
      body.resetTorques(true);

      const ray = new RAPIER.Ray(body.translation(), { x: 0, y: -1, z: 0 });
      const contact = this.world.castRay(
        ray, VEHICLES[carId].height / 2 + VEHICLE_PHYSICS.groundTolerance, true,
        undefined, undefined, undefined, body,
        (collider) => collider.handle === this.arena.handle,
      );

      if (contact) {
        this.applyControls(vehicle, inputs.get(id) ?? NEUTRAL_INPUT);
      }
    }

    this.world.step(this.eventQueue);
    this.eventQueue.drainCollisionEvents((first, second, started) => {
      const a = this.colliderVehicles.get(first);
      const b = this.colliderVehicles.get(second);
      const va = velocities.get(first);
      const vb = velocities.get(second);
      if (!started || !a || !b || !va || !vb) {
        return;
      }
      const speed = Math.hypot(va.x - vb.x, va.z - vb.z);
      if (speed < VEHICLE_PHYSICS.impactMinSpeed) {
        return;
      }
      const pa = a.body.translation();
      const pb = b.body.translation();
      this.impacts.push({
        players: [a.id, b.id], speed,
        position: { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2, z: (pa.z + pb.z) / 2 },
      });
    });

    const eliminated: string[] = [];
    for (const [id, vehicle] of this.vehicles) {
      if ("body" in vehicle && vehicle.body.translation().y < ARENA.eliminationY) {
        const snapshot = this.vehicleSnapshot(vehicle, false);
        this.colliderVehicles.delete(vehicle.collider.handle);
        this.world.removeRigidBody(vehicle.body);
        this.vehicles.set(id, { snapshot });
        eliminated.push(id);
      }
    }
    return eliminated;
  }

  drainImpacts(): VehicleImpact[] {
    const impacts = this.impacts;
    this.impacts = [];
    return impacts;
  }

  snapshots(): PlayerSnapshot[] {
    return Array.from(this.vehicles.values(), (vehicle) =>
      "body" in vehicle ? this.vehicleSnapshot(vehicle, true) : vehicle.snapshot,
    );
  }

  private vehicleSnapshot(vehicle: ActiveVehicle, alive: boolean): PlayerSnapshot {
    const { id, carId, color, body } = vehicle;
    const { x, y, z } = body.translation();
    const rotation = body.rotation();
    const velocity = body.linvel();

    return {
      id,
      carId,
      color,
      position: { x, y, z },
      rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w },
      velocity: { x: velocity.x, y: velocity.y, z: velocity.z },
      alive,
    };
  }

  private applyControls(vehicle: ActiveVehicle, input: InputState): void {
    const { body, carId } = vehicle;
    const config = VEHICLES[carId];

    // Forward is negative Z at yaw zero. The chassis only rotates around Y.
    const { y, w } = body.rotation();
    const forward = { x: -2 * y * w, z: 2 * y * y - 1 };
    const right = { x: -forward.z, z: forward.x };
    const velocity = body.linvel();
    const forwardSpeed = velocity.x * forward.x + velocity.z * forward.z;
    const lateralSpeed = velocity.x * right.x + velocity.z * right.z;

    let driveForce = input.throttle * config.engineForce;

    if (input.brake > 0 && forwardSpeed > 0.3) {
      driveForce = -Math.min(input.brake * config.brakeForce, forwardSpeed * config.mass * SIMULATION.tickRate);
    } else if (driveForce > 0) {
      driveForce = Math.min(driveForce, Math.max(0, config.maxSpeed - forwardSpeed) * config.mass * SIMULATION.tickRate);
    } else if (driveForce < 0) {
      driveForce = Math.max(driveForce, Math.min(0, -config.maxReverseSpeed - forwardSpeed) * config.mass * SIMULATION.tickRate);
    }

    if (input.handbrake) {
      driveForce = driveForce * 0.25 - forwardSpeed * config.mass * VEHICLE_PHYSICS.handbrakeDrag;
    }

    const grip = input.handbrake ? VEHICLE_PHYSICS.handbrakeGrip : config.grip;
    const lateralForce = -lateralSpeed * config.mass * grip;

    body.addForce({
      x: forward.x * driveForce + right.x * lateralForce,
      y: 0,
      z: forward.z * driveForce + right.z * lateralForce,
    }, true);

    const steeringFactor = Math.min(Math.abs(forwardSpeed) / 3, 1);
    const targetYawRate = -input.steering * Math.sign(forwardSpeed) * steeringFactor * config.maxSteeringRate;
    const steeringTorque = (targetYawRate - body.angvel().y) * config.steeringStrength;
    body.addTorque({ x: 0, y: steeringTorque, z: 0 }, true);
  }
}
