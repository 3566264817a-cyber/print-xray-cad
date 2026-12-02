import type { CadMesh } from './types.ts';

interface BvhNode {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  left: number; // child node index if count === 0, else start offset in triOrder
  right: number;
  count: number; // > 0 means leaf
}

export interface TriangleBvh {
  nodes: BvhNode[];
  triOrder: Uint32Array;
  positions: Float32Array;
  indices: Uint32Array;
  triNormals: Float32Array;
}

export function buildTriangleBvh(mesh: CadMesh, triNormals: Float32Array): TriangleBvh {
  const { positions, indices } = mesh;
  const triCount = (indices.length / 3) | 0;
  const triOrder = new Uint32Array(triCount);
  const triMinX = new Float32Array(triCount);
  const triMinY = new Float32Array(triCount);
  const triMinZ = new Float32Array(triCount);
  const triMaxX = new Float32Array(triCount);
  const triMaxY = new Float32Array(triCount);
  const triMaxZ = new Float32Array(triCount);
  const triCx = new Float32Array(triCount);
  const triCy = new Float32Array(triCount);
  const triCz = new Float32Array(triCount);

  for (let t = 0; t < triCount; t++) {
    triOrder[t] = t;
    const i0 = indices[t * 3] * 3;
    const i1 = indices[t * 3 + 1] * 3;
    const i2 = indices[t * 3 + 2] * 3;
    const ax = positions[i0], ay = positions[i0 + 1], az = positions[i0 + 2];
    const bx = positions[i1], by = positions[i1 + 1], bz = positions[i1 + 2];
    const cx = positions[i2], cy = positions[i2 + 1], cz = positions[i2 + 2];

    triMinX[t] = Math.min(ax, bx, cx);
    triMinY[t] = Math.min(ay, by, cy);
    triMinZ[t] = Math.min(az, bz, cz);
    triMaxX[t] = Math.max(ax, bx, cx);
    triMaxY[t] = Math.max(ay, by, cy);
    triMaxZ[t] = Math.max(az, bz, cz);
    triCx[t] = (ax + bx + cx) / 3;
    triCy[t] = (ay + by + cy) / 3;
    triCz[t] = (az + bz + cz) / 3;
  }

  const nodes: BvhNode[] = [];

  const buildNode = (start: number, count: number): number => {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let k = start; k < start + count; k++) {
      const t = triOrder[k];
      if (triMinX[t] < minX) minX = triMinX[t];
      if (triMinY[t] < minY) minY = triMinY[t];
      if (triMinZ[t] < minZ) minZ = triMinZ[t];
      if (triMaxX[t] > maxX) maxX = triMaxX[t];
      if (triMaxY[t] > maxY) maxY = triMaxY[t];
      if (triMaxZ[t] > maxZ) maxZ = triMaxZ[t];
    }

    const nodeIdx = nodes.length;
    nodes.push({ minX, minY, minZ, maxX, maxY, maxZ, left: start, right: -1, count });

    if (count <= 6) {
      return nodeIdx;
    }

    const dx = maxX - minX;
    const dy = maxY - minY;
    const dz = maxZ - minZ;
    const centroids = dx >= dy && dx >= dz ? triCx : dy >= dz ? triCy : triCz;
    const mid = (dx >= dy && dx >= dz ? minX + maxX : dy >= dz ? minY + maxY : minZ + maxZ) * 0.5;

    let i = start;
    let j = start + count - 1;
    while (i <= j) {
      if (centroids[triOrder[i]] < mid) {
        i++;
      } else {
        const tmp = triOrder[i];
        triOrder[i] = triOrder[j];
        triOrder[j] = tmp;
        j--;
      }
    }

    const leftCount = i - start;
    if (leftCount === 0 || leftCount === count) {
      const half = count >> 1;
      const leftIdx = buildNode(start, half);
      const rightIdx = buildNode(start + half, count - half);
      nodes[nodeIdx].count = 0;
      nodes[nodeIdx].left = leftIdx;
      nodes[nodeIdx].right = rightIdx;
      return nodeIdx;
    }

    const leftIdx = buildNode(start, leftCount);
    const rightIdx = buildNode(start + leftCount, count - leftCount);
    nodes[nodeIdx].count = 0;
    nodes[nodeIdx].left = leftIdx;
    nodes[nodeIdx].right = rightIdx;
    return nodeIdx;
  };

  if (triCount > 0) {
    buildNode(0, triCount);
  }

  return { nodes, triOrder, positions, indices, triNormals };
}

