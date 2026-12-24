import * as THREE from 'three';
import { rng } from './math';

/**
 * A tiling texture with smooth noise in every channel. Shaders read this instead of computing
 * noise per pixel, which is several times cheaper on integrated graphics.
 * R, G: soft blobs (two seeds) · B: layered noise · A: fine grain
 */
function tileNoise(size: number, cells: number, seed: number): Float32Array {
  const r = rng(seed);
  const grid = Float32Array.from({ length: cells * cells }, () => r());
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const fy = (y / size) * cells;
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const u = tx * tx * tx * (tx * (tx * 6 - 15) + 10);
      const v = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
      const x1 = (x0 + 1) % cells;
      const y1 = (y0 + 1) % cells;
      const a = grid[y0 * cells + x0] * (1 - u) + grid[y0 * cells + x1] * u;
      const b = grid[y1 * cells + x0] * (1 - u) + grid[y1 * cells + x1] * u;
      out[y * size + x] = a * (1 - v) + b * v;
    }
  }
  return out;
}

export function makeNoiseTexture(): THREE.DataTexture {
  const size = 256;
  const a = tileNoise(size, 8, 11);
  const b = tileNoise(size, 8, 29);
  const layers = [8, 16, 32, 64].map((c, i) => tileNoise(size, c, 100 + i));
  const fine = tileNoise(size, 64, 5);
  const finer = tileNoise(size, 128, 6);
  const half = THREE.DataUtils.toHalfFloat;
  const data = new Uint16Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const fbm = (layers[0][i] * 8 + layers[1][i] * 4 + layers[2][i] * 2 + layers[3][i]) / 15;
    data[i * 4] = half(a[i]);
    data[i * 4 + 1] = half(b[i]);
    data[i * 4 + 2] = half(fbm);
    data[i * 4 + 3] = half(fine[i] * 0.6 + finer[i] * 0.4);
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
