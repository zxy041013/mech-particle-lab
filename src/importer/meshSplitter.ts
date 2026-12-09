import * as THREE from 'three';
import {
  MAX_PART_MATRICES,
  MechLabManifest,
  MechanicalPartMeta,
} from '../types';
import {
  ENGINEERING_PALETTE_HEX,
  hexToRGB,
} from '../models/manifestSchema';
import {
  PARTICLE_STRIDE,
  ParticleWriter,
  RGB,
  brightenRGB,
} from '../models/primitives';
import type { CompiledCustomModelRecord, CompiledPartRuntime } from './customModel';

export type { CompiledCustomModelRecord, CompiledPartRuntime } from './customModel';

export interface RawMeshPart {
  meshName: string;
  /** World-space triangle vertices: length = triCount * 9 */
  triangles: Float32Array;
  colorHex?: string;
}

/**
 * Extract world-space triangles (triCount * 9 floats) from any Three.js BufferGeometry.
 */
export function extractWorldTriangles(
  geometry: THREE.BufferGeometry,
  worldMatrix?: THREE.Matrix4
): Float32Array {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr || posAttr.count < 3) return new Float32Array(0);

  const index = geometry.getIndex();
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(posAttr.count / 3);
  if (triCount <= 0) return new Float32Array(0);

  const out = new Float32Array(triCount * 9);
  const v = new THREE.Vector3();

  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3 + 0) : t * 3 + 0;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

    const base = t * 9;
    const indices = [i0, i1, i2];
    for (let k = 0; k < 3; k++) {
      v.fromBufferAttribute(posAttr, indices[k]);
      if (worldMatrix) v.applyMatrix4(worldMatrix);
      out[base + k * 3 + 0] = v.x;
      out[base + k * 3 + 1] = v.y;
      out[base + k * 3 + 2] = v.z;
    }
  }
  return out;
}

function computeTrianglesBounds(tris: Float32Array): {
  min: [number, number, number];
  max: [number, number, number];
  centroid: [number, number, number];
  area: number;
} {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let areaSum = 0;
  let cx = 0, cy = 0, cz = 0;

  const triCount = Math.floor(tris.length / 9);
  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const ax = tris[o], ay = tris[o + 1], az = tris[o + 2];
    const bx = tris[o + 3], by = tris[o + 4], bz = tris[o + 5];
    const cx0 = tris[o + 6], cy0 = tris[o + 7], cz0 = tris[o + 8];

    if (ax < minX) minX = ax; if (ay < minY) minY = ay; if (az < minZ) minZ = az;
    if (ax > maxX) maxX = ax; if (ay > maxY) maxY = ay; if (az > maxZ) maxZ = az;
    if (bx < minX) minX = bx; if (by < minY) minY = by; if (bz < minZ) minZ = bz;
    if (bx > maxX) maxX = bx; if (by > maxY) maxY = by; if (bz > maxZ) maxZ = bz;
    if (cx0 < minX) minX = cx0; if (cy0 < minY) minY = cy0; if (cz0 < minZ) minZ = cz0;
    if (cx0 > maxX) maxX = cx0; if (cy0 > maxY) maxY = cy0; if (cz0 > maxZ) maxZ = cz0;

    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const acx = cx0 - ax, acy = cy0 - ay, acz = cz0 - az;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const a = 0.5 * Math.hypot(nx, ny, nz);
    areaSum += a;
    cx += ((ax + bx + cx0) / 3) * a;
    cy += ((ay + by + cy0) / 3) * a;
    cz += ((az + bz + cz0) / 3) * a;
  }

  if (areaSum > 1e-12) {
    cx /= areaSum;
    cy /= areaSum;
    cz /= areaSum;
  } else {
    cx = (minX + maxX) * 0.5;
    cy = (minY + maxY) * 0.5;
    cz = (minZ + maxZ) * 0.5;
  }

  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    centroid: [cx, cy, cz],
    area: areaSum,
  };
}

/**
 * Fast O(T) spatial-weld Union-Find topological connected-component splitter.
 * Splits multi-shell STL/OBJ/GLB files into genuine mechanical sub-parts directly in the browser!
 */
