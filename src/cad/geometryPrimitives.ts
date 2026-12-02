import { signedArea2D, triangulatePolygon2D } from './earcut2d.ts';
import { applyMat3 } from './math3d.ts';
import type { CadMesh, HoleFeature, Vec2, Vec3 } from './types.ts';

function normalizeLoop(loop: readonly Vec2[], ccw: boolean): Vec2[] {
  const area = signedArea2D(loop);
  if ((area >= 0) === ccw) return loop.map((p) => ({ x: p.x, y: p.y }));
  return [...loop].reverse().map((p) => ({ x: p.x, y: p.y }));
}

export function rectLoop(
  cx: number,
  cy: number,
  width: number,
  depth: number,
  cornerRadius = 0,
  arcSegments = 6,
): Vec2[] {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const r = Math.max(0, Math.min(cornerRadius, hw * 0.9, hd * 0.9));
  if (r <= 1e-4) {
    return [
      { x: cx - hw, y: cy - hd },
      { x: cx + hw, y: cy - hd },
      { x: cx + hw, y: cy + hd },
      { x: cx - hw, y: cy + hd },
    ];
  }
  const corners = [
    { x: cx + hw - r, y: cy - hd + r, start: -Math.PI / 2 },
    { x: cx + hw - r, y: cy + hd - r, start: 0 },
    { x: cx - hw + r, y: cy + hd - r, start: Math.PI / 2 },
    { x: cx - hw + r, y: cy - hd + r, start: Math.PI },
  ];
  const pts: Vec2[] = [];
  for (const c of corners) {
    for (let i = 0; i <= arcSegments; i++) {
      const ang = c.start + (i / arcSegments) * (Math.PI / 2);
      pts.push({
        x: c.x + Math.cos(ang) * r,
        y: c.y + Math.sin(ang) * r,
      });
    }
  }
  return pts;
}

export function circleLoop(cx: number, cy: number, radius: number, segments = 28): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push({
      x: cx + Math.cos(a) * radius,
      y: cy + Math.sin(a) * radius,
    });
  }
  return pts;
}

