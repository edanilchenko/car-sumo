import RAPIER from "@dimforge/rapier3d-compat";
import {
  ARENA, ARENA_SURFACES, BOOST, DEFAULT_SURFACE, NEUTRAL_INPUT, SIMULATION, VEHICLE_PHYSICS, VEHICLES,
  type ArenaSurface, type InputState, type PlayerSnapshot, type Rotation, type Vector3, type VehicleClass, type VehicleImpact,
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

type ActiveVehicle = VehicleEntry & {
  color: number;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  boostRequested: boolean;
  boostTicks: number;
};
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

// Reserve the low collision bit for the deck. Falling chassis still collide with cars.
const DECK = 1;
const CAR = 2;
const ON_PLATFORM = (CAR << 16) | CAR | DECK;
const FALLING = (CAR << 16) | CAR;

export class ArenaWorld {
  private readonly world: RAPIER.World;
  private readonly vehicles = new Map<string, Vehicle>();
  private readonly eventQueue = new RAPIER.EventQueue(true);
  private readonly colliderVehicles = new Map<number, ActiveVehicle>();
  private impacts: VehicleImpact[] = [];
  private surface: ArenaSurface = DEFAULT_SURFACE;
  private readonly deck: RAPIER.Collider;

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = 1 / SIMULATION.tickRate;

    // One flat contact surface avoids unstable box contacts on a large Rapier cylinder.
    // The radial support check below determines where the deck ends for each car.
    const extent = ARENA.radius + Math.max(...Object.values(VEHICLES).map((car) => Math.hypot(car.width, car.length)));
    // Multiply combining scales the car's friction by the surface factor stored on the deck.
    this.deck = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(extent, ARENA.height / 2, extent)
        .setTranslation(0, -ARENA.height / 2, 0)
        .setCollisionGroups((DECK << 16) | CAR)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Multiply),
    );
  }

  reset(entries: readonly VehicleEntry[], surface: ArenaSurface = this.surface): void {
    this.surface = surface;
    this.deck.setFriction(ARENA_SURFACES[surface].friction);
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
        .setLinearDamping(VEHICLE_PHYSICS.linearDamping * ARENA_SURFACES[this.surface].damping)
        .setAngularDamping(VEHICLE_PHYSICS.angularDamping)
        .enabledRotations(false, true, false)
        .setCanSleep(false)
        .setCcdEnabled(true),
    );

    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(config.width / 2, config.height / 2, config.length / 2)
        .setMass(config.mass)
        .setCollisionGroups(ON_PLATFORM)
        .setFriction(ARENA.surfaceFriction)
        .setRestitution(VEHICLE_PHYSICS.restitution)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
      body,
    );

    const vehicle = { ...entry, color: entry.color ?? config.color, body, collider, boostRequested: false, boostTicks: 0 };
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

  requestBoost(id: string): void {
    const vehicle = this.vehicles.get(id);
    if (vehicle && "body" in vehicle && vehicle.boostTicks === 0) {
      vehicle.boostRequested = true;
    }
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

      const requested = vehicle.boostRequested;
      vehicle.boostRequested = false;
      if (vehicle.boostTicks > 0) {
        vehicle.boostTicks--;
      }

      if (vehicle.collider.collisionGroups() === FALLING) {
        continue;
      }

      const { x, y, z } = body.translation();
      if (Math.hypot(x, z) > ARENA.radius) {
        // A car can overhang the rim until the last part of its rotated footprint clears it.
        const nearest = vehicle.collider.projectPoint({ x: 0, y, z: 0 }, true)?.point;
        if (nearest && Math.hypot(nearest.x, nearest.z) > ARENA.radius) {
          vehicle.collider.setCollisionGroups(FALLING);
        }
      } else if (y <= VEHICLES[carId].height / 2 + VEHICLE_PHYSICS.groundTolerance) {
        this.applyControls(vehicle, inputs.get(id) ?? NEUTRAL_INPUT, requested);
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
      boostTicks: vehicle.boostTicks,
      alive,
    };
  }

  private applyControls(vehicle: ActiveVehicle, input: InputState, requested: boolean): void {
    const { body, carId } = vehicle;
    const config = VEHICLES[carId];
    const surface = ARENA_SURFACES[this.surface];

    // Forward is negative Z at yaw zero. The chassis only rotates around Y.
    const { y, w } = body.rotation();
    const forward = { x: -2 * y * w, z: 2 * y * y - 1 };
    const right = { x: -forward.z, z: forward.x };
    const velocity = body.linvel();
    const forwardSpeed = velocity.x * forward.x + velocity.z * forward.z;
    const lateralSpeed = velocity.x * right.x + velocity.z * right.z;

    const brakeForce = config.brakeForce * surface.traction;
    let driveForce = input.throttle * config.engineForce * surface.traction;
    let maxSpeed: number = config.maxSpeed;
    if (input.brake > 0 || input.handbrake || input.throttle < 0) {
      vehicle.boostTicks = Math.min(vehicle.boostTicks, BOOST.cooldownTicks);
    } else if (requested) {
      vehicle.boostTicks = BOOST.durationTicks + BOOST.cooldownTicks;
    }
    if (vehicle.boostTicks > BOOST.cooldownTicks) {
      driveForce += config.mass * BOOST.acceleration * surface.traction;
      maxSpeed += BOOST.extraSpeed;
    }

    if (input.brake > 0 && forwardSpeed > 0.3) {
      driveForce = -Math.min(input.brake * brakeForce, forwardSpeed * config.mass * SIMULATION.tickRate);
    } else if (driveForce > 0) {
      driveForce = Math.min(driveForce, Math.max(0, maxSpeed - forwardSpeed) * config.mass * SIMULATION.tickRate);
    } else if (driveForce < 0) {
      driveForce = Math.max(driveForce, Math.min(0, -config.maxReverseSpeed - forwardSpeed) * config.mass * SIMULATION.tickRate);
    }

    if (input.handbrake) {
      driveForce = driveForce * 0.25 - forwardSpeed * config.mass * VEHICLE_PHYSICS.handbrakeDrag * surface.traction;
    }

    const grip = (input.handbrake ? VEHICLE_PHYSICS.handbrakeGrip : config.grip) * surface.grip;
    const lateralForce = -lateralSpeed * config.mass * grip;

    body.addForce({
      x: forward.x * driveForce + right.x * lateralForce,
      y: 0,
      z: forward.z * driveForce + right.z * lateralForce,
    }, true);

    const steeringFactor = Math.min(Math.abs(forwardSpeed) / 3, 1);
    const targetYawRate = -input.steering * Math.sign(forwardSpeed) * steeringFactor * config.maxSteeringRate * surface.steering;
    const steeringTorque = (targetYawRate - body.angvel().y) * config.steeringStrength;
    body.addTorque({ x: 0, y: steeringTorque, z: 0 }, true);
  }
}
