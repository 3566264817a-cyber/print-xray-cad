import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { analyzePrintability } from './analyzer.ts';
import { autoOrientMesh } from './autoOrient.ts';
import { triangulatePolygon2D } from './earcut2d.ts';
import { exportBinaryStl, exportThreeMf } from './exporters.ts';
import {
  circleLoop,
  createBox,
  createHollowEnclosureZ,
  extrudePolygonZ,
  rectLoop,
} from './geometryPrimitives.ts';
import { evaluateSafeExpression, parseParametricScript, serializeParamsToScript } from './safeScript.ts';
import { parseStl } from './stlParser.ts';
import { getDefaultParams, getTemplateById, PARAMETRIC_TEMPLATES } from './templates.ts';

describe('PrintXrayCAD Geometry, DFM X-Ray & Exporter Suite', () => {
  it('triangulates a 2D plate with a 3x4 (12-hole) centrifuge grid cleanly', () => {
    const outer = rectLoop(0, 0, 90, 60);
    const holes = [];
    for (let ix = 0; ix < 4; ix++) {
      for (let iy = 0; iy < 3; iy++) {
        holes.push(circleLoop(-30 + ix * 20, -16 + iy * 16, 4.5, 16));
      }
    }
    const tri = triangulatePolygon2D(outer, holes);
    expect(tri.triangles.length / 3).toBeGreaterThan(200);

    const mesh = extrudePolygonZ(outer, holes, 0, 5, 'multi_hole_plate');
    const report = analyzePrintability(mesh);
    expect(report.watertight).toBe(true);
    expect(report.openEdges).toBe(0);
    expect(report.nonManifoldEdges).toBe(0);
  });

  it('guarantees all 14+ parametric templates generate closed watertight meshes', () => {
    expect(PARAMETRIC_TEMPLATES.length).toBeGreaterThanOrEqual(14);
    for (const tpl of PARAMETRIC_TEMPLATES) {
      const mesh = tpl.build(getDefaultParams(tpl));
      const report = analyzePrintability(mesh);
      expect(report.watertight, `${tpl.id} should be watertight`).toBe(true);
      expect(report.openEdges, `${tpl.id} openEdges`).toBe(0);
      expect(report.nonManifoldEdges, `${tpl.id} nonManifoldEdges`).toBe(0);
      expect(report.volumeCm3, `${tpl.id} positive volume`).toBeGreaterThan(0.1);
    }
  });

  it('preserves watertight manifold topology across Binary STL round-trip for hero parts', () => {
    for (const id of ['m3-snap-box', 'bearing-608-block', 'centrifuge-rack', 'helical-gear']) {
      const tpl = getTemplateById(id);
      const mesh = tpl.build(getDefaultParams(tpl));
      const stlBytes = exportBinaryStl(mesh);
      const parsed = parseStl(stlBytes, id);
      const report = analyzePrintability(parsed);
      expect(report.watertight, `${id} STL round-trip watertight`).toBe(true);
      expect(report.openEdges).toBe(0);
      expect(report.nonManifoldEdges).toBe(0);
    }
  });

  it('detects >45° overhangs accurately while excluding bed-contact bottom faces', () => {
    const simpleBox = createBox(-15, -15, 0, 15, 15, 15, 'cube');
    const cubeReport = analyzePrintability(simpleBox);
    expect(cubeReport.overhangFaceCount).toBe(0);
    expect(cubeReport.overhangRatio).toBe(0);
    expect(cubeReport.bedContactAreaMm2).toBeCloseTo(900, 1);

    const m3Box = getTemplateById('m3-snap-box');
    const upright = m3Box.build(getDefaultParams(m3Box));
    const report = analyzePrintability(upright);
    expect(report.overhangFaceCount).toBeGreaterThan(0);
    expect(report.overhangRatio).toBeGreaterThan(15);
    expect(report.maxOverhangDeg).toBeGreaterThan(60);
  });

  it('detects <0.8mm unprintable thin walls via BVH raycast and clears when thickened', () => {
    const thinWallBox = createHollowEnclosureZ(40, 40, 20, 0.55, 1.5, 2, 'thin_test');
    const thinReport = analyzePrintability(thinWallBox);
    expect(thinReport.thinWallFaceCount).toBeGreaterThan(0);
    expect(thinReport.minThicknessMm).not.toBeNull();
    expect(thinReport.minThicknessMm!).toBeLessThan(0.8);

    const thickWallBox = createHollowEnclosureZ(40, 40, 20, 1.8, 1.8, 2, 'thick_test');
    const thickReport = analyzePrintability(thickWallBox);
    expect(thickReport.thinWallFaceCount).toBe(0);
  });

  it('detects default 0.72mm flexure thin wall on compliant-clamp and fixes at 1.2mm', () => {
    const clampTpl = getTemplateById('compliant-clamp');
    const defaultMesh = clampTpl.build(getDefaultParams(clampTpl));
    const badReport = analyzePrintability(defaultMesh);
    expect(badReport.thinWallFaceCount).toBeGreaterThan(0);
    expect(badReport.minThicknessMm!).toBeLessThan(0.8);

    const fixedMesh = clampTpl.build({ ...getDefaultParams(clampTpl), flexureThickness: 1.2 });
    const goodReport = analyzePrintability(fixedMesh);
    expect(goodReport.thinWallFaceCount).toBe(0);
  });

  it('flags non-watertight open meshes with non-zero openEdges and FAIL verdict', () => {
    const box = createBox(0, 0, 0, 20, 20, 20, 'broken');
    // Remove 1 triangle to create a hole
    const broken = {
      ...box,
      indices: box.indices.slice(0, box.indices.length - 3),
    };
    const report = analyzePrintability(broken);
    expect(report.watertight).toBe(false);
    expect(report.openEdges).toBeGreaterThan(0);
    expect(report.verdict).toBe('FAIL');
  });

  it('evaluates 6 orthogonal orientations and eliminates overhangs via Auto-Orient', () => {
    const snapTpl = getTemplateById('m3-snap-box');
    const upright = snapTpl.build({ ...getDefaultParams(snapTpl), overhangAngle: 42 });
    const before = analyzePrintability(upright);
    expect(before.overhangRatio).toBeGreaterThan(15);

    const orient = autoOrientMesh(upright);
    expect(orient.candidates.length).toBe(6);
    expect(orient.changed).toBe(true);
    expect(orient.bestId).toBe('-Z');
    expect(orient.orientedReport.overhangRatio).toBeLessThan(1.5);
    expect(orient.orientedReport.bedContactAreaMm2).toBeGreaterThan(before.bedContactAreaMm2);
  });

  it('auto-orients bearing-608-block and phone-stand flat onto the PEI bed with ~0% overhang', () => {
    for (const id of ['bearing-608-block', 'phone-stand', 'cable-clip']) {
      const tpl = getTemplateById(id);
      const mesh = tpl.build(getDefaultParams(tpl));
      const before = analyzePrintability(mesh);
      const result = autoOrientMesh(mesh);
      expect(result.changed, `${id} should re-orient`).toBe(true);
      expect(result.orientedReport.overhangRatio, `${id} post-orient overhang`).toBeLessThan(
        before.overhangRatio,
      );
      expect(result.orientedReport.overhangRatio).toBeLessThan(2.5);
    }
  });

  it('audits M3 (Ø3.2mm) and 608 bearing (Ø22.2mm) assembly tolerances accurately', () => {
    const bearingTpl = getTemplateById('bearing-608-block');
    const tightMesh = bearingTpl.build({
      ...getDefaultParams(bearingTpl),
      bearingTolerance: 0.05,
      m3Tolerance: 0.05,
    });
    const tightReport = analyzePrintability(tightMesh);
    const tol608Tight = tightReport.toleranceChecks.find((c) => c.kind === '608');
    const tolM3Tight = tightReport.toleranceChecks.find((c) => c.kind === 'M3');
    expect(tol608Tight?.status).toBe('fail');
    expect(tolM3Tight?.status).toBe('fail');

    const goodMesh = bearingTpl.build({
      ...getDefaultParams(bearingTpl),
      bearingTolerance: 0.25,
      m3Tolerance: 0.25,
    });
    const goodReport = analyzePrintability(goodMesh);
    expect(goodReport.toleranceChecks.every((c) => c.status === 'pass')).toBe(true);
  });

  it('auto-detects M3 & 608 cylindrical bores even on raw imported Binary STL files', () => {
    const bearingTpl = getTemplateById('bearing-608-block');
    const oriented = autoOrientMesh(bearingTpl.build(getDefaultParams(bearingTpl))).orientedMesh;
    const rawStlMesh = parseStl(exportBinaryStl(oriented), 'raw_bearing.stl');
    expect(rawStlMesh.holeFeatures).toBeUndefined();

    const report = analyzePrintability(rawStlMesh);
    expect(report.toleranceChecks.some((c) => c.kind === '608')).toBe(true);
    expect(report.toleranceChecks.some((c) => c.kind === 'M3')).toBe(true);
  });

  it('parses ASCII STL as well as Binary STL accurately', () => {
    const asciiStl = `solid tri_prism
facet normal 0 0 -1
  outer loop
    vertex 0 0 0
    vertex 10 10 0
    vertex 10 0 0
  endloop
endfacet
facet normal 0 -1 0
  outer loop
    vertex 0 0 0
    vertex 10 0 0
    vertex 5 5 10
  endloop
endfacet
facet normal 1 0 0
  outer loop
    vertex 10 0 0
    vertex 10 10 0
    vertex 5 5 10
  endloop
endfacet
facet normal -0.707 0.707 0
  outer loop
    vertex 10 10 0
    vertex 0 0 0
    vertex 5 5 10
  endloop
endfacet
endsolid tri_prism`;
    const parsed = parseStl(new TextEncoder().encode(asciiStl), 'tetra.stl');
    const report = analyzePrintability(parsed);
    expect(report.triangleCount).toBe(4);
    expect(report.watertight).toBe(true);
    expect(report.openEdges).toBe(0);
  });

  it('exports valid OPC ZIP .3mf packages readable by fflate with millimeter units', () => {
    const tpl = getTemplateById('gridfinity-bin');
    const mesh = tpl.build(getDefaultParams(tpl));
    const bytes = exportThreeMf(mesh, 'Gridfinity Test');
    const unzipped = unzipSync(bytes);

    expect(Object.keys(unzipped)).toContain('[Content_Types].xml');
    expect(Object.keys(unzipped)).toContain('_rels/.rels');
    expect(Object.keys(unzipped)).toContain('3D/3dmodel.model');

    const modelXml = new TextDecoder().decode(unzipped['3D/3dmodel.model']);
    expect(modelXml).toContain('unit="millimeter"');
    expect(modelXml).toContain('<vertex ');
    expect(modelXml).toContain('<triangle ');
  });

  it('evaluates zero-eval safe parametric scripts and rejects code injection safely', () => {
    expect(evaluateSafeExpression('10 + 2 * (3 + 4)', {})).toBe(24);
    expect(evaluateSafeExpression('max(12, min(40, width * 0.5))', { width: 50 })).toBe(25);
    expect(() => evaluateSafeExpression('process.exit(1)', {})).toThrow();
    expect(() => evaluateSafeExpression('globalThis', {})).toThrow();

    const snap = getTemplateById('m3-snap-box');
    const scriptText = serializeParamsToScript(snap, getDefaultParams(snap), false);
    const parsed = parseParametricScript(
      `${scriptText}\nwallThickness = 1.8;\nheight = width * 0.5 + 2;`,
      PARAMETRIC_TEMPLATES,
      snap,
      getDefaultParams(snap),
    );
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.params.wallThickness).toBeCloseTo(1.8, 2);
    expect(parsed.params.height).toBeCloseTo(25, 2);
  });

  it('clamps out-of-range script parameters and reports structured warnings', () => {
    const snap = getTemplateById('m3-snap-box');
    const parsed = parseParametricScript(
      'part = "m3-snap-box";\nwallThickness = 99;\nunknownCmd();',
      PARAMETRIC_TEMPLATES,
      snap,
      getDefaultParams(snap),
    );
    expect(parsed.params.wallThickness).toBe(3.2);
    expect(parsed.warnings.length).toBeGreaterThan(0);
    expect(parsed.errors.length).toBeGreaterThan(0);
  });

  it('increases overhang ratio on helical-gear when helixAngleDeg exceeds 45 degrees', () => {
    const gearTpl = getTemplateById('helical-gear');
    const safeGear = gearTpl.build({ ...getDefaultParams(gearTpl), helixAngleDeg: 20 });
    const steepGear = gearTpl.build({ ...getDefaultParams(gearTpl), helixAngleDeg: 58 });
    const safeReport = analyzePrintability(safeGear);
    const steepReport = analyzePrintability(steepGear);
    expect(steepReport.overhangRatio).toBeGreaterThan(safeReport.overhangRatio);
  });

  it('produces zero false thin-wall alarms across all default safe templates', () => {
    for (const tpl of PARAMETRIC_TEMPLATES) {
      if (tpl.id === 'compliant-clamp') continue; // Intentionally defaults to 0.72mm flexure warning
      const report = analyzePrintability(tpl.build(getDefaultParams(tpl)));
      expect(report.thinWallFaceCount, `${tpl.id} default thinWallFaceCount`).toBe(0);
    }
  });

  it('detects gridfinity chamfer overhang when foot angle exceeds 45 degrees', () => {
    const gfTpl = getTemplateById('gridfinity-bin');
    const safeGf = analyzePrintability(gfTpl.build({ ...getDefaultParams(gfTpl), chamferAngle: 42 }));
    const steepGf = analyzePrintability(gfTpl.build({ ...getDefaultParams(gfTpl), chamferAngle: 68 }));
    expect(safeGf.overhangRatio).toBe(0);
    expect(steepGf.overhangRatio).toBeGreaterThan(2);
  });
});