export function slotLoop(
  cx: number,
  cy: number,
  length: number,
  width: number,
  segments = 12,
): Vec2[] {
  const r = width * 0.5;
  const span = Math.max(0, length * 0.5 - r);
  const pts: Vec2[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = -Math.PI / 2 + (i / segments) * Math.PI;
    pts.push({ x: cx + span + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  for (let i = 0; i <= segments; i++) {
    const a = Math.PI / 2 + (i / segments) * Math.PI;
    pts.push({ x: cx - span + Math.cos(a) * r, y: cy + Math.sin(a) * r });
  }
  return pts;
}

/**
 * Offsets a 2D CCW or CW polygon outward (+) or inward (-) by `delta` along averaged edge normals.
 */
export function offsetLoop(loop: readonly Vec2[], delta: number): Vec2[] {
  if (Math.abs(delta) < 1e-6) return loop.map((p) => ({ x: p.x, y: p.y }));
  const n = loop.length;
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = loop[(i - 1 + n) % n];
    const curr = loop[i];
    const next = loop[(i + 1) % n];

    const e1x = curr.x - prev.x;
    const e1y = curr.y - prev.y;
    const l1 = Math.hypot(e1x, e1y) || 1;
    const n1x = e1y / l1;
    const n1y = -e1x / l1;

    const e2x = next.x - curr.x;
    const e2y = next.y - curr.y;
    const l2 = Math.hypot(e2x, e2y) || 1;
    const n2x = e2y / l2;
    const n2y = -e2x / l2;

    const bx = n1x + n2x;
    const by = n1y + n2y;
    const bLen2 = bx * bx + by * by;
    if (bLen2 < 1e-6) {
      out.push({ x: curr.x + n1x * delta, y: curr.y + n1y * delta });
    } else {
      const scale = Math.min(2.5, 2 / Math.max(0.4, bLen2));
      out.push({ x: curr.x + bx * delta * scale * 0.5, y: curr.y + by * delta * scale * 0.5 });
    }
  }
  return out;
}

/**
 * Builds a guaranteed watertight indexed CadMesh by extruding a 2D polygon with holes from z0 to z1.
 * Supports optional independent bottom/top outer loops (with identical vertex counts) for tapered overhangs/chamfers!
 */
export function extrudePolygonZ(
  outerBottomInput: readonly Vec2[],
  holesInput: readonly (readonly Vec2[])[],
  z0: number,
  z1: number,
  name = 'solid',
  outerTopOverride?: readonly Vec2[],
): CadMesh {
  const outerBottom = normalizeLoop(outerBottomInput, true);
  const outerTop = outerTopOverride
    ? normalizeLoop(outerTopOverride, true)
    : outerBottom;
  const holes = holesInput
    .filter((h) => h.length >= 3)
    .map((h) => normalizeLoop(h, false));

  const bottomTri = triangulatePolygon2D(outerBottom, holes);
  const topTri = outerTopOverride
    ? triangulatePolygon2D(outerTop, holes)
    : bottomTri;

  // Build exact shared-vertex topology:
  // Bottom cap vertices + Top cap vertices.
  // Side walls connect outerBottom[i] -> outerTop[i], and hole[i] -> holeTop[i]
  // using the EXACT SAME vertex indices as the caps so openEdges === 0!
  const positions: number[] = [];
  const indices: number[] = [];

  const pushVertex = (x: number, y: number, z: number): number => {
    const idx = positions.length / 3;
    positions.push(x, y, z);
    return idx;
  };

  // Bottom vertices
  const botStart = 0;
  for (const v of bottomTri.vertices) {
    pushVertex(v.x, v.y, z0);
  }
  // Top vertices
  const topStart = positions.length / 3;
  for (const v of topTri.vertices) {
    pushVertex(v.x, v.y, z1);
  }

  // Bottom cap triangles (reversed winding for -Z normal)
  for (let i = 0; i < bottomTri.triangles.length; i += 3) {
    indices.push(
      botStart + bottomTri.triangles[i],
      botStart + bottomTri.triangles[i + 2],
      botStart + bottomTri.triangles[i + 1],
    );
  }

  // Top cap triangles (CCW for +Z normal)
  for (let i = 0; i < topTri.triangles.length; i += 3) {
    indices.push(
      topStart + topTri.triangles[i],
      topStart + topTri.triangles[i + 1],
      topStart + topTri.triangles[i + 2],
    );
  }

  // Outer side walls (CCW loop -> outward normal)
  const outerLen = outerBottom.length;
  for (let i = 0; i < outerLen; i++) {
    const next = (i + 1) % outerLen;
    const b0 = botStart + i;
    const b1 = botStart + next;
    const t0 = topStart + i;
    const t1 = topStart + next;
    indices.push(b0, b1, t1);
    indices.push(b0, t1, t0);
  }

  // Inner hole walls (CW loop -> normal points inward toward hole axis)
  let offset = outerLen;
  for (const hole of holes) {
    const hLen = hole.length;
    for (let i = 0; i < hLen; i++) {
      const next = (i + 1) % hLen;
      const b0 = botStart + offset + i;
      const b1 = botStart + offset + next;
      const t0 = topStart + offset + i;
      const t1 = topStart + offset + next;
      indices.push(b0, b1, t1);
      indices.push(b0, t1, t0);
    }
    offset += hLen;
  }

  return {
    name,
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
  };
}

/**
 * Extrudes a 2D profile defined in (X, Z) coordinates along the Y axis from y0 to y1.
 * Preserves det=+1 right-handed outward normals.
 */
export function extrudeProfileAlongY(
  outerXZ: readonly Vec2[],
  holesXZ: readonly (readonly Vec2[])[],
  y0: number,
  y1: number,
  name = 'profileY',
): CadMesh {
  // Build in (u=X, v=Z, w) with w from -y1 to -y0 so (u, -w, v) maps w to Y in [y0, y1]
  const raw = extrudePolygonZ(outerXZ, holesXZ, -y1, -y0, name);
  const pos = raw.positions;
  for (let i = 0; i < pos.length; i += 3) {
    const u = pos[i];
    const v = pos[i + 1];
    const w = pos[i + 2];
    pos[i] = u;
    pos[i + 1] = -w;
    pos[i + 2] = v;
  }
  return raw;
}

/**
 * Extrudes a 2D profile defined in (Y, Z) coordinates along the X axis from x0 to x1.
 * Cyclic permutation (u, v, w) -> (w, u, v) has det=+1.
 */
export function extrudeProfileAlongX(
  outerYZ: readonly Vec2[],
  holesYZ: readonly (readonly Vec2[])[],
  x0: number,
  x1: number,
  name = 'profileX',
): CadMesh {
  const raw = extrudePolygonZ(outerYZ, holesYZ, x0, x1, name);
  const pos = raw.positions;
  for (let i = 0; i < pos.length; i += 3) {
    const u = pos[i];
    const v = pos[i + 1];
    const w = pos[i + 2];
    pos[i] = w;
    pos[i + 1] = u;
    pos[i + 2] = v;
  }
  return raw;
}

export function createBox(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  name = 'box',
): CadMesh {
  const cx = (x0 + x1) * 0.5;
  const cy = (y0 + y1) * 0.5;
  return extrudePolygonZ(
    rectLoop(cx, cy, Math.abs(x1 - x0), Math.abs(y1 - y0)),
    [],
    Math.min(z0, z1),
    Math.max(z0, z1),
    name,
  );
}

export function createCylinderZ(
  cx: number,
  cy: number,
  z0: number,
  z1: number,
  radius: number,
  segments = 28,
  name = 'cylinder',
): CadMesh {
  return extrudePolygonZ(
    circleLoop(cx, cy, radius, segments),
    [],
    z0,
    z1,
    name,
  );
}

export function createTubeZ(
  cx: number,
  cy: number,
  z0: number,
  z1: number,
  innerRadius: number,
  outerRadius: number,
  segments = 32,
  name = 'tube',
): CadMesh {
  return extrudePolygonZ(
    circleLoop(cx, cy, outerRadius, segments),
    [circleLoop(cx, cy, innerRadius, segments)],
    z0,
    z1,
    name,
  );
}

/**
 * Watertight multi-layer helical gear extrusion with central bore hole.
 */
export function createHelicalExtrusionZ(
  outerRingInput: readonly Vec2[],
  holeRingInput: readonly Vec2[],
  z0: number,
  z1: number,
  layers: number,
  totalTwistRad: number,
  name = 'helical',
): CadMesh {
  const outer = normalizeLoop(outerRingInput, true);
  const hole = normalizeLoop(holeRingInput, false);
  const baseTri = triangulatePolygon2D(outer, [hole]);

  const positions: number[] = [];
  const indices: number[] = [];
  const vertsPerLayer = baseTri.vertices.length;

  for (let l = 0; l <= layers; l++) {
    const t = l / layers;
    const z = z0 + (z1 - z0) * t;
    const angle = totalTwistRad * t;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    for (const v of baseTri.vertices) {
      positions.push(v.x * cosA - v.y * sinA, v.x * sinA + v.y * cosA, z);
    }
  }

  // Bottom cap (layer 0)
  for (let i = 0; i < baseTri.triangles.length; i += 3) {
    indices.push(
      baseTri.triangles[i],
      baseTri.triangles[i + 2],
      baseTri.triangles[i + 1],
    );
  }

  // Top cap (layer = layers)
  const topOffset = layers * vertsPerLayer;
  for (let i = 0; i < baseTri.triangles.length; i += 3) {
    indices.push(
      topOffset + baseTri.triangles[i],
      topOffset + baseTri.triangles[i + 1],
      topOffset + baseTri.triangles[i + 2],
    );
  }

  // Side walls between consecutive layers
  const oLen = outer.length;
  const hLen = hole.length;
  for (let l = 0; l < layers; l++) {
    const bBase = l * vertsPerLayer;
    const tBase = (l + 1) * vertsPerLayer;

    for (let i = 0; i < oLen; i++) {
      const next = (i + 1) % oLen;
      indices.push(bBase + i, bBase + next, tBase + next);
      indices.push(bBase + i, tBase + next, tBase + i);
    }
    for (let i = 0; i < hLen; i++) {
      const next = (i + 1) % hLen;
      indices.push(bBase + oLen + i, bBase + oLen + next, tBase + oLen + next);
      indices.push(bBase + oLen + i, tBase + oLen + next, tBase + oLen + i);
    }
  }

  return {
    name,
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
  };
}

/**
 * Merges multiple watertight meshes into one mesh cleanly preserving each shell's index manifold.
 */
export function mergeMeshes(
  meshes: readonly CadMesh[],
  name = 'assembly',
  holeFeatures: HoleFeature[] = [],
): CadMesh {
  let totalPos = 0;
  let totalIdx = 0;
  for (const m of meshes) {
    totalPos += m.positions.length;
    totalIdx += m.indices.length;
  }

  const positions = new Float32Array(totalPos);
  const indices = new Uint32Array(totalIdx);

  let posOffset = 0;
  let idxOffset = 0;
  let vertOffset = 0;

  for (const m of meshes) {
    positions.set(m.positions, posOffset);
    for (let i = 0; i < m.indices.length; i++) {
      indices[idxOffset + i] = m.indices[i] + vertOffset;
    }
    posOffset += m.positions.length;
    idxOffset += m.indices.length;
    vertOffset += m.positions.length / 3;
  }

  const combinedHoles = [...holeFeatures];
  for (const m of meshes) {
    if (m.holeFeatures) combinedHoles.push(...m.holeFeatures);
  }

  return {
    name,
    positions,
    indices,
    holeFeatures: combinedHoles.length > 0 ? combinedHoles : undefined,
  };
}

export function translateMesh(mesh: CadMesh, dx: number, dy: number, dz: number): CadMesh {
  const positions = new Float32Array(mesh.positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = mesh.positions[i] + dx;
    positions[i + 1] = mesh.positions[i + 1] + dy;
    positions[i + 2] = mesh.positions[i + 2] + dz;
  }
  const holeFeatures = mesh.holeFeatures?.map((h) => ({
    ...h,
    center: { x: h.center.x + dx, y: h.center.y + dy, z: h.center.z + dz },
  }));
  return {
    name: mesh.name,
    positions,
    indices: new Uint32Array(mesh.indices),
    holeFeatures,
  };
}

export function transformAndGroundMesh(
  mesh: CadMesh,
  mat3: readonly [number, number, number, number, number, number, number, number, number],
  centerXY = true,
): CadMesh {
  const positions = new Float32Array(mesh.positions.length);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;

  for (let i = 0; i < positions.length; i += 3) {
    const p = applyMat3(mat3, mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]);
    positions[i] = p.x;
    positions[i + 1] = p.y;
    positions[i + 2] = p.z;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z;
  }

  const dx = centerXY ? -(minX + maxX) * 0.5 : 0;
  const dy = centerXY ? -(minY + maxY) * 0.5 : 0;
  const dz = Number.isFinite(minZ) ? -minZ : 0;

  for (let i = 0; i < positions.length; i += 3) {
    positions[i] += dx;
    positions[i + 1] += dy;
    positions[i + 2] += dz;
  }

  const holeFeatures = mesh.holeFeatures?.map((h) => {
    const c = applyMat3(mat3, h.center.x, h.center.y, h.center.z);
    const a = applyMat3(mat3, h.axis.x, h.axis.y, h.axis.z);
    return {
      ...h,
      center: { x: c.x + dx, y: c.y + dy, z: c.z + dz },
      axis: a,
    };
  });

  return {
    name: mesh.name,
    positions,
    indices: new Uint32Array(mesh.indices),
    holeFeatures,
  };
}

/**
 * Generates a single seamless watertight manifold hollow enclosure (no internal coplanar faces!).
 * Every edge has exact topological degree 2 even across Binary STL round-trip.
 */
export function createHollowEnclosureZ(
  outerW: number,
  outerD: number,
  totalH: number,
  wallThickness: number,
  floorThickness: number,
  cornerRadius = 2.5,
  name = 'enclosure',
): CadMesh {
  const safeWall = Math.max(0.35, Math.min(wallThickness, outerW * 0.42, outerD * 0.42));
  const safeFloor = Math.max(0.4, Math.min(floorThickness, totalH * 0.8));

  const outer = normalizeLoop(rectLoop(0, 0, outerW, outerD, cornerRadius), true);
  const innerW = Math.max(2, outerW - 2 * safeWall);
  const innerD = Math.max(2, outerD - 2 * safeWall);
  const innerR = Math.max(0, cornerRadius - safeWall);
  const innerCCW = normalizeLoop(rectLoop(0, 0, innerW, innerD, innerR), true);
  const innerCW = [...innerCCW].reverse();

  const botTri = triangulatePolygon2D(outer, []);
  const rimTri = triangulatePolygon2D(outer, [innerCW]);
  const innerFloorTri = triangulatePolygon2D(innerCCW, []);

  // Vertex layout:
  // 0 .. outer.length-1                  : outerBot (z = 0)
  // outer.length .. 2*outer.length-1     : outerTop (z = totalH)
  // 2*outer.length .. +innerCW.length-1  : innerTop (z = totalH, matching rimTri outer+hole order)
  // +innerCW.length .. +2*innerCW.length : innerFloor (z = safeFloor, same vertex order as innerCW)
  const oLen = outer.length;
  const iLen = innerCW.length;

  const positions: number[] = [];
  for (const p of outer) positions.push(p.x, p.y, 0); // botStart = 0
  for (const p of outer) positions.push(p.x, p.y, totalH); // topOuterStart = oLen
  for (const p of innerCW) positions.push(p.x, p.y, totalH); // topInnerStart = 2*oLen
  for (const p of innerCW) positions.push(p.x, p.y, safeFloor); // floorInnerStart = 2*oLen + iLen

  const botStart = 0;
  const topOuterStart = oLen;
  const topInnerStart = 2 * oLen;
  const floorInnerStart = 2 * oLen + iLen;

  const indices: number[] = [];

  // 1. Bottom cap (-Z)
  for (let i = 0; i < botTri.triangles.length; i += 3) {
    indices.push(
      botStart + botTri.triangles[i],
      botStart + botTri.triangles[i + 2],
      botStart + botTri.triangles[i + 1],
    );
  }

  // 2. Outer wall (z = 0 -> totalH)
  for (let i = 0; i < oLen; i++) {
    const next = (i + 1) % oLen;
    indices.push(botStart + i, botStart + next, topOuterStart + next);
    indices.push(botStart + i, topOuterStart + next, topOuterStart + i);
  }

  // 3. Top rim (+Z, rimTri vertices are [...outer, ...innerCW], starting right at topOuterStart!)
  for (let i = 0; i < rimTri.triangles.length; i += 3) {
    indices.push(
      topOuterStart + rimTri.triangles[i],
      topOuterStart + rimTri.triangles[i + 1],
      topOuterStart + rimTri.triangles[i + 2],
    );
  }

  // 4. Inner cavity wall (safeFloor -> totalH, innerCW order so normals point inward into cavity)
  for (let i = 0; i < iLen; i++) {
    const next = (i + 1) % iLen;
    indices.push(floorInnerStart + i, floorInnerStart + next, topInnerStart + next);
    indices.push(floorInnerStart + i, topInnerStart + next, topInnerStart + i);
  }

  // 5. Inner cavity floor (+Z)
  // Note: innerFloorTri uses innerCCW = reversed innerCW, so index k in innerCCW is (iLen - 1 - k) in innerCW!
  for (let i = 0; i < innerFloorTri.triangles.length; i += 3) {
    const a = floorInnerStart + (iLen - 1 - innerFloorTri.triangles[i]);
    const b = floorInnerStart + (iLen - 1 - innerFloorTri.triangles[i + 1]);
    const c = floorInnerStart + (iLen - 1 - innerFloorTri.triangles[i + 2]);
    indices.push(a, b, c);
  }

  return {
    name,
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
  };
}

/**
 * Creates a tapered triangular/trapezoidal overhang flange protruding from a side wall
 * where `overhangAngleDeg` (from vertical: 0=vertical, 90=horizontal shelf) sets the slope!
 */
export function createOverhangLipAlongX(
  xAttach: number,
  directionX: 1 | -1,
  y0: number,
  y1: number,
  zBottom: number,
  zTop: number,
  protrusion: number,
  overhangAngleDeg: number,
  name = 'overhang_lip',
): CadMesh {
  const clampedAngle = Math.max(5, Math.min(89.5, overhangAngleDeg));
  const slopeRise =
    clampedAngle >= 89
      ? 0.02
      : Math.min(zTop - zBottom - 0.8, protrusion / Math.tan((clampedAngle * Math.PI) / 180));
  const zSlopeEnd = zBottom + Math.max(0.02, slopeRise);
  const xTip = xAttach + directionX * protrusion;

  // Profile in (X, Z)
  const profile: Vec2[] =
    directionX > 0
      ? [
          { x: xAttach, y: zBottom },
          { x: xTip, y: zSlopeEnd },
          { x: xTip, y: zTop },
          { x: xAttach, y: zTop },
        ]
      : [
          { x: xAttach, y: zBottom },
          { x: xAttach, y: zTop },
          { x: xTip, y: zTop },
          { x: xTip, y: zSlopeEnd },
        ];

  return extrudeProfileAlongY(profile, [], y0, y1, name);
}

/**
 * Helper to create a mounting ear with a real M3/M4 hole cleanly punched through.
 */
export function createMountingEarZ(
  cx: number,
  cy: number,
  earWidth: number,
  earDepth: number,
  z0: number,
  z1: number,
  holeDiameterMm: number,
  name = 'ear',
): CadMesh {
  const outer = rectLoop(cx, cy, earWidth, earDepth, Math.min(earWidth, earDepth) * 0.35, 5);
  const holeR = Math.min(holeDiameterMm * 0.5, Math.min(earWidth, earDepth) * 0.42);
  const hole = circleLoop(cx, cy, holeR, 24);
  return extrudePolygonZ(outer, [hole], z0, z1, name);
}

export function createGridRectArray(
  countX: number,
  countY: number,
  pitchX: number,
  pitchY: number,
): Vec2[] {
  const pts: Vec2[] = [];
  const startX = -((countX - 1) * pitchX) * 0.5;
  const startY = -((countY - 1) * pitchY) * 0.5;
  for (let ix = 0; ix < countX; ix++) {
    for (let iy = 0; iy < countY; iy++) {
      pts.push({ x: startX + ix * pitchX, y: startY + iy * pitchY });
    }
  }
  return pts;
}

export function computeMeshBounds(mesh: CadMesh): { min: Vec3; max: Vec3; size: Vec3 } {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    if (p[i] < minX) minX = p[i];
    if (p[i] > maxX) maxX = p[i];
    if (p[i + 1] < minY) minY = p[i + 1];
    if (p[i + 1] > maxY) maxY = p[i + 1];
    if (p[i + 2] < minZ) minZ = p[i + 2];
    if (p[i + 2] > maxZ) maxZ = p[i + 2];
  }
  if (!Number.isFinite(minX)) {
    return {
      min: { x: 0, y: 0, z: 0 },
      max: { x: 0, y: 0, z: 0 },
      size: { x: 0, y: 0, z: 0 },
    };
  }
  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
    size: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ },
  };
}

export function normalizeMeshToOriginAndBed(mesh: CadMesh): CadMesh {
  const bounds = computeMeshBounds(mesh);
  const cx = (bounds.min.x + bounds.max.x) * 0.5;
  const cy = (bounds.min.y + bounds.max.y) * 0.5;
  return translateMesh(mesh, -cx, -cy, -bounds.min.z);
}
