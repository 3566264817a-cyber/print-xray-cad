import type { OrientationId, Vec3 } from './types.ts';

export function vec3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function length3(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function normalize3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len <= 1e-12) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function triangleNormalAndArea(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): { nx: number; ny: number; nz: number; area: number } {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const rx = aby * acz - abz * acy;
  const ry = abz * acx - abx * acz;
  const rz = abx * acy - aby * acx;
  const len = Math.hypot(rx, ry, rz);
  if (len <= 1e-12) {
    return { nx: 0, ny: 0, nz: 0, area: 0 };
  }
  return {
    nx: rx / len,
    ny: ry / len,
    nz: rz / len,
    area: 0.5 * len,
  };
}

/**
 * 3x3 orthogonal rotation matrices aligning each of the 6 cardinal face normals
 * onto +Z (so that face sits at the bottom or top cleanly) with det = +1.
 */
export function getOrientationMatrix(id: OrientationId): readonly [
  number, number, number,
  number, number, number,
  number, number, number,
] {
  switch (id) {
    case '+Z':
      // Identity
      return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    case '-Z':
      // Rotate 180 deg around X: (x, -y, -z)
      return [1, 0, 0, 0, -1, 0, 0, 0, -1];
    case '+Y':
      // Rotate +90 deg around X: +Y -> +Z, +Z -> -Y -> (x, -z, y)
      return [1, 0, 0, 0, 0, -1, 0, 1, 0];
    case '-Y':
      // Rotate -90 deg around X: -Y -> +Z -> (x, z, -y)
      return [1, 0, 0, 0, 0, 1, 0, -1, 0];
    case '+X':
      // Rotate -90 deg around Y: +X -> +Z -> (-z, y, x)
      return [0, 0, -1, 0, 1, 0, 1, 0, 0];
    case '-X':
      // Rotate +90 deg around Y: -X -> +Z -> (z, y, -x)
      return [0, 0, 1, 0, 1, 0, -1, 0, 0];
  }
}

export function applyMat3(
  m: readonly [number, number, number, number, number, number, number, number, number],
  x: number,
  y: number,
  z: number,
): Vec3 {
  return {
    x: m[0] * x + m[1] * y + m[2] * z,
    y: m[3] * x + m[4] * y + m[5] * z,
    z: m[6] * x + m[7] * y + m[8] * z,
  };
}
