import * as THREE from "three";
import { DEFAULT_SURFACE, type ArenaSurface, type PlayerSnapshot, type WorldSnapshot } from "@car-sumo/shared";
import { SnapshotBuffer } from "./interpolation";
import { decorateArena } from "./arena-art";
import { createVehicleVisual, preloadVehicleModels, type VehicleVisual } from "./vehicle-models";

export function createArenaView(container: HTMLElement) {
  const scene = new THREE.Scene();
  const arena = decorateArena(scene);
  arena.setSurface(DEFAULT_SURFACE);
  preloadVehicleModels();

  const camera = new THREE.PerspectiveCamera(58, 1, 0.1, 220);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute("aria-label", "Game view");
  container.append(renderer.domElement);
  renderer.domElement.addEventListener("click", () => renderer.domElement.focus({ preventScroll: true }));

  const snapshots = new SnapshotBuffer();
  const cars = new Map<string, VehicleVisual>();
  let cameraTarget: string | undefined;
  let followedId: string | undefined;
  let previousTime = performance.now();

  const cameraOffset = new THREE.Vector3(0, 6.4, 10.8);
  const lookOffset = new THREE.Vector3(0, 0.5, -3.2);
  const overview = new THREE.Vector3(0, 36, 32);
  const overviewLook = new THREE.Vector3(0, 0, 0);
  const desiredCamera = new THREE.Vector3();
  const desiredLook = new THREE.Vector3();
  const lookTarget = overviewLook.clone();
  camera.position.copy(overview);
  camera.lookAt(lookTarget);

  function resize(): void {
    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  window.addEventListener("resize", resize);
  resize();

  function setPlayers(players: PlayerSnapshot[], delta: number): void {
    const activeIds = new Set(players.filter((player) => player.alive).map((player) => player.id));
    for (const [id, car] of cars) {
      if (!activeIds.has(id)) {
        scene.remove(car.root);
        car.dispose();
        cars.delete(id);
      }
    }

    for (const player of players) {
      if (!player.alive) {
        continue;
      }
      let car = cars.get(player.id);
      if (!car) {
        car = createVehicleVisual(player);
        cars.set(player.id, car);
        scene.add(car.root);
      }
      car.update(player, delta);
    }
  }

  function updateCamera(delta: number): void {
    const car = cameraTarget ? cars.get(cameraTarget)?.root : undefined;
    if (car) {
      desiredCamera.copy(cameraOffset).applyQuaternion(car.quaternion).add(car.position);
      desiredLook.copy(lookOffset).applyQuaternion(car.quaternion).add(car.position);
      if (followedId === undefined) {
        camera.position.copy(desiredCamera);
        lookTarget.copy(desiredLook);
      }
      followedId = cameraTarget;
    } else {
      desiredCamera.copy(overview);
      desiredLook.copy(overviewLook);
      followedId = undefined;
    }
    const blend = 1 - Math.exp(-7 * delta);
    camera.position.lerp(desiredCamera, blend);
    lookTarget.lerp(desiredLook, blend);
    camera.lookAt(lookTarget);
  }

  function render(now: number): void {
    const delta = Math.min((now - previousTime) / 1000, 0.1);
    previousTime = now;
    setPlayers(snapshots.sample(now), delta);
    updateCamera(delta);
    renderer.render(scene, camera);
    requestAnimationFrame(render);
  }

  requestAnimationFrame(render);
  return {
    pushSnapshot(snapshot: WorldSnapshot, targetId?: string) {
      snapshots.push(snapshot, performance.now());
      cameraTarget = targetId;
    },
    follow(targetId?: string) {
      cameraTarget = targetId;
    },
    clear() {
      snapshots.clear();
      cameraTarget = undefined;
      followedId = undefined;
      setPlayers([], 0);
      camera.position.copy(overview);
      lookTarget.copy(overviewLook);
      camera.lookAt(lookTarget);
    },
    setSurface(surface: ArenaSurface) {
      arena.setSurface(surface);
    },
    focus() {
      renderer.domElement.focus({ preventScroll: true });
    },
  };
}