export function splitTopologicalShells(
  triangles: Float32Array,
  baseName: string,
  maxShells = 20
): RawMeshPart[] {
  const triCount = Math.floor(triangles.length / 9);
  if (triCount < 4) {
    return [{ meshName: baseName, triangles }];
  }

  const bounds = computeTrianglesBounds(triangles);
  const diag = Math.hypot(
    bounds.max[0] - bounds.min[0],
    bounds.max[1] - bounds.min[1],
    bounds.max[2] - bounds.min[2]
  );
  if (diag < 1e-9) {
    return [{ meshName: baseName, triangles }];
  }

  const quantScale = 4000 / diag; // Spatial weld tolerance ~0.025% of model size

  // Map quantized spatial vertex key -> first triangle index that touched it
  const vertexFirstTri = new Map<string, number>();
  const parent = new Int32Array(triCount);
  const rank = new Uint8Array(triCount);
  for (let i = 0; i < triCount; i++) parent[i] = i;

  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let c = x;
    while (parent[c] !== r) {
      const next = parent[c];
      parent[c] = r;
      c = next;
    }
    return r;
  };

  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (rank[ra] < rank[rb]) parent[ra] = rb;
    else if (rank[ra] > rank[rb]) parent[rb] = ra;
    else {
      parent[rb] = ra;
      rank[ra]++;
    }
  };

  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    for (let k = 0; k < 3; k++) {
      const qx = Math.round((triangles[o + k * 3 + 0] - bounds.min[0]) * quantScale);
      const qy = Math.round((triangles[o + k * 3 + 1] - bounds.min[1]) * quantScale);
      const qz = Math.round((triangles[o + k * 3 + 2] - bounds.min[2]) * quantScale);
      const key = `${qx},${qy},${qz}`;
      const existing = vertexFirstTri.get(key);
      if (existing === undefined) {
        vertexFirstTri.set(key, t);
      } else {
        union(t, existing);
      }
    }
  }

  // Group triangle indices by root component
  const groups = new Map<number, number[]>();
  for (let t = 0; t < triCount; t++) {
    const root = find(t);
    let list = groups.get(root);
    if (!list) {
      list = [];
      groups.set(root, list);
    }
    list.push(t);
  }

  if (groups.size <= 1) {
    return [{ meshName: baseName, triangles }];
  }

  // Convert groups to RawMeshParts sorted by surface area descending
  const rawParts: { tris: Float32Array; area: number; centroid: [number, number, number] }[] = [];
  for (const triList of groups.values()) {
    const arr = new Float32Array(triList.length * 9);
    for (let i = 0; i < triList.length; i++) {
      const srcO = triList[i] * 9;
      const dstO = i * 9;
      for (let m = 0; m < 9; m++) arr[dstO + m] = triangles[srcO + m];
    }
    const b = computeTrianglesBounds(arr);
    rawParts.push({ tris: arr, area: b.area, centroid: b.centroid });
  }
  rawParts.sort((a, b) => b.area - a.area);

  // Merge tiny slivers (< 0.4% total area) or excess parts beyond maxShells into nearest major shell
  const totalArea = rawParts.reduce((s, p) => s + p.area, 0) || 1;
  const kept: typeof rawParts = [];
  const mergedBuckets: Float32Array[][] = [];

  for (let i = 0; i < rawParts.length; i++) {
    const p = rawParts[i];
    const isMajor = kept.length < maxShells && (kept.length < 2 || p.area / totalArea >= 0.004);
    if (isMajor) {
      kept.push(p);
      mergedBuckets.push([p.tris]);
    } else {
      // Attach to nearest kept major shell by centroid distance
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let k = 0; k < kept.length; k++) {
        const d = Math.hypot(
          p.centroid[0] - kept[k].centroid[0],
          p.centroid[1] - kept[k].centroid[1],
          p.centroid[2] - kept[k].centroid[2]
        );
        if (d < bestDist) {
          bestDist = d;
          bestIdx = k;
        }
      }
      mergedBuckets[bestIdx].push(p.tris);
    }
  }

  return mergedBuckets.map((bucket, idx) => {
    const totalLen = bucket.reduce((s, a) => s + a.length, 0);
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const chunk of bucket) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    return {
      meshName: `${baseName}_部件${idx + 1}`,
      triangles: merged,
    };
  });
}

/**
 * Extract sharp crease & boundary edges (dihedral angle > ~28°) from normalized triangles
 * so particles trace razor-sharp holographic CAD edges!
 */