function intersectRayAabb(
  ox: number, oy: number, oz: number,
  invX: number, invY: number, invZ: number,
  node: BvhNode,
  maxT: number,
): boolean {
  const tx1 = (node.minX - ox) * invX;
  const tx2 = (node.maxX - ox) * invX;
  let tmin = Math.min(tx1, tx2);
  let tmax = Math.max(tx1, tx2);

  const ty1 = (node.minY - oy) * invY;
  const ty2 = (node.maxY - oy) * invY;
  tmin = Math.max(tmin, Math.min(ty1, ty2));
  tmax = Math.min(tmax, Math.max(ty1, ty2));

  const tz1 = (node.minZ - oz) * invZ;
  const tz2 = (node.maxZ - oz) * invZ;
  tmin = Math.max(tmin, Math.min(tz1, tz2));
  tmax = Math.min(tmax, Math.max(tz1, tz2));

  return tmax >= Math.max(0, tmin) && tmin <= maxT;
}

/**
 * Finds the nearest opposite-facing exit wall distance along `dir` within `maxDist`.
 * Skips triangles sharing vertices with `sourceTri` to prevent sharp-edge false positives.
 */
export function raycastOppositeWall(
  bvh: TriangleBvh,
  sourceTri: number,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  minOppositeDot = 0.62,
): number | null {
  if (bvh.nodes.length === 0) return null;

  const { nodes, triOrder, positions, indices, triNormals } = bvh;
  const s0 = indices[sourceTri * 3];
  const s1 = indices[sourceTri * 3 + 1];
  const s2 = indices[sourceTri * 3 + 2];

  const invX = Math.abs(dx) > 1e-12 ? 1 / dx : 1e12;
  const invY = Math.abs(dy) > 1e-12 ? 1 / dy : 1e12;
  const invZ = Math.abs(dz) > 1e-12 ? 1 / dz : 1e12;

  let bestT = maxDist;
  let found = false;

  const stack = [0];
  while (stack.length > 0) {
    const nodeIdx = stack.pop()!;
    const node = nodes[nodeIdx];
    if (!intersectRayAabb(ox, oy, oz, invX, invY, invZ, node, bestT)) continue;

    if (node.count > 0) {
      for (let k = node.left; k < node.left + node.count; k++) {
        const tIdx = triOrder[k];
        if (tIdx === sourceTri) continue;

        const i0 = indices[tIdx * 3];
        const i1 = indices[tIdx * 3 + 1];
        const i2 = indices[tIdx * 3 + 2];
        if (
          i0 === s0 || i0 === s1 || i0 === s2 ||
          i1 === s0 || i1 === s1 || i1 === s2 ||
          i2 === s0 || i2 === s1 || i2 === s2
        ) {
          continue;
        }

        // Opposite exit face has normal aligned with inward ray (dot(dir, hitNormal) > minOppositeDot)
        const hnx = triNormals[tIdx * 3];
        const hny = triNormals[tIdx * 3 + 1];
        const hnz = triNormals[tIdx * 3 + 2];
        if (dx * hnx + dy * hny + dz * hnz < minOppositeDot) continue;

        const ax = positions[i0 * 3], ay = positions[i0 * 3 + 1], az = positions[i0 * 3 + 2];
        const bx = positions[i1 * 3], by = positions[i1 * 3 + 1], bz = positions[i1 * 3 + 2];
        const cx = positions[i2 * 3], cy = positions[i2 * 3 + 1], cz = positions[i2 * 3 + 2];

        const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
        const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
        const px = dy * e2z - dz * e2y;
        const py = dz * e2x - dx * e2z;
        const pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-10) continue;

        const invDet = 1 / det;
        const tx = ox - ax, ty = oy - ay, tz = oz - az;
        const u = (tx * px + ty * py + tz * pz) * invDet;
        if (u < -1e-4 || u > 1 + 1e-4) continue;

        const qx = ty * e1z - tz * e1y;
        const qy = tz * e1x - tx * e1z;
        const qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * invDet;
        if (v < -1e-4 || u + v > 1 + 1e-4) continue;

        const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
        if (t > 0.02 && t < bestT) {
          bestT = t;
          found = true;
        }
      }
    } else {
      stack.push(node.left, node.right);
    }
  }

  return found ? bestT : null;
}
