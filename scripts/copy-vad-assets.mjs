import { copyFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findPackageDir } from "./find-package-dir.mjs";

export const VAD_FILES = [
  "silero_vad_legacy.onnx",
  "silero_vad_v5.onnx",
  "vad.worklet.bundle.min.js",
];

export const ORT_FILES = [
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
  "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
];

export async function copyVadAssets(
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
) {
  const vadDist = path.join(findPackageDir("@ricky0123/vad-web", root) ?? path.join(root, "node_modules", "@ricky0123", "vad-web"), "dist");
  const ortDist = path.join(findPackageDir("onnxruntime-web", root) ?? path.join(root, "node_modules", "onnxruntime-web"), "dist");
  if (!existsSync(vadDist)) throw new Error(`Missing @ricky0123/vad-web dist at ${vadDist}`);
  if (!existsSync(ortDist)) throw new Error(`Missing onnxruntime-web dist at ${ortDist}`);

  const destination = path.join(root, "public", "vad");
  await mkdir(destination, { recursive: true });

  const copied = [];
  for (const file of VAD_FILES) {
    await copyFile(path.join(vadDist, file), path.join(destination, file));
    copied.push(file);
  }
  for (const file of ORT_FILES) {
    await copyFile(path.join(ortDist, file), path.join(destination, file));
    copied.push(file);
  }
  return copied;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  await copyVadAssets();
}
