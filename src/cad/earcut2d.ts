import type { Vec2 } from './types.ts';

export function signedArea2D(ring: readonly Vec2[]): number {
  let area = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function ensureWinding(ring: readonly Vec2[], ccw: boolean): Vec2[] {
  const area = signedArea2D(ring);
  const isCcw = area >= 0;
  if (isCcw === ccw) {
    return ring.map((p) => ({ x: p.x, y: p.y }));
  }
  return [...ring].reverse().map((p) => ({ x: p.x, y: p.y }));
}

function cross2D(a: Vec2, b: Vec2, c: Vec2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function pointInTriangle2D(p: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const c1 = cross2D(a, b, p);
  const c2 = cross2D(b, c, p);
  const c3 = cross2D(c, a, p);
  return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9;
}

function pointInPolygon2D(p: Vec2, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > p.y !== yj > p.y &&
      p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Bridges a CW hole ring into a CCW outer ring by finding a mutually visible vertex pair.
 */
function bridgeHoleIntoOuter(outer: Vec2[], hole: Vec2[]): Vec2[] {
  // Find rightmost vertex M on hole
  let mIdx = 0;
  for (let i = 1; i < hole.length; i++) {
    if (hole[i].x > hole[mIdx].x || (hole[i].x === hole[mIdx].x && hole[i].y > hole[mIdx].y)) {
      mIdx = i;
    }
  }
  const m = hole[mIdx];

  // Cast +X ray from M to find closest intersection with outer boundary
  let bestX = Infinity;
  let bestEdgeIdx = -1;
  let hitVertexIdx = -1;

  for (let i = 0; i < outer.length; i++) {
    const a = outer[i];
    const b = outer[(i + 1) % outer.length];
    if (Math.abs(a.y - m.y) < 1e-9 && a.x >= m.x - 1e-9) {
      if (a.x < bestX) {
        bestX = a.x;
        hitVertexIdx = i;
        bestEdgeIdx = i;
      }
      continue;
    }
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    if (m.y >= minY - 1e-9 && m.y <= maxY + 1e-9 && Math.abs(b.y - a.y) > 1e-12) {
      const t = (m.y - a.y) / (b.y - a.y);
      if (t >= -1e-9 && t <= 1 + 1e-9) {
        const ix = a.x + t * (b.x - a.x);
        if (ix >= m.x - 1e-9 && ix < bestX) {
          bestX = ix;
          bestEdgeIdx = i;
          hitVertexIdx = -1;
        }
      }
    }
  }

  let visibleIdx = 0;
  if (hitVertexIdx >= 0) {
    visibleIdx = hitVertexIdx;
  } else if (bestEdgeIdx >= 0) {
    const a = outer[bestEdgeIdx];
    const b = outer[(bestEdgeIdx + 1) % outer.length];
    const pIdx = a.x >= b.x ? bestEdgeIdx : (bestEdgeIdx + 1) % outer.length;
    const p = outer[pIdx];
    const rayHit: Vec2 = { x: bestX, y: m.y };

    // Check if any reflex vertex inside triangle (m, rayHit, p) blocks visibility
    let bestAngle = Infinity;
    let bestDist = Infinity;
    let chosen = pIdx;

    for (let i = 0; i < outer.length; i++) {
      if (i === pIdx) continue;
      const v = outer[i];
      if (v.x < m.x - 1e-9) continue;
      // Check triangle containment (regardless of winding)
      const areaCheck = cross2D(m, rayHit, p);
      const inside =
        areaCheck >= 0
          ? pointInTriangle2D(v, m, rayHit, p)
          : pointInTriangle2D(v, m, p, rayHit);
      if (inside) {
        const prev = outer[(i - 1 + outer.length) % outer.length];
        const next = outer[(i + 1) % outer.length];
        const isReflex = cross2D(prev, v, next) < 1e-9;
        if (isReflex) {
          const dx = v.x - m.x;
          const dy = v.y - m.y;
          const ang = Math.atan2(Math.abs(dy), Math.max(1e-9, dx));
          const dist = dx * dx + dy * dy;
          if (ang < bestAngle - 1e-9 || (Math.abs(ang - bestAngle) <= 1e-9 && dist < bestDist)) {
            bestAngle = ang;
            bestDist = dist;
            chosen = i;
          }
        }
      }
    }
    visibleIdx = chosen;
  } else {
    // Fallback: closest vertex on outer
    let minD = Infinity;
    for (let i = 0; i < outer.length; i++) {
      const dx = outer[i].x - m.x;
      const dy = outer[i].y - m.y;
      const d = dx * dx + dy * dy;
      if (d < minD) {
        minD = d;
        visibleIdx = i;
      }
    }
  }

  // Splice hole into outer at visibleIdx -> m -> hole... -> m -> visibleIdx
  const result: Vec2[] = [];
  for (let i = 0; i <= visibleIdx; i++) {
    result.push(outer[i]);
  }
  for (let k = 0; k <= hole.length; k++) {
    result.push(hole[(mIdx + k) % hole.length]);
  }
  for (let i = visibleIdx; i < outer.length; i++) {
    result.push(outer[i]);
  }
  return result;
}

/**
 * Triangulates a simple 2D polygon (with optional holes) using ear clipping.
 * Returns triangle index triples into the combined vertex list `[...outer, ...holes.flat()]`
 * or newly produced clean vertex coordinates + triangle indices.
 */
export function triangulatePolygon2D(
  outerRing: readonly Vec2[],
  holeRings: readonly (readonly Vec2[])[] = [],
): { vertices: Vec2[]; triangles: number[] } {
  const outer = ensureWinding(outerRing, true);
  const holes = holeRings
    .filter((h) => h.length >= 3 && Math.abs(signedArea2D(h)) > 1e-8)
    .map((h) => ensureWinding(h, false));

  // Build vertex table for exact index tracking across bridges!
  // We keep each distinct input vertex once, and represent bridge duplication via indices.
  const vertices: Vec2[] = [];
  const outerIndices: number[] = [];
  for (const p of outer) {
    outerIndices.push(vertices.length);
    vertices.push(p);
  }

  const holeData = holes.map((h) => {
    let maxX = -Infinity;
    const indices: number[] = [];
    for (const p of h) {
      if (p.x > maxX) maxX = p.x;
      indices.push(vertices.length);
      vertices.push(p);
    }
    return { ring: h, indices, maxX };
  });

  // Sort holes from rightmost maxX to leftmost so bridges never cross unprocessed holes
  holeData.sort((a, b) => b.maxX - a.maxX);

  let mergedCoords = outer.map((p, idx) => ({ p, idx }));

  for (const h of holeData) {
    // Only bridge if hole is actually inside outer polygon
    if (!pointInPolygon2D(h.ring[0], mergedCoords.map((item) => item.p))) {
      continue;
    }
    const bridged = bridgeHoleIntoOuter(
      mergedCoords.map((c) => c.p),
      h.ring,
    );
    // Map each bridged coordinate back to its exact vertex index (closest match)
    const allSources = [
      ...mergedCoords,
      ...h.ring.map((p, i) => ({ p, idx: h.indices[i] })),
    ];
    mergedCoords = bridged.map((bp) => {
      let best = allSources[0];
      let bestD = Infinity;
      for (const s of allSources) {
        const d = (s.p.x - bp.x) ** 2 + (s.p.y - bp.y) ** 2;
        if (d < bestD) {
          bestD = d;
          best = s;
        }
      }
      return { p: bp, idx: best.idx };
    });
  }

  // Run Ear Clipping on index ring
  const poly = mergedCoords.map((c) => c.idx);
  const triangles: number[] = [];

  // Remove immediate duplicate consecutive indices
  const cleanPoly: number[] = [];
  for (const idx of poly) {
    if (cleanPoly.length === 0 || cleanPoly[cleanPoly.length - 1] !== idx) {
      cleanPoly.push(idx);
    }
  }
  if (cleanPoly.length > 1 && cleanPoly[0] === cleanPoly[cleanPoly.length - 1]) {
    cleanPoly.pop();
  }

  let guard = cleanPoly.length * cleanPoly.length + 10;
  while (cleanPoly.length >= 3 && guard-- > 0) {
    if (cleanPoly.length === 3) {
      const a = vertices[cleanPoly[0]];
      const b = vertices[cleanPoly[1]];
      const c = vertices[cleanPoly[2]];
      if (Math.abs(cross2D(a, b, c)) > 1e-9) {
        triangles.push(cleanPoly[0], cleanPoly[1], cleanPoly[2]);
      }
      break;
    }

    let earFound = false;
    const n = cleanPoly.length;
    for (let i = 0; i < n; i++) {
      const iPrev = (i - 1 + n) % n;
      const iNext = (i + 1) % n;
      const ia = cleanPoly[iPrev];
      const ib = cleanPoly[i];
      const ic = cleanPoly[iNext];
      const a = vertices[ia];
      const b = vertices[ib];
      const c = vertices[ic];

      if (cross2D(a, b, c) <= 1e-9) continue; // Reflex or collinear

      let containsVertex = false;
      for (let j = 0; j < n; j++) {
        if (j === iPrev || j === i || j === iNext) continue;
        const ij = cleanPoly[j];
        if (ij === ia || ij === ib || ij === ic) continue;
        if (pointInTriangle2D(vertices[ij], a, b, c)) {
          containsVertex = true;
          break;
        }
      }

      if (!containsVertex) {
        triangles.push(ia, ib, ic);
        cleanPoly.splice(i, 1);
        earFound = true;
        break;
      }
    }

    if (!earFound) {
      // Degenerate fallback: clip smallest positive-area ear
      let bestI = -1;
      let bestArea = Infinity;
      for (let i = 0; i < n; i++) {
        const iPrev = (i - 1 + n) % n;
        const iNext = (i + 1) % n;
        const area = cross2D(
          vertices[cleanPoly[iPrev]],
          vertices[cleanPoly[i]],
          vertices[cleanPoly[iNext]],
        );
        if (area > 1e-9 && area < bestArea) {
          bestArea = area;
          bestI = i;
        }
      }
      if (bestI >= 0) {
        const iPrev = (bestI - 1 + n) % n;
        const iNext = (bestI + 1) % n;
        triangles.push(cleanPoly[iPrev], cleanPoly[bestI], cleanPoly[iNext]);
        cleanPoly.splice(bestI, 1);
      } else {
        break;
      }
    }
  }

  return { vertices, triangles };
}
