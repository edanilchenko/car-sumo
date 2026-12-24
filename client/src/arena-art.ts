import * as THREE from "three";
import { ARENA } from "@car-sumo/shared";

function surfaceTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  const size = 1024;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const center = size / 2;
  const scale = center / ARENA.radius;
  ctx.fillStyle = "#525e66";
  ctx.fillRect(0, 0, size, size);

  // A deterministic fine-grain texture and concrete seams.
  let seed = 173;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let index = 0; index < 18000; index++) {
    ctx.fillStyle = rand() > 0.5 ? "rgba(255,255,255,.035)" : "rgba(5,14,20,.055)";
    ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 2, 1 + rand() * 2);
  }

  ctx.translate(center, center);
  ctx.strokeStyle = "#455159";
  ctx.lineWidth = 2;
  for (let index = 0; index < 12; index++) {
    const angle = index * Math.PI / 6;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * 5 * scale, Math.sin(angle) * 5 * scale);
    ctx.lineTo(Math.cos(angle) * 24 * scale, Math.sin(angle) * 24 * scale);
    ctx.stroke();
  }

  function ring(radius: number, width: number, color: string, dashes: number[] = []) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * scale;
    ctx.setLineDash(dashes);
    ctx.beginPath();
    ctx.arc(0, 0, radius * scale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ring(16, 0.10, "#84929a", [15, 9]);
  ring(5, 0.14, "#b5c0c3");
  ring(4.5, 0.055, "#87969c");
  ctx.strokeStyle = "#b5c0c3";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-14, 0); ctx.lineTo(14, 0);
  ctx.moveTo(0, -14); ctx.lineTo(0, 14);
  ctx.stroke();

  // A flush, high-contrast warning strip marks the edge of the collider.
  ring(24.45, 0.85, "#e8aa43");
  ctx.lineWidth = 0.85 * scale;
  ctx.strokeStyle = "#202a33";
  for (let index = 0; index < 64; index++) {
    const start = index * Math.PI * 2 / 64;
    ctx.beginPath();
    ctx.arc(0, 0, 24.45 * scale, start, start + Math.PI / 64);
    ctx.stroke();
  }
  ring(23.75, 0.12, "#d9dfdf");

  // Spawn chevrons provide orientation without adding collision geometry.
  ctx.strokeStyle = "#a4b0b4";
  ctx.lineWidth = 2.2;
  for (let index = 0; index < 8; index++) {
    ctx.save();
    ctx.rotate(index * Math.PI / 4);
    ctx.translate(0, ARENA.spawnRadius * scale);
    ctx.beginPath();
    ctx.moveTo(-12, 7); ctx.lineTo(0, -9); ctx.lineTo(12, 7);
    ctx.stroke();
    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function decorateArena(scene: THREE.Scene): void {
  scene.background = new THREE.Color(0x35536a);
  scene.fog = new THREE.Fog(0x35536a, 65, 180);

  const sky = new THREE.HemisphereLight(0xdceaff, 0x243039, 2.0);
  scene.add(sky);
  const sun = new THREE.DirectionalLight(0xffe1ae, 3.2);
  sun.position.set(-24, 44, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -32;
  sun.shadow.camera.right = 32;
  sun.shadow.camera.top = 32;
  sun.shadow.camera.bottom = -32;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 100;
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.035;
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0x9dcfff, 0.7);
  fill.position.set(24, 15, -25);
  scene.add(fill);

  const side = new THREE.MeshStandardMaterial({ color: 0x24313a, roughness: 0.78, metalness: 0.22 });
  const arena = new THREE.Mesh(
    new THREE.CylinderGeometry(ARENA.radius, ARENA.radius, ARENA.height, 96),
    [side, new THREE.MeshStandardMaterial({ map: surfaceTexture(), roughness: 0.9 }), side],
  );
  arena.position.y = -ARENA.height / 2;
  arena.receiveShadow = true;
  scene.add(arena);

  const stripe = new THREE.Mesh(
    new THREE.CylinderGeometry(ARENA.radius + 0.015, ARENA.radius + 0.015, 0.10, 96, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xe2a340, roughness: 0.64, metalness: 0.2 }),
  );
  stripe.position.y = -ARENA.height + 0.23;
  stripe.receiveShadow = true;
  scene.add(stripe);

  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(450, 450),
    new THREE.MeshStandardMaterial({ color: 0x284554, roughness: 1 }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = -30;
  scene.add(water);

  // Distant low-poly silhouettes create depth while keeping the arena itself uncluttered.
  const rock = new THREE.MeshStandardMaterial({ color: 0x365365, roughness: 1, flatShading: true });
  for (let index = 0; index < 18; index++) {
    const angle = index * Math.PI * 2 / 18;
    const radius = 94 + (index % 3) * 11;
    const height = 18 + (index * 13 % 29);
    const mountain = new THREE.Mesh(new THREE.ConeGeometry(15 + index % 5 * 2, height, 5), rock);
    mountain.position.set(Math.cos(angle) * radius, -30 + height / 2, Math.sin(angle) * radius);
    mountain.rotation.y = angle + 0.6;
    scene.add(mountain);
  }
}