function extractSharpEdges(tris: Float32Array, maxEdges = 14000): Float32Array {
  const triCount = Math.floor(tris.length / 9);
  if (triCount === 0) return new Float32Array(0);

  const quant = 2000;
  const edgeMap = new Map<
    string,
    { ax: number; ay: number; az: number; bx: number; by: number; bz: number; nx: number; ny: number; nz: number; count: number; sharp: boolean }
  >();

  for (let t = 0; t < triCount; t++) {
    const o = t * 9;
    const x0 = tris[o], y0 = tris[o + 1], z0 = tris[o + 2];
    const x1 = tris[o + 3], y1 = tris[o + 4], z1 = tris[o + 5];
    const x2 = tris[o + 6], y2 = tris[o + 7], z2 = tris[o + 8];

    const abx = x1 - x0, aby = y1 - y0, abz = z1 - z0;
    const acx = x2 - x0, acy = y2 - y0, acz = z2 - z0;
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const nl = Math.hypot(nx, ny, nz);
    if (nl < 1e-10) continue;
    nx /= nl; ny /= nl; nz /= nl;

    const verts: [number, number, number][] = [
      [x0, y0, z0],
      [x1, y1, z1],
      [x2, y2, z2],
    ];
    for (let e = 0; e < 3; e++) {
      const a = verts[e];
      const b = verts[(e + 1) % 3];
      const ka = `${Math.round(a[0] * quant)},${Math.round(a[1] * quant)},${Math.round(a[2] * quant)}`;
      const kb = `${Math.round(b[0] * quant)},${Math.round(b[1] * quant)},${Math.round(b[2] * quant)}`;
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const prev = edgeMap.get(key);
      if (!prev) {
        edgeMap.set(key, {
          ax: a[0], ay: a[1], az: a[2],
          bx: b[0], by: b[1], bz: b[2],
          nx, ny, nz,
          count: 1,
          sharp: false,
        });
      } else {
        prev.count++;
        const dot = prev.nx * nx + prev.ny * ny + prev.nz * nz;
        if (dot < 0.87) prev.sharp = true; // > ~29° crease angle
      }
    }
  }

  const sharpList: number[] = [];
  for (const edge of edgeMap.values()) {
    if (edge.sharp || edge.count === 1) {
      sharpList.push(edge.ax, edge.ay, edge.az, edge.bx, edge.by, edge.bz);
      if (sharpList.length >= maxEdges * 6) break;
    }
  }
  return new Float32Array(sharpList);
}

/**
 * Compile normalized RawMeshPart[] + optional MechLabManifest into a ready-to-render
 * 200k-particle CompiledCustomModelRecord (serializable directly to IndexedDB!).
 */
