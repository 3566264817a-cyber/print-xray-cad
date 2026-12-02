import { analyzePrintability } from './analyzer.ts';
import { transformAndGroundMesh } from './geometryPrimitives.ts';
import { getOrientationMatrix } from './math3d.ts';
import type {
  AutoOrientResult,
  CadMesh,
  OrientationCandidate,
  OrientationId,
  Vec3,
} from './types.ts';

const ORIENTATION_SPECS: ReadonlyArray<{
  id: OrientationId;
  labelZh: string;
  labelEn: string;
  eulerDeg: Vec3;
}> = [
  { id: '+Z', labelZh: '当前原朝向 (+Z)', labelEn: 'Current (+Z)', eulerDeg: { x: 0, y: 0, z: 0 } },
  { id: '-Z', labelZh: '底面翻转 180° (-Z)', labelEn: 'Flip 180° (-Z)', eulerDeg: { x: 180, y: 0, z: 0 } },
  { id: '+Y', labelZh: '前立面放平 (+Y)', labelEn: 'Lay +Y Flat', eulerDeg: { x: 90, y: 0, z: 0 } },
  { id: '-Y', labelZh: '后立面放平 (-Y)', labelEn: 'Lay -Y Flat', eulerDeg: { x: -90, y: 0, z: 0 } },
  { id: '+X', labelZh: '右侧面放平 (+X)', labelEn: 'Lay +X Flat', eulerDeg: { x: 0, y: -90, z: 0 } },
  { id: '-X', labelZh: '左侧面放平 (-X)', labelEn: 'Lay -X Flat', eulerDeg: { x: 0, y: 90, z: 0 } },
];

/**
 * Evaluates all 6 orthogonal print orientations and selects the one with
 * minimal >45° overhang area, largest PEI bed contact area, and lowest profile height.
 */
export function autoOrientMesh(mesh: CadMesh): AutoOrientResult {
  const candidates: OrientationCandidate[] = [];
  let bestIdx = 0;
  let bestCost = Infinity;
  let bestMesh = mesh;
  let bestReport = analyzePrintability(mesh);

  for (let i = 0; i < ORIENTATION_SPECS.length; i++) {
    const spec = ORIENTATION_SPECS[i];
    const mat = getOrientationMatrix(spec.id);
    const candidateMesh = transformAndGroundMesh(mesh, mat, true);
    const report = analyzePrintability(candidateMesh);

    // Cost function: heavily penalize overhang area, reward bed contact area, favor lower Z height.
    // Give tiny epsilon tie-breaker so +Z stays put when already optimal.
    const stabilityPenalty = report.bounds.size.z * 0.15;
    const stayBonus = spec.id === '+Z' ? -0.5 : 0;
    const cost =
      report.overhangAreaMm2 * 4.0 -
      report.bedContactAreaMm2 * 0.65 +
      stabilityPenalty +
      stayBonus;

    candidates.push({
      id: spec.id,
      labelZh: spec.labelZh,
      labelEn: spec.labelEn,
      rotationEulerDeg: spec.eulerDeg,
      overhangRatio: report.overhangRatio,
      overhangAreaMm2: report.overhangAreaMm2,
      bedContactAreaMm2: report.bedContactAreaMm2,
      bedContactRatio: report.bedContactRatio,
      heightMm: report.bounds.size.z,
      score: report.score,
    });

    if (cost < bestCost) {
      bestCost = cost;
      bestIdx = i;
      bestMesh = candidateMesh;
      bestReport = report;
    }
  }

  return {
    bestId: ORIENTATION_SPECS[bestIdx].id,
    changed: ORIENTATION_SPECS[bestIdx].id !== '+Z',
    orientedMesh: bestMesh,
    orientedReport: bestReport,
    candidates,
  };
}
