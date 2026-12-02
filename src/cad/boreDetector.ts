import type { CadMesh, HoleFeature, ToleranceCheck } from './types.ts';

function evaluateFeatureTolerance(
  feat: HoleFeature,
  source: 'parametric' | 'detected',
): ToleranceCheck {
  if (feat.kind === 'M3') {
    // M3 screw nominal OD = 3.0mm; standard FDM clearance hole target = 3.15 ~ 3.40mm (comp +0.15~0.40mm)
    const comp = feat.actualDiameterMm - 3.0;
    let status: 'pass' | 'warn' | 'fail' = 'pass';
    let adviceZh = `孔径 Ø${feat.actualDiameterMm.toFixed(2)}mm（+0.${Math.round(comp * 100)
      .toString()
      .padStart(2, '0')}mm 补偿），M3 螺丝可顺滑穿入不拧花。`;
    let adviceEn = `Bore Ø${feat.actualDiameterMm.toFixed(2)}mm (+${comp.toFixed(
      2,
    )}mm clearance): clean M3 clearance fit without thread binding.`;

    if (comp < 0.149) {
      status = comp < 0.08 ? 'fail' : 'warn';
      adviceZh = `M3 孔仅 Ø${feat.actualDiameterMm.toFixed(2)}mm（补偿 < 0.15mm），FDM 热胀与挤出壁厚会令孔径偏小导致螺丝拧不进！建议增至 Ø3.20–3.35mm。`;
      adviceEn = `M3 bore Ø${feat.actualDiameterMm.toFixed(2)}mm (<0.15mm comp) is too tight for FDM perimeter bulge; increase to Ø3.20–3.35mm.`;
    } else if (comp > 0.405) {
      status = 'warn';
      adviceZh = `M3 孔径偏大（Ø${feat.actualDiameterMm.toFixed(2)}mm，补偿 > 0.40mm），紧固时螺丝容易偏心晃动，建议控制在 Ø3.15–3.40mm。`;
      adviceEn = `M3 bore Ø${feat.actualDiameterMm.toFixed(2)}mm (>0.40mm comp) may rattle; recommended range is Ø3.15–3.40mm.`;
    }

    return {
      id: feat.id,
      label: feat.label,
      kind: 'M3',
      nominalMm: 3.0,
      actualMm: feat.actualDiameterMm,
      compensationMm: comp,
      recommendedRangeMm: [3.15, 3.4],
      status,
      source,
      adviceZh,
      adviceEn,
    };
  }

  if (feat.kind === '608') {
    // 608 bearing OD = 22.0mm; recommended FDM bore = 22.15 ~ 22.40mm
    const comp = feat.actualDiameterMm - 22.0;
    let status: 'pass' | 'warn' | 'fail' = 'pass';
    let adviceZh = `608 轴承座孔 Ø${feat.actualDiameterMm.toFixed(2)}mm（补偿 +${comp.toFixed(
      2,
    )}mm），压装手感顺滑且不撑裂外圈座。`;
    let adviceEn = `608 bearing bore Ø${feat.actualDiameterMm.toFixed(2)}mm (+${comp.toFixed(
      2,
    )}mm): snug press/slip fit without cracking housing.`;

    if (comp < 0.149) {
      status = 'fail';
      adviceZh = `危险！608 轴承孔仅 Ø${feat.actualDiameterMm.toFixed(2)}mm（补偿 < 0.15mm），硬压极易把 PLA/PETG 轴承座撑裂！请放宽至 Ø22.20–22.35mm。`;
      adviceEn = `Critical: 608 bore Ø${feat.actualDiameterMm.toFixed(2)}mm (<0.15mm comp) risks cracking the housing on press-fit. Target Ø22.20–22.35mm.`;
    } else if (comp > 0.405) {
      status = 'warn';
      adviceZh = `608 轴承孔径偏松（Ø${feat.actualDiameterMm.toFixed(2)}mm，补偿 > 0.40mm），轴承外圈容易打滑空转。`;
      adviceEn = `608 bore Ø${feat.actualDiameterMm.toFixed(2)}mm (>0.40mm comp) is loose; outer race may spin in housing.`;
    }

    return {
      id: feat.id,
      label: feat.label,
      kind: '608',
      nominalMm: 22.0,
      actualMm: feat.actualDiameterMm,
      compensationMm: comp,
      recommendedRangeMm: [22.15, 22.4],
      status,
      source,
      adviceZh,
      adviceEn,
    };
  }

  const comp = feat.compensationMm;
  return {
    id: feat.id,
    label: feat.label,
    kind: feat.kind,
    nominalMm: feat.nominalDiameterMm,
    actualMm: feat.actualDiameterMm,
    compensationMm: comp,
    recommendedRangeMm: [feat.nominalDiameterMm + 0.15, feat.nominalDiameterMm + 0.4],
    status: comp < 0.149 || comp > 0.45 ? 'warn' : 'pass',
    source,
    adviceZh: `${feat.label} 实测孔径 Ø${feat.actualDiameterMm.toFixed(2)}mm（公差补偿 +${comp.toFixed(2)}mm）。`,
    adviceEn: `${feat.label} bore Ø${feat.actualDiameterMm.toFixed(2)}mm (+${comp.toFixed(2)}mm compensation).`,
  };
}

