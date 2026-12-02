import { evaluateMeshTolerances } from './boreDetector.ts';
import { buildTriangleBvh, raycastOppositeWall } from './bvh.ts';
import { computeMeshBounds } from './geometryPrimitives.ts';
import { clamp, triangleNormalAndArea } from './math3d.ts';
import type { CadMesh, DiagnosticIssue, PrintabilityReport } from './types.ts';

export interface AnalysisOptions {
  overhangThresholdDeg?: number;
  thinWallThresholdMm?: number;
}

/**
 * Performs geometric DFM printability X-ray analysis on any Z-up CadMesh:
 * 1. Topological watertightness (open & non-manifold edge audit)
 * 2. Face normal vs +Z overhang angle (> 45° support alert)
 * 3. BVH inward-ray wall thickness (< 0.8 mm unprintable thin-wall alert)
 * 4. Bed contact footprint ratio (Z = minZ)
 * 5. M3 (Ø3.2mm) & 608 (Ø22.2mm) assembly tolerance safety check
 */
export function analyzePrintability(
  mesh: CadMesh,
  options: AnalysisOptions = {},
): PrintabilityReport {
  const overhangThresholdDeg = options.overhangThresholdDeg ?? 45.0;
  const thinWallThresholdMm = options.thinWallThresholdMm ?? 0.8;

  const { positions, indices } = mesh;
  const triCount = (indices.length / 3) | 0;
  const vertexCount = (positions.length / 3) | 0;
  const bounds = computeMeshBounds(mesh);

  const triNormals = new Float32Array(triCount * 3);
  const triAreas = new Float32Array(triCount);
  const triCentroids = new Float32Array(triCount * 3);
  const faceStatuses = new Uint8Array(triCount); // 0=safe, 1=overhang, 2=thin_wall, 3=both, 4=bed_contact
  const faceOverhangDegs = new Float32Array(triCount);
  const faceThicknessMm = new Float32Array(triCount);
  faceThicknessMm.fill(999);

  let surfaceAreaMm2 = 0;
  let signedVolumeMm3 = 0;

  // Canonicalize vertex positions at 1e-4 mm for edge-manifold checking across STL soups
  const posKeyMap = new Map<string, number>();
  const canonVertId = new Uint32Array(vertexCount);
  let nextCanonId = 0;
  for (let v = 0; v < vertexCount; v++) {
    const px = positions[v * 3];
    const py = positions[v * 3 + 1];
    const pz = positions[v * 3 + 2];
    const key = `${Math.round(px * 1e4)},${Math.round(py * 1e4)},${Math.round(pz * 1e4)}`;
    let cid = posKeyMap.get(key);
    if (cid === undefined) {
      cid = nextCanonId++;
      posKeyMap.set(key, cid);
    }
    canonVertId[v] = cid;
  }

  interface EdgeEntry {
    vA: number;
    vB: number;
    count: number;
  }
  const edgeMap = new Map<string, EdgeEntry>();

  const recordEdge = (origA: number, origB: number) => {
    const a = canonVertId[origA];
    const b = canonVertId[origB];
    if (a === b) return;
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = `${lo}:${hi}`;
    const existing = edgeMap.get(key);
    if (existing) {
      existing.count++;
    } else {
      edgeMap.set(key, { vA: origA, vB: origB, count: 1 });
    }
  };

  for (let t = 0; t < triCount; t++) {
    const ia = indices[t * 3];
    const ib = indices[t * 3 + 1];
    const ic = indices[t * 3 + 2];

    recordEdge(ia, ib);
    recordEdge(ib, ic);
    recordEdge(ic, ia);

    const ax = positions[ia * 3], ay = positions[ia * 3 + 1], az = positions[ia * 3 + 2];
    const bx = positions[ib * 3], by = positions[ib * 3 + 1], bz = positions[ib * 3 + 2];
    const cx = positions[ic * 3], cy = positions[ic * 3 + 1], cz = positions[ic * 3 + 2];

    const { nx, ny, nz, area } = triangleNormalAndArea(ax, ay, az, bx, by, bz, cx, cy, cz);
    triNormals[t * 3] = nx;
    triNormals[t * 3 + 1] = ny;
    triNormals[t * 3 + 2] = nz;
    triAreas[t] = area;
    surfaceAreaMm2 += area;

    triCentroids[t * 3] = (ax + bx + cx) / 3;
    triCentroids[t * 3 + 1] = (ay + by + cy) / 3;
    triCentroids[t * 3 + 2] = (az + bz + cz) / 3;

    // Signed tetrahedron volume contribution
    signedVolumeMm3 +=
      (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  const openEdgeList: number[] = [];
  const nonManifoldList: number[] = [];

  for (const entry of edgeMap.values()) {
    if (entry.count === 1) {
      openEdges++;
      openEdgeList.push(entry.vA, entry.vB);
    } else if (entry.count > 2) {
      nonManifoldEdges++;
      nonManifoldList.push(entry.vA, entry.vB);
    }
  }

  const volumeCm3 = Math.max(0, Math.abs(signedVolumeMm3) / 1000);
  const watertight =
    openEdges === 0 && nonManifoldEdges === 0 && triCount >= 4 && signedVolumeMm3 > 0;

  // Bed contact & Overhang detection
  const bedTolZ = bounds.min.z + 0.14;
  let bedContactFaceCount = 0;
  let bedContactAreaMm2 = 0;
  let overhangFaceCount = 0;
  let overhangAreaMm2 = 0;
  let maxOverhangDeg = 0;
  const overhangFaceIndices: number[] = [];

  for (let t = 0; t < triCount; t++) {
    const area = triAreas[t];
    if (area <= 1e-8) continue;
    const nz = triNormals[t * 3 + 2];

    const ia = indices[t * 3];
    const ib = indices[t * 3 + 1];
    const ic = indices[t * 3 + 2];
    const maxTriZ = Math.max(
      positions[ia * 3 + 2],
      positions[ib * 3 + 2],
      positions[ic * 3 + 2],
    );

    if (maxTriZ <= bedTolZ && nz <= -0.9) {
      faceStatuses[t] = 4; // bed contact
      bedContactFaceCount++;
      bedContactAreaMm2 += area;
      continue;
    }

    if (nz < -0.001) {
      // Angle from vertical (0° = vertical wall, 90° = flat downward ceiling)
      const deg = (Math.asin(clamp(-nz, 0, 1)) * 180) / Math.PI;
      faceOverhangDegs[t] = deg;
      if (deg > maxOverhangDeg) maxOverhangDeg = deg;
      if (deg > overhangThresholdDeg) {
        faceStatuses[t] = 1; // overhang
        overhangFaceCount++;
        overhangAreaMm2 += area;
        overhangFaceIndices.push(t);
      }
    }
  }

  // Thin-wall BVH raycast thickness measurement (< 0.8mm)
  const bvh = buildTriangleBvh(mesh, triNormals);
  let thinWallFaceCount = 0;
  let thinWallAreaMm2 = 0;
  let minThicknessMm: number | null = null;
  const thinWallFaceIndices: number[] = [];
  const rayCheckLimit = Math.max(thinWallThresholdMm * 1.5, 2.0);

  for (let t = 0; t < triCount; t++) {
    const area = triAreas[t];
    if (area <= 1e-8) continue;

    const nx = triNormals[t * 3];
    const ny = triNormals[t * 3 + 1];
    const nz = triNormals[t * 3 + 2];
    const cx = triCentroids[t * 3] - nx * 0.02;
    const cy = triCentroids[t * 3 + 1] - ny * 0.02;
    const cz = triCentroids[t * 3 + 2] - nz * 0.02;

    const hitDist = raycastOppositeWall(bvh, t, cx, cy, cz, -nx, -ny, -nz, rayCheckLimit, 0.62);
    if (hitDist !== null) {
      const measured = hitDist + 0.02;
      faceThicknessMm[t] = measured;
      if (measured > 0.03) {
        if (minThicknessMm === null || measured < minThicknessMm) {
          minThicknessMm = measured;
        }
        if (measured < thinWallThresholdMm) {
          thinWallFaceCount++;
          thinWallAreaMm2 += area;
          thinWallFaceIndices.push(t);
          faceStatuses[t] = faceStatuses[t] === 1 ? 3 : 2;
        }
      }
    }
  }

  const overhangRatio = surfaceAreaMm2 > 0 ? (overhangAreaMm2 / surfaceAreaMm2) * 100 : 0;
  const thinWallRatio = surfaceAreaMm2 > 0 ? (thinWallAreaMm2 / surfaceAreaMm2) * 100 : 0;
  const bedContactRatio = surfaceAreaMm2 > 0 ? (bedContactAreaMm2 / surfaceAreaMm2) * 100 : 0;

  const toleranceChecks = evaluateMeshTolerances(mesh);

  // Build plain-language diagnostic issues
  const issues: DiagnosticIssue[] = [];

  if (!watertight) {
    issues.push({
      id: 'watertight',
      severity: 'critical',
      category: 'watertight',
      titleZh: `模型不封闭（${openEdges} 处破洞边 / ${nonManifoldEdges} 处非流形边）`,
      titleEn: `Non-Watertight Mesh (${openEdges} open / ${nonManifoldEdges} non-manifold edges)`,
      detailZh:
        '切片软件无法判定内外实体边界，可能出现缺层、乱填或报错。请先修复破洞或用参数化模板重建。',
      detailEn:
        'Slicers cannot reliably determine inside/outside volume; repair open boundary edges before slicing.',
    });
  }

  if (overhangRatio > 1.5 || overhangFaceCount > 0) {
    const severe = overhangRatio > 8;
    issues.push({
      id: 'overhang',
      severity: severe ? 'critical' : 'warning',
      category: 'overhang',
      titleZh: `发现 ${overhangRatio.toFixed(1)}% 大于 45° 悬垂面（${overhangAreaMm2.toFixed(
        0,
      )} mm²）`,
      titleEn: `${overhangRatio.toFixed(1)}% Overhang Faces > 45° (${overhangAreaMm2.toFixed(
        0,
      )} mm²)`,
      detailZh: severe
        ? '橙红色区面朝下悬空且倾角超过 45°，直接打印会严重垂丝塌陷！点击「一键自动放平」或改小倒角即可大幅消除支撑。'
        : '存在轻微悬垂，可点击「一键自动放平」或把倒角调整为 ≤ 45° 实现无支撑干净打印。',
      detailEn: severe
        ? 'Orange-red faces exceed 45° overhang and will droop without supports. Click Auto-Orient or adjust chamfer ≤ 45°.'
        : 'Minor overhangs detected; Auto-Orient or keeping chamfers ≤ 45° allows support-free printing.',
    });
  }

  if (thinWallFaceCount > 0 && minThicknessMm !== null) {
    issues.push({
      id: 'thin_wall',
      severity: 'critical',
      category: 'thin_wall',
      titleZh: `检测到 < 0.8 mm 极薄壁危险区（最薄仅 ${minThicknessMm.toFixed(2)} mm）`,
      titleEn: `Thin Walls < 0.8 mm Detected (min ${minThicknessMm.toFixed(2)} mm)`,
      detailZh:
        '常规 0.4 mm 喷嘴打印双层壁至少需要 0.8 mm！深红色薄壁在切片时极易缺料断开，请将壁厚/弹片加厚至 ≥ 1.2 mm。',
      detailEn:
        'A 0.4 mm nozzle needs ≥ 0.8 mm for 2 perimeters. Deep-red walls may vanish or snap; thicken to ≥ 1.2 mm.',
    });
  }

  if (bedContactRatio < 2.5 || bedContactAreaMm2 < 18) {
    issues.push({
      id: 'bed_adhesion',
      severity: 'warning',
      category: 'bed_adhesion',
      titleZh: `热床接触面积偏小（仅 ${bedContactAreaMm2.toFixed(0)} mm²，占比 ${bedContactRatio.toFixed(
        1,
      )}%）`,
      titleEn: `Low Bed Adhesion Area (${bedContactAreaMm2.toFixed(0)} mm², ${bedContactRatio.toFixed(
        1,
      )}%)`,
      detailZh:
        '着床支撑面太窄容易打印中途翘边倒塌！建议点「一键自动放平」让最大平面贴紧 PEI 热床，或加 Brim 裙边。',
      detailEn:
        'Small bed contact risks warping or tip-over during printing; use Auto-Orient to lay the widest flat face down.',
    });
  }

  for (const tol of toleranceChecks) {
    if (tol.status !== 'pass') {
      issues.push({
        id: `tol_${tol.id}`,
        severity: tol.status === 'fail' ? 'critical' : 'warning',
        category: 'tolerance',
        titleZh: `${tol.label} 装配公差预警（实测 Ø${tol.actualMm.toFixed(2)} mm）`,
        titleEn: `${tol.label} Fit Warning (Ø${tol.actualMm.toFixed(2)} mm)`,
        detailZh: tol.adviceZh,
        detailEn: tol.adviceEn,
      });
    }
  }

  // Deterministic Printability Score (0..100)
  let score = 100;
  if (!watertight) score -= 35;
  if (overhangRatio > 0) score -= Math.min(35, overhangRatio * 1.45);
  if (thinWallFaceCount > 0) score -= Math.min(30, 8 + thinWallRatio * 1.8);
  if (bedContactRatio < 2.5 || bedContactAreaMm2 < 18) score -= 12;
  for (const tol of toleranceChecks) {
    if (tol.status === 'fail') score -= 14;
    else if (tol.status === 'warn') score -= 6;
  }
  score = Math.round(clamp(score, 0, 100));

  const hasCritical = issues.some((i) => i.severity === 'critical');
  const verdict: 'PASS' | 'WARN' | 'FAIL' = hasCritical || score < 70
    ? 'FAIL'
    : issues.length > 0 || score < 90
      ? 'WARN'
      : 'PASS';

  // Estimated PLA consumption (20% infill + 3 walls effective density factor ~ 0.42)
  const effectiveVolumeCm3 = volumeCm3 * 0.48;
  const estimatedFilamentGrams = Math.max(0.5, effectiveVolumeCm3 * 1.24);
  const estimatedPrintMinutes = Math.max(4, Math.round(effectiveVolumeCm3 * 2.8 + bounds.size.z * 0.65));

  return {
    triangleCount: triCount,
    vertexCount,
    bounds,
    surfaceAreaMm2,
    volumeCm3,
    estimatedFilamentGrams,
    estimatedPrintMinutes,
    watertight,
    openEdges,
    nonManifoldEdges,
    openEdgeIndices: new Uint32Array(openEdgeList),
    nonManifoldEdgeIndices: new Uint32Array(nonManifoldList),
    overhangThresholdDeg,
    overhangFaceCount,
    overhangAreaMm2,
    overhangRatio,
    maxOverhangDeg,
    overhangFaceIndices,
    thinWallThresholdMm,
    thinWallFaceCount,
    thinWallAreaMm2,
    thinWallRatio,
    minThicknessMm,
    thinWallFaceIndices,
    bedContactFaceCount,
    bedContactAreaMm2,
    bedContactRatio,
    faceStatuses,
    faceOverhangDegs,
    faceThicknessMm,
    toleranceChecks,
    score,
    verdict,
    issues,
  };
}
