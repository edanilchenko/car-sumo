import * as THREE from "three";
import { ARENA, type ArenaSurface } from "@car-sumo/shared";

interface SurfaceLook {
  base: string;
  grain: [string, string];
  seam: string;
  marking: string;
  markingDim: string;
  detail?: "granules" | "puddles" | "cracks";
  roughness: number;
  metalness: number;
}

// Visual presentation only; handling multipliers live in the shared ARENA_SURFACES config.
const SURFACE_LOOKS: Record<ArenaSurface, SurfaceLook> = {
  rubber: {
    base: "#3a3f43", grain: ["rgba(214,104,64,.10)", "rgba(0,0,0,.16)"], seam: "#31363a",
    marking: "#d0d6d8", markingDim: "#8e979b", detail: "granules", roughness: 1, metalness: 0,
  },
  concrete: {
    base: "#525e66", grain: ["rgba(255,255,255,.035)", "rgba(5,14,20,.055)"], seam: "#455159",
    marking: "#b5c0c3", markingDim: "#87969c", roughness: 0.9, metalness: 0,
  },
  wet: {
    base: "#3b4850", grain: ["rgba(190,220,240,.04)", "rgba(0,8,14,.08)"], seam: "#33404a",
    marking: "#a9b7bd", markingDim: "#76878f", detail: "puddles", roughness: 0.32, metalness: 0.15,
  },
  ice: {
    base: "#9fc6dc", grain: ["rgba(255,255,255,.12)", "rgba(40,90,130,.06)"], seam: "#86b1c9",
    marking: "#eef8ff", markingDim: "#c9e3f2", detail: "cracks", roughness: 0.12, metalness: 0.05,
  },
};

function surfaceTexture(look: SurfaceLook): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  const size = 1024;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const center = size / 2;
  const scale = center / ARENA.radius;
  ctx.fillStyle = look.base;
  ctx.fillRect(0, 0, size, size);

  // A deterministic fine-grain texture and concrete seams.
  let seed = 173;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let index = 0; index < 18000; index++) {
    ctx.fillStyle = rand() > 0.5 ? look.grain[0] : look.grain[1];
    ctx.fillRect(rand() * size, rand() * size, 1 + rand() * 2, 1 + rand() * 2);
  }

  if (look.detail === "granules") {
    for (let index = 0; index < 6000; index++) {
      ctx.fillStyle = ["#8c4a36", "#3f6a5a", "#5a5f63"][index % 3];
      ctx.fillRect(rand() * size, rand() * size, 2, 2);
    }
  } else if (look.detail === "puddles") {
    ctx.fillStyle = "rgba(20,40,55,.35)";
    for (let index = 0; index < 26; index++) {
      ctx.beginPath();
      ctx.ellipse(rand() * size, rand() * size, 20 + rand() * 55, 10 + rand() * 30, rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (look.detail === "cracks") {
    ctx.strokeStyle = "rgba(255,255,255,.45)";
    ctx.lineWidth = 1.2;
    for (let index = 0; index < 40; index++) {
      let x = rand() * size;
      let y = rand() * size;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let segment = 0; segment < 4; segment++) {
        x += (rand() - 0.5) * 70;
        y += (rand() - 0.5) * 70;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  ctx.translate(center, center);
  ctx.strokeStyle = look.seam;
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

  ring(16, 0.10, look.markingDim, [15, 9]);
  ring(5, 0.14, look.marking);
  ring(4.5, 0.055, look.markingDim);
  ctx.strokeStyle = look.marking;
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
  ctx.strokeStyle = look.markingDim;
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

export function decorateArena(scene: THREE.Scene): { setSurface(surface: ArenaSurface): void } {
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
  const deck = new THREE.MeshStandardMaterial();
  const textures = new Map<ArenaSurface, THREE.CanvasTexture>();
  let currentSurface: ArenaSurface | undefined;
  function setSurface(surface: ArenaSurface): void {
    if (surface === currentSurface) {
      return;
    }
    currentSurface = surface;
    const look = SURFACE_LOOKS[surface];
    let texture = textures.get(surface);
    if (!texture) {
      texture = surfaceTexture(look);
      textures.set(surface, texture);
    }
    deck.map = texture;
    deck.roughness = look.roughness;
    deck.metalness = look.metalness;
    deck.needsUpdate = true;
  }
  const arena = new THREE.Mesh(
    new THREE.CylinderGeometry(ARENA.radius, ARENA.radius, ARENA.height, 96),
    [side, deck, side],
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

  return { setSurface };
}
