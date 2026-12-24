import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { Box3, Mesh, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VEHICLES, type VehicleClass } from "@car-sumo/shared";

test("all three GLB assets load with paint and four independent wheel pivots", async () => {
  const loader = new GLTFLoader();
  for (const carId of Object.keys(VEHICLES) as VehicleClass[]) {
    const bytes = await readFile(new URL(`../../assets/cars/${carId}.glb`, import.meta.url));
    const model = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), "");
    const config = VEHICLES[carId];
    const size = new Box3().setFromObject(model.scene).getSize(new Vector3());

    assert.ok(Math.abs(size.x - config.width) < 0.15, carId + " width");
    assert.ok(Math.abs(size.y - config.height) < 0.15, carId + " height");
    assert.ok(Math.abs(size.z - config.length) < 0.15, carId + " length");

    for (const suffix of ["FL", "FR", "RL", "RR"]) {
      const wheel = model.scene.getObjectByName(`Wheel_${suffix}`);
      assert.ok(wheel, carId + " wheel " + suffix);
      assert.equal(wheel.position.z < 0, suffix.startsWith("F"));
    }

    let paint = false;
    model.scene.traverse((obj) => {
      if (obj instanceof Mesh) {
        const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
        paint ||= materials.some((item) => item.name === "PlayerPaint");
      }
    });
    assert.ok(paint, carId + " paint material");
  }
});