export function compileAssemblyToParticleRecord(opts: {
  id: string;
  defaultName: string;
  sourceFormat: string;
  rawParts: RawMeshPart[];
  manifest?: MechLabManifest | null;
  particleCount?: number;
}): CompiledCustomModelRecord {
  const particleCount = opts.particleCount ?? 200000;
  const manifest = opts.manifest ?? null;

  // Limit to MAX_PART_MATRICES (32) parts by merging smallest overflow parts into nearest parent
  let parts = opts.rawParts.filter((p) => p.triangles.length >= 9);
  if (parts.length === 0) {
    throw new Error('模型中未检测到有效的三角网格面片');
  }

  if (parts.length > MAX_PART_MATRICES) {
    const enriched = parts.map((p) => ({ part: p, ...computeTrianglesBounds(p.triangles) }));
    enriched.sort((a, b) => b.area - a.area);
    const kept = enriched.slice(0, MAX_PART_MATRICES);
    const buckets: Float32Array[][] = kept.map((k) => [k.part.triangles]);

    for (let i = MAX_PART_MATRICES; i < enriched.length; i++) {
      const cur = enriched[i];
      let bestK = 0;
      let bestD = Infinity;
      for (let k = 0; k < kept.length; k++) {
        const d = Math.hypot(
          cur.centroid[0] - kept[k].centroid[0],
          cur.centroid[1] - kept[k].centroid[1],
          cur.centroid[2] - kept[k].centroid[2]
        );
        if (d < bestD) {
          bestD = d;
          bestK = k;
        }
      }
      buckets[bestK].push(cur.part.triangles);
    }

    parts = kept.map((k, idx) => {
      const total = buckets[idx].reduce((s, a) => s + a.length, 0);
      const merged = new Float32Array(total);
      let off = 0;
      for (const a of buckets[idx]) {
        merged.set(a, off);
        off += a.length;
      }
      return { meshName: k.part.meshName, triangles: merged, colorHex: k.part.colorHex };
    });
  }

  // Global assembly bounding box normalization => center (0,0,0), max dimension = 3.10 units
  let gMinX = Infinity, gMinY = Infinity, gMinZ = Infinity;
  let gMaxX = -Infinity, gMaxY = -Infinity, gMaxZ = -Infinity;
  for (const p of parts) {
    const b = computeTrianglesBounds(p.triangles);
    if (b.min[0] < gMinX) gMinX = b.min[0];
    if (b.min[1] < gMinY) gMinY = b.min[1];
    if (b.min[2] < gMinZ) gMinZ = b.min[2];
    if (b.max[0] > gMaxX) gMaxX = b.max[0];
    if (b.max[1] > gMaxY) gMaxY = b.max[1];
    if (b.max[2] > gMaxZ) gMaxZ = b.max[2];
  }

  const centerX = (gMinX + gMaxX) * 0.5;
  const centerY = (gMinY + gMaxY) * 0.5;
  const centerZ = (gMinZ + gMaxZ) * 0.5;
  const maxDim = Math.max(1e-6, gMaxX - gMinX, gMaxY - gMinY, gMaxZ - gMinZ);
  const scale = 3.08 / maxDim;

  // Normalize all part triangles in-place copies
  const normParts = parts.map((p) => {
    const src = p.triangles;
    const dst = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 3) {
      dst[i + 0] = (src[i + 0] - centerX) * scale;
      dst[i + 1] = (src[i + 1] - centerY) * scale;
      dst[i + 2] = (src[i + 2] - centerZ) * scale;
    }
    const bounds = computeTrianglesBounds(dst);
    return {
      meshName: p.meshName,
      colorHex: p.colorHex,
      triangles: dst,
      bounds,
    };
  });

  const isSingleShellFallback = normParts.length === 1;

  // Match optional manifest entries to normalized mesh parts (by exact meshName, lowercase match, or index)
  const manifestEntries = manifest?.parts ?? [];
  const usedManifestIdx = new Set<number>();
  const matchedManifest = normParts.map((np, partIdx) => {
    let foundIdx = manifestEntries.findIndex(
      (m, i) => !usedManifestIdx.has(i) && m.meshName === np.meshName
    );
    if (foundIdx === -1) {
      const lower = np.meshName.toLowerCase();
      foundIdx = manifestEntries.findIndex(
        (m, i) => !usedManifestIdx.has(i) && m.meshName.toLowerCase() === lower
      );
    }
    if (foundIdx === -1 && partIdx < manifestEntries.length && !usedManifestIdx.has(partIdx)) {
      foundIdx = partIdx;
    }
    if (foundIdx !== -1) {
      usedManifestIdx.add(foundIdx);
      return manifestEntries[foundIdx];
    }
    return null;
  });

  // Allocate 200,000 particles across parts (balanced sqrt(area) + area weighting so small parts stay crisp!)
  const weights = normParts.map((np) => Math.sqrt(Math.max(0.01, np.bounds.area)) * 0.45 + np.bounds.area * 0.55);
  const totalWeight = weights.reduce((s, v) => s + v, 0) || 1;
  const writer = new ParticleWriter(particleCount, 90210 + normParts.length * 73);

  const partMetas: MechanicalPartMeta[] = [];
  const runtimeParts: CompiledPartRuntime[] = [];

  for (let pIdx = 0; pIdx < normParts.length; pIdx++) {
    const np = normParts[pIdx];
    const mEntry = matchedManifest[pIdx];
    const pCount =
      pIdx === normParts.length - 1
        ? Math.max(200, particleCount - writer.count)
        : Math.max(400, Math.floor((weights[pIdx] / totalWeight) * particleCount));

    const accentHex =
      mEntry?.accentColor ||
      np.colorHex ||
      ENGINEERING_PALETTE_HEX[pIdx % ENGINEERING_PALETTE_HEX.length];
    const baseRGB: RGB = hexToRGB(accentHex);
    const edgeRGB: RGB = brightenRGB(baseRGB, 1.36);

    // Compute explode vector (from manifest, or auto radial/axial away from assembly origin)
    let explodeVec: [number, number, number];
    if (mEntry?.explodeOffset) {
      explodeVec = mEntry.explodeOffset;
    } else if (isSingleShellFallback) {
      explodeVec = [0, 0, 0]; // Per-particle radial dispersion baked below!
    } else {
      const [cx, cy, cz] = np.bounds.centroid;
      const dist = Math.hypot(cx, cy, cz);
      if (dist > 0.08) {
        const mag = 0.78 + Math.min(0.65, dist * 0.42);
        explodeVec = [(cx / dist) * mag, (cy / dist) * mag, (cz / dist) * mag];
      } else {
        // Central core part: nudge subtly along alternating X/Y axis so it separates cleanly
        const angle = (pIdx * 2.39996) % (Math.PI * 2);
        explodeVec = [Math.cos(angle) * 0.62, Math.sin(angle) * 0.52, 0.25];
      }
    }

    // Build CDF of triangle surface areas for uniform area-weighted sampling
    const tris = np.triangles;
    const triCount = Math.floor(tris.length / 9);
    const cdf = new Float32Array(triCount);
    let accArea = 0;
    for (let t = 0; t < triCount; t++) {
      const o = t * 9;
      const abx = tris[o + 3] - tris[o], aby = tris[o + 4] - tris[o + 1], abz = tris[o + 5] - tris[o + 2];
      const acx = tris[o + 6] - tris[o], acy = tris[o + 7] - tris[o + 1], acz = tris[o + 8] - tris[o + 2];
      const area = 0.5 * Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx);
      accArea += area;
      cdf[t] = accArea;
    }
    const invTotalArea = accArea > 1e-12 ? 1 / accArea : 1;

    // Extract crisp sharp CAD edges for ~24% edge-accent particles
    const sharpEdges = extractSharpEdges(tris);
    const edgeCount = Math.floor(sharpEdges.length / 6);
    const edgeParticles = edgeCount > 0 ? Math.floor(pCount * 0.24) : 0;
    const faceParticles = pCount - edgeParticles;

    // Sample sharp CAD contour edges
    for (let i = 0; i < edgeParticles; i++) {
      const eIdx = Math.floor(writer.rng.next() * edgeCount) * 6;
      const u = writer.rng.next();
      const px = sharpEdges[eIdx + 0] + (sharpEdges[eIdx + 3] - sharpEdges[eIdx + 0]) * u;
      const py = sharpEdges[eIdx + 1] + (sharpEdges[eIdx + 4] - sharpEdges[eIdx + 1]) * u;
      const pz = sharpEdges[eIdx + 2] + (sharpEdges[eIdx + 5] - sharpEdges[eIdx + 2]) * u;

      let ex = 0, ey = 0, ez = 0;
      if (isSingleShellFallback) {
        const l = Math.hypot(px, py, pz) || 1;
        const burst = 0.45 + writer.rng.next() * 1.15;
        ex = (px / l) * burst + writer.rng.range(-0.18, 0.18);
        ey = (py / l) * burst + writer.rng.range(-0.18, 0.18);
        ez = (pz / l) * burst + writer.rng.range(-0.18, 0.18);
      }

      writer.push(px, py, pz, ex, ey, ez, edgeRGB, pIdx, 1.24, 0.045);
    }

    // Sample triangle faces proportionally by surface area
    for (let i = 0; i < faceParticles; i++) {
      const target = writer.rng.next() * accArea;
      let lo = 0, hi = triCount - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (cdf[mid] < target) lo = mid + 1;
        else hi = mid;
      }
      const o = lo * 9;
      let r1 = writer.rng.next();
      let r2 = writer.rng.next();
      if (r1 + r2 > 1) {
        r1 = 1 - r1;
        r2 = 1 - r2;
      }
      const r0 = 1 - r1 - r2;
      const px = tris[o + 0] * r0 + tris[o + 3] * r1 + tris[o + 6] * r2;
      const py = tris[o + 1] * r0 + tris[o + 4] * r1 + tris[o + 7] * r2;
      const pz = tris[o + 2] * r0 + tris[o + 5] * r1 + tris[o + 8] * r2;

      let ex = 0, ey = 0, ez = 0;
      if (isSingleShellFallback) {
        const l = Math.hypot(px, py, pz) || 1;
        const burst = 0.40 + writer.rng.next() * 1.25;
        ex = (px / l) * burst + writer.rng.range(-0.22, 0.22);
        ey = (py / l) * burst + writer.rng.range(-0.22, 0.22);
        ez = (pz / l) * burst + writer.rng.range(-0.22, 0.22);
      }

      // Subtle vertical luminous shading for depth legibility
      const shade = 0.86 + Math.max(0, Math.min(0.28, (py + 1.5) * 0.09));
      const col: RGB = [
        Math.min(1, baseRGB[0] * shade),
        Math.min(1, baseRGB[1] * shade),
        Math.min(1, baseRGB[2] * shade),
      ];
      writer.push(px, py, pz, ex, ey, ez, col, pIdx, 0.88, 0.055);
    }

    // Build part UI metadata + declarative runtime motion spec
    const displayName = mEntry?.name || np.meshName;
    const shortTag =
      mEntry?.shortTag ||
      (displayName.length > 14 ? `${displayName.slice(0, 13)}…` : displayName);

    const [cx, cy, cz] = np.bounds.centroid;
    const motionDesc =
      mEntry?.motion && mEntry.motion.type !== 'static'
        ? `${mEntry.motion.type === 'spin' ? '定轴连续旋转' : mEntry.motion.type === 'reciprocate' ? '直线往复运动' : '周期往复摆动'} (${(mEntry.motion.axis ?? 'x').toUpperCase()} 轴)`
        : isSingleShellFallback
          ? '单壳体粒子扩散模式'
          : '刚体分层爆炸拆解';

    partMetas.push({
      id: pIdx,
      matrixIndices: [pIdx],
      anchorMatrixIndex: pIdx,
      anchorLocalPos: [cx, cy + (np.bounds.max[1] - cy) * 0.35, cz],
      labelHint: [cx < 0 ? -1 : 1, Math.max(-0.85, Math.min(0.85, -cy * 0.55))],
      name: displayName,
      enName: mEntry?.enName || np.meshName,
      shortTag,
      accentColor: accentHex,
      principle:
        mEntry?.principle ||
        (isSingleShellFallback
          ? '该导入文件为单一拓扑焊死网格，已自动切换为 20 万粒子径向扩散效果。如需按真实机械零件拆解并补充专业原理与运动，请使用仓库 skills/ 下的拆件与功能填写 Skill 生成 .mechlab.zip。'
          : `由外部 ${opts.sourceFormat.toUpperCase()} 装配体自动解析生成的独立结构件，可配合手势实现分层爆炸拆解与单独聚焦观察。`),
      formula:
        mEntry?.formula ||
        `包围盒尺寸比 ≈ ${(np.bounds.max[0] - np.bounds.min[0]).toFixed(2)} × ${(np.bounds.max[1] - np.bounds.min[1]).toFixed(2)} × ${(np.bounds.max[2] - np.bounds.min[2]).toFixed(2)}`,
      specs:
        mEntry?.specs && mEntry.specs.length > 0
          ? mEntry.specs
          : [
              { label: '三角面片数', value: `${triCount.toLocaleString()} tris` },
              { label: '运动方式', value: motionDesc },
            ],
      courses:
        mEntry?.courses && mEntry.courses.length > 0
          ? mEntry.courses
          : ['工程制图与 CAD', '机械设计基础'],
      motion: mEntry?.motion,
    });

    runtimeParts.push({
      matrixIdx: pIdx,
      pivot: [cx, cy, cz],
      explodeVec,
      motion: mEntry?.motion,
    });

    void invTotalArea;
  }

  const shuffled = writer.finalizeAndShuffle();
  const modelName = manifest?.name || opts.defaultName;
  const pipeline =
    manifest?.pipeline ||
    (partMetas.length > 1
      ? partMetas
          .slice(0, 5)
          .map((p) => p.shortTag)
          .join(' → ') + (partMetas.length > 5 ? ` …共 ${partMetas.length} 部件` : '')
      : `${opts.sourceFormat.toUpperCase()} 单整体模型 · 20 万粒子扩散视图`);

  return {
    id: opts.id,
    name: modelName,
    category:
      manifest?.category ||
      `自定义导入 · ${opts.sourceFormat.toUpperCase()} (${partMetas.length} 部件)`,
    pipeline,
    sourceFormat: opts.sourceFormat,
    isSingleShellFallback,
    defaultYaw: manifest?.defaultYaw ?? -0.45,
    defaultPitch: manifest?.defaultPitch ?? 0.24,
    defaultZoom: manifest?.defaultZoom ?? 6.2,
    accentDot: partMetas[0]?.accentColor ?? '#38ebd6',
    parts: partMetas,
    runtimeParts,
    particleBuffer: shuffled.buffer as ArrayBuffer,
    particleCount,
    createdAt: Date.now(),
  };
}

export { PARTICLE_STRIDE };