/**
 * Attempts to detect cylindrical inner bores (M3 / 608) along Z, Y, or X axes directly
 * from raw STL geometry by clustering inward-pointing curved facet normals.
 */
function detectBoresFromRawGeometry(mesh: CadMesh): HoleFeature[] {
  const { positions, indices } = mesh;
  const triCount = (indices.length / 3) | 0;
  if (triCount < 16) return [];

  interface Facet2D {
    u: number;
    v: number;
    nu: number;
    nv: number;
  }

  const detected: HoleFeature[] = [];
  const candidateTargets = [
    { kind: 'M3' as const, rMin: 1.4, rMax: 1.9, nominal: 3.0, label: 'STL 识别 M3 安装孔' },
    { kind: '608' as const, rMin: 10.7, rMax: 11.45, nominal: 22.0, label: 'STL 识别 608 轴承孔' },
  ];

  const axes = [
    { name: 'Z', axisVec: { x: 0, y: 0, z: 1 } },
    { name: 'Y', axisVec: { x: 0, y: 1, z: 0 } },
    { name: 'X', axisVec: { x: 1, y: 0, z: 0 } },
  ] as const;

  const foundKinds = new Set<string>();

  for (const ax of axes) {
    const facets: Facet2D[] = [];
    for (let t = 0; t < triCount; t++) {
      const i0 = indices[t * 3] * 3;
      const i1 = indices[t * 3 + 1] * 3;
      const i2 = indices[t * 3 + 2] * 3;
      const x0 = positions[i0], y0 = positions[i0 + 1], z0 = positions[i0 + 2];
      const x1 = positions[i1], y1 = positions[i1 + 1], z1 = positions[i1 + 2];
      const x2 = positions[i2], y2 = positions[i2 + 1], z2 = positions[i2 + 2];
      const rx = (y1 - y0) * (z2 - z0) - (z1 - z0) * (y2 - y0);
      const ry = (z1 - z0) * (x2 - x0) - (x1 - x0) * (z2 - z0);
      const rz = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
      const len = Math.hypot(rx, ry, rz);
      if (len < 1e-7) continue;

      const nx = rx / len;
      const ny = ry / len;
      const nz = rz / len;
      const cx = (x0 + x1 + x2) / 3;
      const cy = (y0 + y1 + y2) / 3;
      const cz = (z0 + z1 + z2) / 3;

      const alongAxis = ax.name === 'Z' ? nz : ax.name === 'Y' ? ny : nx;
      if (Math.abs(alongAxis) > 0.18) continue;

      const u = ax.name === 'Z' ? cx : ax.name === 'Y' ? cx : cy;
      const v = ax.name === 'Z' ? cy : ax.name === 'Y' ? cz : cz;
      const nuRaw = ax.name === 'Z' ? nx : ax.name === 'Y' ? nx : ny;
      const nvRaw = ax.name === 'Z' ? ny : ax.name === 'Y' ? nz : nz;
      const nLen = Math.hypot(nuRaw, nvRaw);
      if (nLen < 0.8) continue;

      facets.push({ u, v, nu: nuRaw / nLen, nv: nvRaw / nLen });
    }

    if (facets.length < 12) continue;

    for (const target of candidateTargets) {
      if (foundKinds.has(target.kind)) continue;
      const rMid = (target.rMin + target.rMax) * 0.5;
      const clusters: Array<{ sumU: number; sumV: number; count: number; pts: Facet2D[] }> = [];

      for (const f of facets) {
        const eu = f.u + f.nu * rMid;
        const ev = f.v + f.nv * rMid;
        let matched = false;
        for (const cl of clusters) {
          const cu = cl.sumU / cl.count;
          const cv = cl.sumV / cl.count;
          if (Math.hypot(eu - cu, ev - cv) < 1.2) {
            cl.sumU += eu;
            cl.sumV += ev;
            cl.count++;
            cl.pts.push(f);
            matched = true;
            break;
          }
        }
        if (!matched) {
          clusters.push({ sumU: eu, sumV: ev, count: 1, pts: [f] });
        }
      }

      for (const cl of clusters) {
        if (cl.count < 14) continue;
        const cu = cl.sumU / cl.count;
        const cv = cl.sumV / cl.count;
        let sumR = 0;
        let valid = 0;
        let octantMask = 0;
        const radii: number[] = [];
        for (const p of cl.pts) {
          const du = p.u - cu;
          const dv = p.v - cv;
          const dist = Math.hypot(du, dv);
          const dotIn = (-du * p.nu - dv * p.nv) / (dist || 1);
          if (dotIn > 0.9 && dist >= target.rMin * 0.92 && dist <= target.rMax * 1.08) {
            sumR += dist;
            radii.push(dist);
            valid++;
            const ang = Math.atan2(dv, du); // -PI..PI
            const oct = Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 8) & 7;
            octantMask |= 1 << oct;
          }
        }
        // Count covered octants (require >= 6 of 8 octants = >=270° circular bore wall)
        let octants = 0;
        for (let b = 0; b < 8; b++) {
          if ((octantMask >> b) & 1) octants++;
        }
        if (valid >= 14 && octants >= 6) {
          const avgR = sumR / valid;
          const maxDev = radii.reduce((m, r) => Math.max(m, Math.abs(r - avgR)), 0);
          if (maxDev > 0.35) continue;
          const dia = avgR * 2;
          detected.push({
            id: `detected_${target.kind}_${detected.length + 1}`,
            label: target.label,
            kind: target.kind,
            nominalDiameterMm: target.nominal,
            actualDiameterMm: dia,
            compensationMm: dia - target.nominal,
            center:
              ax.name === 'Z'
                ? { x: cu, y: cv, z: 0 }
                : ax.name === 'Y'
                  ? { x: cu, y: 0, z: cv }
                  : { x: 0, y: cu, z: cv },
            axis: { ...ax.axisVec },
            depthMm: 5,
          });
          foundKinds.add(target.kind);
          break;
        }
      }
    }
  }

  return detected;
}

export function evaluateMeshTolerances(mesh: CadMesh): ToleranceCheck[] {
  if (mesh.holeFeatures && mesh.holeFeatures.length > 0) {
    // Deduplicate identical kind+diameter labels to keep report concise
    const seen = new Set<string>();
    const checks: ToleranceCheck[] = [];
    for (const feat of mesh.holeFeatures) {
      const key = `${feat.kind}:${feat.label}:${feat.actualDiameterMm.toFixed(2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      checks.push(evaluateFeatureTolerance(feat, 'parametric'));
    }
    return checks;
  }

  const rawFeatures = detectBoresFromRawGeometry(mesh);
  return rawFeatures.map((f) => evaluateFeatureTolerance(f, 'detected'));
}
