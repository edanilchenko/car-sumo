import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VEHICLES, type PlayerSnapshot, type VehicleClass } from "@car-sumo/shared";
import compactUrl from "../../assets/cars/compact.glb?url";
import nivaUrl from "../../assets/cars/niva.glb?url";
import heavyUrl from "../../assets/cars/heavy.glb?url";

const urls: Record<VehicleClass, string> = {
  compact: compactUrl,
  niva: nivaUrl,
  heavy: heavyUrl,
};

const loader = new GLTFLoader();
const templates = new Map<VehicleClass, Promise<THREE.Group | null>>();

function template(carId: VehicleClass): Promise<THREE.Group | null> {
  let model = templates.get(carId);
  if (!model) {
    model = loader.loadAsync(urls[carId]).then((gltf) => gltf.scene).catch((error) => {
      console.warn("Could not load car model", carId, error);
      return null;
    });
    templates.set(carId, model);
  }
  return model;
}

export function preloadVehicleModels(): void {
  for (const carId of Object.keys(urls) as VehicleClass[]) {
    void template(carId);
  }
}

export interface VehicleVisual {
  root: THREE.Group;
  update(player: PlayerSnapshot, delta: number): void;
  dispose(): void;
}

export function createVehicleVisual(player: PlayerSnapshot): VehicleVisual {
  const config = VEHICLES[player.carId];
  const root = new THREE.Group();
  let disposed = false;
  let paintedMaterial: THREE.MeshStandardMaterial | undefined;
  let wheelPivots: THREE.Object3D[] = [];
  let wheelRadius = config.height * 0.25;

  // A small fallback remains available while the GLB loads or if a request fails.
  const fallback = new THREE.Mesh(
    new THREE.BoxGeometry(config.width, config.height, config.length),
    new THREE.MeshStandardMaterial({ color: player.color, roughness: 0.6 }),
  );
  fallback.castShadow = true;
  fallback.receiveShadow = true;
  root.add(fallback);

  function removeFallback(): void {
    root.remove(fallback);
    fallback.geometry.dispose();
    fallback.material.dispose();
  }

  let hasFallback = true;
  void template(player.carId).then((source) => {
    if (disposed || !source) {
      return;
    }
    const model = source.clone(true);
    removeFallback();
    hasFallback = false;

    model.traverse((object) => {
      if (object.name.startsWith("Wheel_")) {
        wheelPivots.push(object);
      }
      if (object instanceof THREE.Mesh) {
        object.castShadow = true;
        object.receiveShadow = true;
        const material = object.material;
        const recolor = (item: THREE.Material): THREE.Material => {
          if (item.name !== "PlayerPaint" || !(item instanceof THREE.MeshStandardMaterial)) {
            return item;
          }
          if (!paintedMaterial) {
            paintedMaterial = item.clone();
            paintedMaterial.color.setHex(player.color);
          }
          return paintedMaterial;
        };
        object.material = Array.isArray(material) ? material.map(recolor) : recolor(material);
      }
    });
    if (wheelPivots[0]) {
      wheelRadius = new THREE.Box3().setFromObject(wheelPivots[0]).getSize(new THREE.Vector3()).y / 2;
    }
    root.add(model);
  });

  return {
    root,
    update(snapshot, delta) {
      root.position.set(snapshot.position.x, snapshot.position.y, snapshot.position.z);
      root.quaternion.set(snapshot.rotation.x, snapshot.rotation.y, snapshot.rotation.z, snapshot.rotation.w);
      const { y, w } = snapshot.rotation;
      const forwardSpeed = snapshot.velocity.x * (-2 * y * w) + snapshot.velocity.z * (2 * y * y - 1);
      for (const wheel of wheelPivots) {
        wheel.rotation.x -= forwardSpeed * delta / wheelRadius;
      }
    },
    dispose() {
      disposed = true;
      if (hasFallback) {
        removeFallback();
      }
      paintedMaterial?.dispose();
      wheelPivots = [];
      root.clear();
    },
  };
}
