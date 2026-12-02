import {
  circleLoop,
  createBox,
  createHelicalExtrusionZ,
  createHollowEnclosureZ,
  createOverhangLipAlongX,
  extrudePolygonZ,
  extrudeProfileAlongX,
  extrudeProfileAlongY,
  mergeMeshes,
  normalizeMeshToOriginAndBed,
  rectLoop,
  transformAndGroundMesh,
} from './geometryPrimitives.ts';
import { signedArea2D, triangulatePolygon2D } from './earcut2d.ts';
import { getOrientationMatrix } from './math3d.ts';
import type { CadMesh, HoleFeature, TemplateDefinition, Vec2 } from './types.ts';

function buildM3SnapBox(p: Record<string, number>): CadMesh {
  const length = p.length ?? 68;
  const width = p.width ?? 46;
  const height = p.height ?? 22;
  const wall = p.wallThickness ?? 1.4;
  const overhangAngle = p.overhangAngle ?? 42;
  const m3Tol = p.m3Tolerance ?? 0.25;

  const floorT = Math.max(0.5, Math.min(wall + 0.3, 2.4));
  const shell = createHollowEnclosureZ(length, width, height, wall, floorT, 3.2, 'box_shell');

  // Side snap-fit latch overhangs protruding on +/-X near the rim
  const lipProtrude = 3.2;
  const lipZ0 = Math.max(floorT + 2, height - 7.5);
  const lipZ1 = Math.max(lipZ0 + 2.2, height - 1.4);
  const latchSpanY = Math.min(width * 0.44, 18);

  const lipRight = createOverhangLipAlongX(
    length * 0.5 - 0.012,
    1,
    -latchSpanY * 0.5,
    latchSpanY * 0.5,
    lipZ0,
    lipZ1,
    lipProtrude,
    overhangAngle,
    'latch_right',
  );
  const lipLeft = createOverhangLipAlongX(
    -length * 0.5 + 0.012,
    -1,
    -latchSpanY * 0.5,
    latchSpanY * 0.5,
    lipZ0,
    lipZ1,
    lipProtrude,
    overhangAngle,
    'latch_left',
  );

  // 4 corner M3 screw mounting ears flush near the roof rim (0.012mm micro-weld avoids thin-wall overlap artifacts)
  const earW = 9.0;
  const earD = 9.0;
  const m3Dia = 3.0 + m3Tol;
  const earX = length * 0.5 + earW * 0.5 - 0.012;
  const earY = width * 0.5 - earD * 0.5 - 0.25;
  const earZ0 = 0.012;
  const earZ1 = Math.min(height - 0.2, 4.2);

  const earCenters: Array<[number, number]> = [
    [earX, earY],
    [earX, -earY],
    [-earX, earY],
    [-earX, -earY],
  ];

  const ears: CadMesh[] = [];
  const holes: HoleFeature[] = [];
  earCenters.forEach(([cx, cy], idx) => {
    const outer = rectLoop(cx, cy, earW, earD, 2.4, 5);
    const hole = circleLoop(cx, cy, m3Dia * 0.5, 22);
    ears.push(extrudePolygonZ(outer, [hole], earZ0, earZ1, `m3_ear_${idx}`));
    holes.push({
      id: `m3_ear_${idx}`,
      label: 'M3 盒体安装孔',
      kind: 'M3',
      nominalDiameterMm: 3.0,
      actualDiameterMm: m3Dia,
      compensationMm: m3Tol,
      center: { x: cx, y: cy, z: (earZ0 + earZ1) * 0.5 },
      axis: { x: 0, y: 0, z: 1 },
      depthMm: earZ1 - earZ0,
    });
  });

  // Modelled in "cover-cap upright" assembly orientation (-Z flipped relative to bed-flat roof)
  // so the hollow ceiling + latch shelves show clear >45° X-ray overhang until Auto-Oriented!
  const uprightShell = mergeMeshes([shell, lipRight, lipLeft, ...ears], 'm3-snap-box', holes);
  return transformAndGroundMesh(uprightShell, getOrientationMatrix('-Z'), true);
}

function buildBearing608Block(p: Record<string, number>): CadMesh {
  const blockLength = p.blockLength ?? 58;
  const thickness = p.thickness ?? 12;
  const bearingTol = p.bearingTolerance ?? 0.25;
  const m3Tol = p.m3Tolerance ?? 0.25;
  const flangeH = p.flangeHeight ?? 32;

  const boreDia = 22.0 + bearingTol;
  const m3Dia = 3.0 + m3Tol;
  const boreR = boreDia * 0.5;
  const bossR = boreR + 5.2;
  const baseH = 7.5;
  const boreCenterZ = Math.max(bossR + 3.2, flangeH * 0.52);

  // Build monolithic pillow-block 2D profile in (X, Z) extruded along Y!
  // Includes arch around 608 bearing + two stepped base mounting wings.
  const halfL = blockLength * 0.5;
  const outerProfile: Vec2[] = [
    { x: -halfL, y: 0 },
    { x: halfL, y: 0 },
    { x: halfL, y: baseH },
    { x: bossR + 2.5, y: baseH + 1.8 },
  ];
  const archPts = 18;
  for (let i = 0; i <= archPts; i++) {
    const a = (i / archPts) * Math.PI;
    outerProfile.push({
      x: Math.cos(a) * bossR,
      y: boreCenterZ + Math.sin(a) * bossR,
    });
  }
  outerProfile.push({ x: -(bossR + 2.5), y: baseH + 1.8 });
  outerProfile.push({ x: -halfL, y: baseH });

  const boreHole = circleLoop(0, boreCenterZ, boreR, 36);
  const blockMain = extrudeProfileAlongY(
    outerProfile,
    [boreHole],
    -thickness * 0.5,
    thickness * 0.5,
    'bearing_block_body',
  );

  // Two vertical M3 mounting bolt bosses along the base wings (z = 0..baseH)
  const boltOffsetX = halfL - 6.8;
  const holes: HoleFeature[] = [
    {
      id: 'bore_608',
      label: '608 轴承外圈孔',
      kind: '608',
      nominalDiameterMm: 22.0,
      actualDiameterMm: boreDia,
      compensationMm: bearingTol,
      center: { x: 0, y: 0, z: boreCenterZ },
      axis: { x: 0, y: 1, z: 0 },
      depthMm: thickness,
    },
  ];

  // Flush-backed M3 bolt pads aligned to y = -thickness/2 (so Auto-Orient laying on -Y gives 0% overhang & massive flat bed contact!)
  const boltPads: CadMesh[] = [];
  const padProtrude = 4.6;
  const padDepth = thickness + padProtrude;
  const padCenterY = padProtrude * 0.5; // yMin = -thickness*0.5 flush with blockMain back face!
  for (const sign of [-1, 1] as const) {
    const cx = sign * boltOffsetX;
    const pad = extrudePolygonZ(
      rectLoop(cx, padCenterY, 10.5, padDepth, 0, 2),
      [circleLoop(cx, padCenterY, m3Dia * 0.5, 22)],
      0.012,
      baseH - 0.15,
      `bolt_pad_${sign}`,
    );
    boltPads.push(pad);
    holes.push({
      id: `m3_mount_${sign}`,
      label: 'M3 底座固定孔',
      kind: 'M3',
      nominalDiameterMm: 3.0,
      actualDiameterMm: m3Dia,
      compensationMm: m3Tol,
      center: { x: cx, y: padCenterY, z: baseH * 0.5 },
      axis: { x: 0, y: 0, z: 1 },
      depthMm: baseH,
    });
  }

  // Modelled in upright shaft-horizontal pillow-block pose (upper bore arch shows overhang;
  // Auto-Orient lays flush back face -Y flat on bed so the Ø22.2mm bore prints vertically with 0% overhang!)
  const combined = mergeMeshes([blockMain, ...boltPads], 'bearing-608-block', holes);
  return normalizeMeshToOriginAndBed(combined);
}

function buildCentrifugeRack(p: Record<string, number>): CadMesh {
  const cols = Math.round(p.cols ?? 4);
  const rows = Math.round(p.rows ?? 2);
  const holeDia = p.holeDiameter ?? 11.2;
  const wall = p.wallThickness ?? 1.8;
  const height = p.height ?? 34;

  const pitch = holeDia + 5.5;
  const plateW = cols * pitch + 14;
  const plateD = rows * pitch + 14;
  const deckT = Math.max(0.6, wall + 1.0);

  const holes2D: Vec2[][] = [];
  const holesMeta: HoleFeature[] = [];
  const startX = -((cols - 1) * pitch) * 0.5;
  const startY = -((rows - 1) * pitch) * 0.5;

  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const cx = startX + c * pitch;
      const cy = startY + r * pitch;
      holes2D.push(circleLoop(cx, cy, holeDia * 0.5, 20));
      holesMeta.push({
        id: `tube_${c}_${r}`,
        label: '离心管孔位',
        kind: 'tube',
        nominalDiameterMm: 11.0,
        actualDiameterMm: holeDia,
        compensationMm: holeDia - 11.0,
        center: { x: cx, y: cy, z: height - deckT * 0.5 },
        axis: { x: 0, y: 0, z: 1 },
        depthMm: deckT,
      });
    }
  }

  const topDeck = extrudePolygonZ(
    rectLoop(0, 0, plateW, plateD, 4, 5),
    holes2D,
    height - deckT,
    height,
    'top_deck',
  );

  const bottomT = Math.max(0.6, wall + 0.8);
  const bottomDeck = extrudePolygonZ(
    rectLoop(0, 0, plateW, plateD, 4, 5),
    [],
    0,
    bottomT,
    'bottom_deck',
  );

  const legW = Math.max(0.65, wall + 1.2);
  const legLeft = createBox(
    -plateW * 0.5 + 0.25,
    -plateD * 0.5 + 1.2,
    bottomT - 0.012,
    -plateW * 0.5 + 0.25 + legW,
    plateD * 0.5 - 1.2,
    height - deckT + 0.012,
    'leg_left',
  );
  const legRight = createBox(
    plateW * 0.5 - 0.25 - legW,
    -plateD * 0.5 + 1.2,
    bottomT - 0.012,
    plateW * 0.5 - 0.25,
    plateD * 0.5 - 1.2,
    height - deckT + 0.012,
    'leg_right',
  );

  return normalizeMeshToOriginAndBed(
    mergeMeshes([bottomDeck, topDeck, legLeft, legRight], 'centrifuge-rack', holesMeta),
  );
}

function buildGridfinityBin(p: Record<string, number>): CadMesh {
  const unitsX = Math.round(p.unitsX ?? 2);
  const unitsY = Math.round(p.unitsY ?? 1);
  const heightMm = p.heightMm ?? 28;
  const wall = p.wallThickness ?? 1.4;
  const chamferAngle = p.chamferAngle ?? 45;
  const m3Tol = p.m3Tolerance ?? 0.22;

  const outerW = unitsX * 42 - 0.5;
  const outerD = unitsY * 42 - 0.5;
  const footH = 4.2;
  const maxInset = Math.min((outerW - 14) * 0.42, (outerD - 14) * 0.42);
  const inset = Math.min(maxInset, footH * Math.tan((Math.min(78, chamferAngle) * Math.PI) / 180));
  const safeWall = Math.max(0.35, Math.min(wall, outerW * 0.4, outerD * 0.4));
  const floorZ = footH + Math.max(0.4, safeWall * 0.5);

  const ensureCcw = (loop: Vec2[]): Vec2[] =>
    signedArea2D(loop) >= 0 ? loop : [...loop].reverse();

  const topR = 4.6;
  const botR = Math.max(0.4, topR - inset);
  const outerBot = ensureCcw(rectLoop(0, 0, outerW - 2 * inset, outerD - 2 * inset, botR, 4));
  const outerMid = ensureCcw(rectLoop(0, 0, outerW, outerD, topR, 4));
  const innerCCW = ensureCcw(rectLoop(0, 0, outerW - 2 * safeWall, outerD - 2 * safeWall, Math.max(0.4, topR - safeWall), 4));
  const innerCW = [...innerCCW].reverse();

  const botTri = triangulatePolygon2D(outerBot, []);
  const rimTri = triangulatePolygon2D(outerMid, [innerCW]);
  const innerFloorTri = triangulatePolygon2D(innerCCW, []);

  const oLen = outerMid.length;
  const iLen = innerCW.length;
  const positions: number[] = [];
  for (const pt of outerBot) positions.push(pt.x, pt.y, 0); // 0
  for (const pt of outerMid) positions.push(pt.x, pt.y, footH); // oLen
  for (const pt of outerMid) positions.push(pt.x, pt.y, heightMm); // 2*oLen
  for (const pt of innerCW) positions.push(pt.x, pt.y, heightMm); // 3*oLen
  for (const pt of innerCW) positions.push(pt.x, pt.y, floorZ); // 3*oLen + iLen

  const botStart = 0;
  const midStart = oLen;
  const topOuterStart = 2 * oLen;
  const topInnerStart = 3 * oLen;
  const floorInnerStart = 3 * oLen + iLen;
  const indices: number[] = [];

  for (let i = 0; i < botTri.triangles.length; i += 3) {
    indices.push(botStart + botTri.triangles[i], botStart + botTri.triangles[i + 2], botStart + botTri.triangles[i + 1]);
  }
  for (let i = 0; i < oLen; i++) {
    const next = (i + 1) % oLen;
    indices.push(botStart + i, botStart + next, midStart + next);
    indices.push(botStart + i, midStart + next, midStart + i);
    indices.push(midStart + i, midStart + next, topOuterStart + next);
    indices.push(midStart + i, topOuterStart + next, topOuterStart + i);
  }
  for (let i = 0; i < rimTri.triangles.length; i += 3) {
    indices.push(topOuterStart + rimTri.triangles[i], topOuterStart + rimTri.triangles[i + 1], topOuterStart + rimTri.triangles[i + 2]);
  }
  for (let i = 0; i < iLen; i++) {
    const next = (i + 1) % iLen;
    indices.push(floorInnerStart + i, floorInnerStart + next, topInnerStart + next);
    indices.push(floorInnerStart + i, topInnerStart + next, topInnerStart + i);
  }
  for (let i = 0; i < innerFloorTri.triangles.length; i += 3) {
    indices.push(
      floorInnerStart + (iLen - 1 - innerFloorTri.triangles[i]),
      floorInnerStart + (iLen - 1 - innerFloorTri.triangles[i + 1]),
      floorInnerStart + (iLen - 1 - innerFloorTri.triangles[i + 2]),
    );
  }

  const m3Dia = 3.0 + m3Tol;
  const holes: HoleFeature[] = [
    {
      id: 'gf_m3_corner',
      label: 'Gridfinity 底座 M3 定位孔',
      kind: 'M3',
      nominalDiameterMm: 3.0,
      actualDiameterMm: m3Dia,
      compensationMm: m3Tol,
      center: { x: outerW * 0.5 - 8, y: outerD * 0.5 - 8, z: 2.4 },
      axis: { x: 0, y: 0, z: 1 },
      depthMm: 4.0,
    },
  ];

  return normalizeMeshToOriginAndBed({
    name: 'gridfinity-bin',
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    holeFeatures: holes,
  });
}

function buildCompliantClamp(p: Record<string, number>): CadMesh {
  const length = p.length ?? 72;
  const height = p.height ?? 14;
  const flexT = p.flexureThickness ?? 0.72; // Defaults below 0.8mm to demonstrate deep-red thin-wall X-ray!
  const jawGap = p.jawGap ?? 4.0;
  const armW = p.wallThickness ?? 3.0;

  // Monolithic C-clamp with slender compliant flexure bridge on the left spine
  const halfLen = length * 0.5;
  const outerH = 28;
  const halfH = outerH * 0.5;
  const jawTipGap = Math.max(1.2, jawGap);
  const innerSpineX = -halfLen + flexT;
  const jawBaseX = halfLen - 14;

  const profile: Vec2[] = [
    { x: -halfLen, y: -halfH },
    { x: halfLen, y: -halfH },
    { x: halfLen, y: -jawTipGap * 0.5 },
    { x: jawBaseX, y: -jawTipGap * 0.5 },
    { x: jawBaseX, y: -halfH + armW + 1.5 },
    { x: innerSpineX, y: -halfH + armW + 1.5 },
    { x: innerSpineX, y: halfH - armW - 1.5 },
    { x: jawBaseX, y: halfH - armW - 1.5 },
    { x: jawBaseX, y: jawTipGap * 0.5 },
    { x: halfLen, y: jawTipGap * 0.5 },
    { x: halfLen, y: halfH },
    { x: -halfLen, y: halfH },
  ];

  const mesh = extrudePolygonZ(profile, [], 0, height, 'compliant-clamp');
  return normalizeMeshToOriginAndBed(mesh);
}

function buildHelicalGear(p: Record<string, number>): CadMesh {
  const teeth = Math.round(p.teeth ?? 18);
  const mod = p.moduleMm ?? 2.2;
  const thickness = p.thickness ?? 14;
  const helixAngleDeg = p.helixAngleDeg ?? 32;
  const boreTol = p.boreTolerance ?? 0.25;

  const pitchR = (teeth * mod) * 0.5;
  const outerR = pitchR + mod * 0.95;
  const rootR = Math.max(8, pitchR - mod * 1.15);
  const boreDia = Math.min(rootR * 1.2, teeth >= 22 ? 22.0 + boreTol : 3.0 + boreTol);
  const is608 = boreDia > 18;

  const gearRing: Vec2[] = [];
  const stepsPerTooth = 6;
  const totalSteps = teeth * stepsPerTooth;
  for (let i = 0; i < totalSteps; i++) {
    const phase = (i % stepsPerTooth) / stepsPerTooth;
    const angle = (i / totalSteps) * Math.PI * 2;
    let r = rootR;
    if (phase >= 0.16 && phase < 0.34) {
      r = rootR + ((phase - 0.16) / 0.18) * (outerR - rootR);
    } else if (phase >= 0.34 && phase < 0.62) {
      r = outerR;
    } else if (phase >= 0.62 && phase < 0.8) {
      r = outerR - ((phase - 0.62) / 0.18) * (outerR - rootR);
    }
    gearRing.push({ x: Math.cos(angle) * r, y: Math.sin(angle) * r });
  }

  const twistRad = (thickness * Math.tan((helixAngleDeg * Math.PI) / 180)) / Math.max(4, pitchR);
  const layers = Math.max(10, Math.round(thickness * 0.9));
  const mesh = createHelicalExtrusionZ(
    gearRing,
    circleLoop(0, 0, boreDia * 0.5, 28),
    0,
    thickness,
    layers,
    twistRad,
    'helical-gear',
  );

  mesh.holeFeatures = [
    {
      id: 'gear_bore',
      label: is608 ? '608 齿轮中心轴承孔' : 'M3 电机轴锁孔',
      kind: is608 ? '608' : 'M3',
      nominalDiameterMm: is608 ? 22.0 : 3.0,
      actualDiameterMm: boreDia,
      compensationMm: boreTol,
      center: { x: 0, y: 0, z: thickness * 0.5 },
      axis: { x: 0, y: 0, z: 1 },
      depthMm: thickness,
    },
  ];

  return normalizeMeshToOriginAndBed(mesh);
}

function buildPhoneStand(p: Record<string, number>): CadMesh {
  const width = p.width ?? 64;
  const height = p.height ?? 68;
  const tiltAngle = p.tiltAngle ?? 54; // Overhang angle from vertical (54° reclining = 36° ergonomic screen tilt)
  const wall = p.wallThickness ?? 3.2;
  const lipH = p.lipHeight ?? 13;

  const rad = (Math.min(72, Math.max(20, tiltAngle)) * Math.PI) / 180;
  const dxBack = (height - wall) * Math.tan(rad);

  // Side profile in (X, Z) extruded along Y: upright standing pose has >45° overhang backrest!
  // Auto-Orient lays it flat on Y so overhang becomes 0%!
  const xFront = 24;
  const xPivot = xFront - 16;
  const topX = xPivot - dxBack;
  const xBackFoot = Math.min(-34, topX * 0.72);

  const profile: Vec2[] = [
    { x: xBackFoot, y: 0 },
    { x: xFront, y: 0 },
    { x: xFront, y: lipH },
    { x: xFront - wall, y: lipH },
    { x: xFront - wall, y: wall },
    { x: xPivot, y: wall },
    { x: topX + wall * 1.25, y: height },
    { x: topX, y: height },
    { x: xPivot - wall * 1.25, y: wall },
    { x: xBackFoot, y: wall },
  ];

  return normalizeMeshToOriginAndBed(
    extrudeProfileAlongY(profile, [], -width * 0.5, width * 0.5, 'phone-stand'),
  );
}

function buildCableClip(p: Record<string, number>): CadMesh {
  const slots = Math.round(p.slots ?? 3);
  const cableDia = p.cableDiameter ?? 6.2;
  const wall = p.wallThickness ?? 2.0;
  const depth = p.depth ?? 18;
  const openingGap = p.openingGap ?? 3.6;

  const pitch = cableDia + wall * 2.1;
  const totalW = slots * pitch + wall * 2;
  const baseH = Math.max(0.6, wall + 0.8);
  const outerH = baseH + cableDia + wall * 1.5;
  const startX = -totalW * 0.5;

  const profile: Vec2[] = [
    { x: startX, y: 0 },
    { x: -startX, y: 0 },
    { x: -startX, y: outerH },
  ];

  // Top comb teeth forming overhanging retention barbs in upright pose
  for (let i = slots - 1; i >= 0; i--) {
    const cx = startX + wall + i * pitch + pitch * 0.5;
    const halfCav = cableDia * 0.5;
    const halfGap = Math.min(halfCav - 0.6, openingGap * 0.5);

    profile.push({ x: cx + halfGap, y: outerH });
    profile.push({ x: cx + halfGap, y: outerH - wall });
    profile.push({ x: cx + halfCav, y: outerH - wall });
    profile.push({ x: cx + halfCav, y: baseH });
    profile.push({ x: cx - halfCav, y: baseH });
    profile.push({ x: cx - halfCav, y: outerH - wall });
    profile.push({ x: cx - halfGap, y: outerH - wall });
    profile.push({ x: cx - halfGap, y: outerH });
    if (i > 0) {
      profile.push({ x: cx - pitch * 0.5, y: outerH });
    }
  }

  profile.push({ x: startX, y: outerH });

  return normalizeMeshToOriginAndBed(
    extrudeProfileAlongY(profile, [], -depth * 0.5, depth * 0.5, 'cable-clip'),
  );
}

function buildFanDuct4010(p: Record<string, number>): CadMesh {
  const ductLen = p.ductLength ?? 42;
  const width = p.width ?? 28;
  const wall = p.wallThickness ?? 1.2;
  const slopeAngle = p.slopeAngleDeg ?? 58;
  const m3Tol = p.m3Tolerance ?? 0.25;

  const m3Dia = 3.0 + m3Tol;
  const intakeH = 14;
  const tipH = 8.5;
  const rise = Math.min(18, ductLen * 0.5 * Math.cos((slopeAngle * Math.PI) / 180));

  // Hollow rectangular duct profile in (X, Z) with overhang underside slope
  const outerXZ: Vec2[] = [
    { x: -ductLen * 0.5, y: 0 },
    { x: 0, y: 0 },
    { x: ductLen * 0.5, y: Math.max(4, intakeH - tipH - rise + 6) },
    { x: ductLen * 0.5, y: Math.max(4, intakeH - tipH - rise + 6) + tipH },
    { x: 0, y: intakeH },
    { x: -ductLen * 0.5, y: intakeH },
  ];
  const innerXZ: Vec2[] = [
    { x: -ductLen * 0.5 + wall, y: wall },
    { x: -ductLen * 0.5 + wall, y: intakeH - wall },
    { x: 0, y: intakeH - wall },
    { x: ductLen * 0.5 - wall, y: Math.max(4, intakeH - tipH - rise + 6) + tipH - wall },
    { x: ductLen * 0.5 - wall, y: Math.max(4, intakeH - tipH - rise + 6) + wall },
    { x: 0, y: wall },
  ];

  const duct = extrudeProfileAlongY(outerXZ, [innerXZ], -width * 0.5, width * 0.5, 'duct_body');

  // Side M3 mounting flange near intake
  const flange = extrudePolygonZ(
    rectLoop(-ductLen * 0.5 + 5, 0, 10, width + 14, 2.5, 4),
    [
      circleLoop(-ductLen * 0.5 + 5, width * 0.5 + 3.5, m3Dia * 0.5, 20),
      circleLoop(-ductLen * 0.5 + 5, -width * 0.5 - 3.5, m3Dia * 0.5, 20),
    ],
    0.08,
    3.6,
    'duct_flange',
  );

  const holes: HoleFeature[] = [
    {
      id: 'duct_m3',
      label: '4010 风扇 M3 安装孔',
      kind: 'M3',
      nominalDiameterMm: 3.0,
      actualDiameterMm: m3Dia,
      compensationMm: m3Tol,
      center: { x: -ductLen * 0.5 + 5, y: width * 0.5 + 3.5, z: 1.8 },
      axis: { x: 0, y: 0, z: 1 },
      depthMm: 3.6,
    },
  ];

  return normalizeMeshToOriginAndBed(mergeMeshes([duct, flange], 'fan-duct-4010', holes));
}

function buildVSlotBracket(p: Record<string, number>): CadMesh {
  const arm = p.armLength ?? 42;
  const width = p.width ?? 20;
  const thickness = p.thickness ?? 4.0;
  const gussetAngle = p.gussetAngle ?? 58;
  const m3Tol = p.m3Tolerance ?? 0.25;

  const m3Dia = 3.0 + m3Tol;
  const rise = Math.min(arm - thickness - 4, (arm - thickness) / Math.tan((gussetAngle * Math.PI) / 180));

  // Monolithic L-bracket with overhanging upper flange cap in upright pose;
  // Auto-Orient lays flat on Y for 0% overhang!
  const profile: Vec2[] = [
    { x: 0, y: 0 },
    { x: arm, y: 0 },
    { x: arm, y: thickness },
    { x: thickness + 6, y: thickness },
    { x: thickness, y: thickness + Math.max(4, rise) },
    { x: thickness, y: arm - thickness },
    { x: 14, y: arm - thickness },
    { x: 14, y: arm },
    { x: 0, y: arm },
  ];

  const holesXZ = [
    circleLoop(thickness * 0.5, arm * 0.55, m3Dia * 0.5, 18),
  ];
  void holesXZ;

  const mainL = extrudeProfileAlongY(profile, [], -width * 0.5, width * 0.5, 'l_bracket');

  // Bottom M3 slotted fastener pad inset cleanly from edges
  const baseHolePad = extrudePolygonZ(
    rectLoop(arm * 0.62, 0, arm * 0.45, width - 0.16, 1.5, 3),
    [circleLoop(arm * 0.62, 0, m3Dia * 0.5, 22)],
    0.06,
    thickness - 0.06,
    'm3_base_pad',
  );

  const holes: HoleFeature[] = [
    {
      id: 'vslot_m3',
      label: '2020 型材 M3 穿孔',
      kind: 'M3',
      nominalDiameterMm: 3.0,
      actualDiameterMm: m3Dia,
      compensationMm: m3Tol,
      center: { x: arm * 0.62, y: 0, z: thickness * 0.5 },
      axis: { x: 0, y: 0, z: 1 },
      depthMm: thickness,
    },
  ];

  return normalizeMeshToOriginAndBed(mergeMeshes([mainL, baseHolePad], 'vslot-2020-bracket', holes));
}

function buildSdCardHolder(p: Record<string, number>): CadMesh {
  const sdSlots = Math.round(p.sdSlots ?? 4);
  const microSlots = Math.round(p.microSlots ?? 4);
  const clearance = p.slotClearance ?? 0.25;
  const wall = p.wallThickness ?? 1.8;
  const height = p.baseHeight ?? 16;

  const sdW = 24.0 + clearance * 2;
  const sdD = 2.2 + clearance;
  const tfW = 11.2 + clearance * 2;
  const tfD = 1.1 + clearance;

  const pitchY = Math.max(sdD + wall * 1.4, 4.6);
  const totalW = Math.max(sdW + tfW + wall * 4.5, 56);
  const totalD = Math.max(sdSlots, microSlots) * pitchY + wall * 3;
  const floorT = Math.max(0.6, wall + 1.0);

  // Build single seamless multi-pocket solid (no internal overlap seams!)
  const ensureCcw = (loop: Vec2[]): Vec2[] =>
    signedArea2D(loop) >= 0 ? loop : [...loop].reverse();
  const outer = ensureCcw(rectLoop(0, 0, totalW, totalD, 3.0, 4));
  const pocketsCCW: Vec2[][] = [];
  const startY = -((Math.max(sdSlots, microSlots) - 1) * pitchY) * 0.5;
  for (let i = 0; i < sdSlots; i++) {
    pocketsCCW.push(ensureCcw(rectLoop(-totalW * 0.22, startY + i * pitchY, sdW, sdD)));
  }
  for (let i = 0; i < microSlots; i++) {
    pocketsCCW.push(ensureCcw(rectLoop(totalW * 0.26, startY + i * pitchY, tfW, tfD)));
  }
  const pocketsCW = pocketsCCW.map((pk) => [...pk].reverse());

  const botTri = triangulatePolygon2D(outer, []);
  const topTri = triangulatePolygon2D(outer, pocketsCW);

  const positions: number[] = [];
  const indices: number[] = [];
  const oLen = outer.length;
  for (const pt of outer) positions.push(pt.x, pt.y, 0);
  const topOuterStart = oLen;
  for (const pt of outer) positions.push(pt.x, pt.y, height);

  const topHoleStarts: number[] = [];
  const floorHoleStarts: number[] = [];
  for (const pk of pocketsCW) {
    topHoleStarts.push(positions.length / 3);
    for (const pt of pk) positions.push(pt.x, pt.y, height);
  }
  for (const pk of pocketsCW) {
    floorHoleStarts.push(positions.length / 3);
    for (const pt of pk) positions.push(pt.x, pt.y, floorT);
  }

  for (let i = 0; i < botTri.triangles.length; i += 3) {
    indices.push(botTri.triangles[i], botTri.triangles[i + 2], botTri.triangles[i + 1]);
  }
  for (let i = 0; i < oLen; i++) {
    const next = (i + 1) % oLen;
    indices.push(i, next, topOuterStart + next);
    indices.push(i, topOuterStart + next, topOuterStart + i);
  }
  for (let i = 0; i < topTri.triangles.length; i += 3) {
    indices.push(topOuterStart + topTri.triangles[i], topOuterStart + topTri.triangles[i + 1], topOuterStart + topTri.triangles[i + 2]);
  }
  for (let h = 0; h < pocketsCW.length; h++) {
    const pkCW = pocketsCW[h];
    const pkCCW = pocketsCCW[h];
    const pLen = pkCW.length;
    const tStart = topHoleStarts[h];
    const fStart = floorHoleStarts[h];
    for (let i = 0; i < pLen; i++) {
      const next = (i + 1) % pLen;
      indices.push(fStart + i, fStart + next, tStart + next);
      indices.push(fStart + i, tStart + next, tStart + i);
    }
    const fTri = triangulatePolygon2D(pkCCW, []);
    for (let i = 0; i < fTri.triangles.length; i += 3) {
      indices.push(
        fStart + (pLen - 1 - fTri.triangles[i]),
        fStart + (pLen - 1 - fTri.triangles[i + 1]),
        fStart + (pLen - 1 - fTri.triangles[i + 2]),
      );
    }
  }

  return normalizeMeshToOriginAndBed({
    name: 'sd-card-holder',
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
  });
}

function buildMicroscopeSlideRack(p: Record<string, number>): CadMesh {
  const slotCount = Math.round(p.slotCount ?? 6);
  const tiltDeg = p.slideTiltDeg ?? 58;
  const slotGap = p.slotWidth ?? 1.6;
  const wall = p.wallThickness ?? 1.8;
  const rackWidth = p.rackWidth ?? 34;

  const pitch = slotGap + wall * 2.2;
  const baseLen = slotCount * pitch + 14;
  const toothH = 14;
  const slantDx = toothH / Math.tan((Math.min(82, Math.max(35, tiltDeg)) * Math.PI) / 180);

  // Sawtooth slanted slide comb in (X, Z) extruded along Y
  const profile: Vec2[] = [
    { x: -baseLen * 0.5, y: 0 },
    { x: baseLen * 0.5, y: 0 },
    { x: baseLen * 0.5, y: 4.5 },
  ];

  const startX = ((slotCount - 1) * pitch) * 0.5;
  for (let i = slotCount - 1; i >= 0; i--) {
    const xBase = -startX + i * pitch;
    profile.push({ x: xBase + slotGap * 0.5 + slantDx, y: 4.5 + toothH });
    profile.push({ x: xBase + slotGap * 0.5, y: 4.5 });
    profile.push({ x: xBase - slotGap * 0.5, y: 4.5 });
    profile.push({ x: xBase - slotGap * 0.5 + slantDx, y: 4.5 + toothH });
    if (i > 0) {
      profile.push({ x: xBase - pitch * 0.5 + slantDx, y: 4.5 + toothH });
    }
  }
  profile.push({ x: -baseLen * 0.5, y: 4.5 });

  return normalizeMeshToOriginAndBed(
    extrudeProfileAlongY(profile, [], -rackWidth * 0.5, rackWidth * 0.5, 'microscope-slide-rack'),
  );
}

function buildNema17Mount(p: Record<string, number>): CadMesh {
  const plateT = p.plateThickness ?? 4.0;
  const height = p.height ?? 46;
  const pilotTol = p.pilotTolerance ?? 0.25;
  const m3Tol = p.m3Tolerance ?? 0.25;
  const baseLen = p.baseLength ?? 46;

  const width = 44;
  const pilotDia = 22.0 + pilotTol;
  const m3Dia = 3.0 + m3Tol;
  const boltHalf = 15.5; // 31mm NEMA17 bolt circle square
  const centerZ = height - 22;

  // Vertical motor faceplate in (X, Z) extruded along X (actually YZ profile extruded along X!)
  const motorFaceYZ = rectLoop(0, height * 0.5, width, height, 3.0, 4);
  const motorHolesYZ = [
    circleLoop(0, centerZ, pilotDia * 0.5, 32),
    circleLoop(-boltHalf, centerZ - boltHalf, m3Dia * 0.5, 18),
    circleLoop(boltHalf, centerZ - boltHalf, m3Dia * 0.5, 18),
    circleLoop(-boltHalf, centerZ + boltHalf, m3Dia * 0.5, 18),
    circleLoop(boltHalf, centerZ + boltHalf, m3Dia * 0.5, 18),
  ];

  const facePlate = extrudeProfileAlongX(
    motorFaceYZ,
    motorHolesYZ,
    -baseLen * 0.5,
    -baseLen * 0.5 + plateT,
    'nema17_faceplate',
  );

  // Base plate with 2 M3 mounting holes (0.012mm micro-weld to avoid thin-wall overlap artifacts)
  const basePlate = extrudePolygonZ(
    rectLoop(plateT * 0.5, 0, baseLen - 0.16, width - 0.16, 0, 2),
    [
      circleLoop(baseLen * 0.22, -13, m3Dia * 0.5, 18),
      circleLoop(baseLen * 0.22, 13, m3Dia * 0.5, 18),
    ],
    0.012,
    plateT - 0.06,
    'nema17_base',
  );

  // Overhanging upper reinforcement tab in upright pose (cleared by Auto-Orient laying on -X!)
  const topFlange = createBox(
    -baseLen * 0.5 + plateT - 0.012,
    -width * 0.44,
    height - plateT,
    -baseLen * 0.5 + plateT + 10,
    width * 0.44,
    height - 0.08,
    'nema17_top_rib',
  );

  const holes: HoleFeature[] = [
    {
      id: 'nema17_pilot',
      label: 'NEMA17 中心定位环 (Ø22)',
      kind: '608',
      nominalDiameterMm: 22.0,
      actualDiameterMm: pilotDia,
      compensationMm: pilotTol,
      center: { x: -baseLen * 0.5 + plateT * 0.5, y: 0, z: centerZ },
      axis: { x: 1, y: 0, z: 0 },
      depthMm: plateT,
    },
    {
      id: 'nema17_m3',
      label: 'NEMA17 M3 电机固定孔',
      kind: 'M3',
      nominalDiameterMm: 3.0,
      actualDiameterMm: m3Dia,
      compensationMm: m3Tol,
      center: { x: -baseLen * 0.5 + plateT * 0.5, y: boltHalf, z: centerZ + boltHalf },
      axis: { x: 1, y: 0, z: 0 },
      depthMm: plateT,
    },
  ];

  return normalizeMeshToOriginAndBed(
    mergeMeshes([facePlate, basePlate, topFlange], 'motor-mount-nema17', holes),
  );
}

function buildPetriDishCarrier(p: Record<string, number>): CadMesh {
  const dishDia = p.dishDiameter ?? 92;
  const stackH = p.stackHeight ?? 42;
  const wall = p.wallThickness ?? 2.0;
  const armCount = Math.round(p.armCount ?? 3);
  const lipAngle = p.lipAngleDeg ?? 62;

  const baseR = dishDia * 0.5 + wall + 2.5;
  const baseH = Math.max(0.8, wall + 1.2);
  const baseRing = extrudePolygonZ(
    circleLoop(0, 0, baseR, 42),
    [circleLoop(0, 0, Math.max(10, dishDia * 0.35), 28)],
    0,
    baseH,
    'petri_base_ring',
  );

  const pillars: CadMesh[] = [baseRing];
  const armW = 10;
  const lipProtrude = 3.5;
  const slopeRise = Math.min(8, lipProtrude / Math.tan((Math.min(84, lipAngle) * Math.PI) / 180));

  for (let i = 0; i < armCount; i++) {
    const a = (i / armCount) * Math.PI * 2;
    // Build each radial arm in local (X, Z) rotated around Z
    const armProfile: Vec2[] = [
      { x: dishDia * 0.5 + 0.5, y: baseH - 0.012 },
      { x: baseR - 0.15, y: baseH - 0.012 },
      { x: baseR - 0.15, y: stackH },
      { x: dishDia * 0.5 - lipProtrude, y: stackH },
      { x: dishDia * 0.5 - lipProtrude, y: stackH - 2.4 },
      { x: dishDia * 0.5 + 0.5, y: stackH - 2.4 - Math.max(0.05, slopeRise) },
    ];
    const armMesh = extrudeProfileAlongY(armProfile, [], -armW * 0.5, armW * 0.5, `arm_${i}`);
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);
    const pos = armMesh.positions;
    for (let k = 0; k < pos.length; k += 3) {
      const lx = pos[k];
      const ly = pos[k + 1];
      pos[k] = lx * cosA - ly * sinA;
      pos[k + 1] = lx * sinA + ly * cosA;
    }
    pillars.push(armMesh);
  }

  return normalizeMeshToOriginAndBed(mergeMeshes(pillars, 'petri-dish-carrier'));
}

export const PARAMETRIC_TEMPLATES: readonly TemplateDefinition[] = [
  {
    id: 'm3-snap-box',
    category: 'organizer',
    nameZh: 'M3 螺丝卡扣收纳盒',
    nameEn: 'M3 Snap-Fit Enclosure',
    taglineZh: '带四角 M3 安装耳与卡扣檐的电路/零件盒，默认正盖朝上暴露内顶悬垂',
    taglineEn: 'Electronics/hardware snap enclosure with M3 ears & latch overhang',
    dfmFocusZh: '演示 X 光捕获内腔顶面与 >45° 卡扣悬垂，点「一键自动放平」翻转至底面 0% 悬垂',
    dfmFocusEn: 'Demonstrates X-ray ceiling & latch overhang detection + 1-click Auto-Orient flip',
    params: [
      { key: 'length', labelZh: '长度 L', labelEn: 'Length', unit: 'mm', min: 36, max: 120, step: 2, defaultValue: 68 },
      { key: 'width', labelZh: '宽度 W', labelEn: 'Width', unit: 'mm', min: 28, max: 90, step: 2, defaultValue: 46 },
      { key: 'height', labelZh: '高度 H', labelEn: 'Height', unit: 'mm', min: 14, max: 50, step: 1, defaultValue: 22 },
      {
        key: 'wallThickness',
        labelZh: '壁厚',
        labelEn: 'Wall Thickness',
        unit: 'mm',
        min: 0.5,
        max: 3.2,
        step: 0.1,
        defaultValue: 1.4,
        safeRange: [0.8, 3.2],
        hintZh: '<0.8mm 触发薄壁深红报警',
      },
      {
        key: 'overhangAngle',
        labelZh: '卡扣悬垂角',
        labelEn: 'Latch Overhang',
        unit: '°',
        min: 25,
        max: 85,
        step: 1,
        defaultValue: 42,
        safeRange: [25, 45],
        hintZh: '≤45° 翻转后可免支撑',
      },
      {
        key: 'm3Tolerance',
        labelZh: 'M3 孔补偿',
        labelEn: 'M3 Clearance',
        unit: 'mm',
        min: 0.05,
        max: 0.5,
        step: 0.05,
        defaultValue: 0.25,
        safeRange: [0.15, 0.4],
        hintZh: '推荐 +0.15~0.40mm (Ø3.15~3.40)',
      },
    ],
    build: buildM3SnapBox,
  },
  {
    id: 'bearing-608-block',
    category: 'mechanical',
    nameZh: '608 轴承座',
    nameEn: '608 Bearing Pillow Block',
    taglineZh: '标准 Ø22.2mm 608ZZ 轴承压装座 + M3 底座锁孔',
    taglineEn: 'Standard Ø22.2mm 608ZZ pillow block with M3 mounting wings',
    dfmFocusZh: '立式安装态暴露圆孔上拱悬垂；一键自动放平后孔轴垂直热床，消除支撑并保护圆度',
    dfmFocusEn: 'Auto-Orient lays the flange flat so the 608 bore prints vertically support-free',
    params: [
      { key: 'blockLength', labelZh: '总跨距', labelEn: 'Span Length', unit: 'mm', min: 44, max: 90, step: 2, defaultValue: 58 },
      { key: 'thickness', labelZh: '座体厚度', labelEn: 'Block Depth', unit: 'mm', min: 7, max: 24, step: 1, defaultValue: 12 },
      { key: 'flangeHeight', labelZh: '轴心高度', labelEn: 'Shaft Height', unit: 'mm', min: 28, max: 52, step: 1, defaultValue: 32 },
      {
        key: 'bearingTolerance',
        labelZh: '608 孔径补偿',
        labelEn: '608 Bore Comp',
        unit: 'mm',
        min: 0.05,
        max: 0.5,
        step: 0.05,
        defaultValue: 0.25,
        safeRange: [0.15, 0.4],
        hintZh: '推荐 +0.15~0.40mm (Ø22.15~22.40)',
      },
      {
        key: 'm3Tolerance',
        labelZh: 'M3 孔径补偿',
        labelEn: 'M3 Comp',
        unit: 'mm',
        min: 0.05,
        max: 0.5,
        step: 0.05,
        defaultValue: 0.25,
        safeRange: [0.15, 0.4],
      },
    ],
    build: buildBearing608Block,
  },
  {
    id: 'centrifuge-rack',
    category: 'lab',
    nameZh: '实验室离心管架',
    nameEn: 'Lab Centrifuge Tube Rack',
    taglineZh: '适配 1.5/2.0mL 离心管的高通量实验台双层多孔支架',
    taglineEn: 'Dual-deck perforated benchtop rack for 1.5/2.0mL microcentrifuge tubes',
    dfmFocusZh: '双层桥板下表面存在大面积 90° 悬垂，翻转放平顶板即可省下全部支撑耗材',
    dfmFocusEn: 'Upper deck bridge shows 90° overhang; Auto-Orient flips onto flat top deck',
    params: [
      { key: 'cols', labelZh: '列数', labelEn: 'Columns', unit: 'count', min: 2, max: 6, step: 1, defaultValue: 4 },
      { key: 'rows', labelZh: '行数', labelEn: 'Rows', unit: 'count', min: 1, max: 4, step: 1, defaultValue: 2 },
      { key: 'holeDiameter', labelZh: '管孔直径', labelEn: 'Tube Bore', unit: 'mm', min: 9.5, max: 18, step: 0.2, defaultValue: 11.2 },
      {
        key: 'wallThickness',
        labelZh: '板肋壁厚',
        labelEn: 'Wall Thickness',
        unit: 'mm',
        min: 0.5,
        max: 3.5,
        step: 0.1,
        defaultValue: 1.8,
        safeRange: [0.8, 3.5],
      },
      { key: 'height', labelZh: '架体高度', labelEn: 'Height', unit: 'mm', min: 22, max: 56, step: 2, defaultValue: 34 },
    ],
    build: buildCentrifugeRack,
  },
  {
    id: 'gridfinity-bin',
    category: 'organizer',
    nameZh: 'Gridfinity 模块盒',
    nameEn: 'Gridfinity Modular Bin',
    taglineZh: '标准 42mm 模数桌面收纳系统，带底部梯形定位脚与壁厚检测',
    taglineEn: 'Standard 42mm pitch Gridfinity bin with stepped chamfered base',
    dfmFocusZh: '调节底部倒角超过 45° 时实时观察底部踏步边缘泛红，直观理解 45° 极限角',
    dfmFocusEn: 'Tune base chamfer beyond 45° to inspect overhang threshold dynamically',
    params: [
      { key: 'unitsX', labelZh: 'X 格数 (×42mm)', labelEn: 'Units X', unit: 'u', min: 1, max: 3, step: 1, defaultValue: 2 },
      { key: 'unitsY', labelZh: 'Y 格数 (×42mm)', labelEn: 'Units Y', unit: 'u', min: 1, max: 2, step: 1, defaultValue: 1 },
      { key: 'heightMm', labelZh: '盒体总高', labelEn: 'Height', unit: 'mm', min: 18, max: 60, step: 2, defaultValue: 28 },
      {
        key: 'wallThickness',
        labelZh: '盒壁厚度',
        labelEn: 'Wall Thickness',
        unit: 'mm',
        min: 0.5,
        max: 3.0,
        step: 0.1,
        defaultValue: 1.4,
        safeRange: [0.8, 3.0],
      },
      {
        key: 'chamferAngle',
        labelZh: '底脚倒角',
        labelEn: 'Foot Chamfer',
        unit: '°',
        min: 25,
        max: 75,
        step: 1,
        defaultValue: 45,
        safeRange: [25, 45],
      },
      {
        key: 'm3Tolerance',
        labelZh: 'M3 孔补偿',
        labelEn: 'M3 Clearance',
        unit: 'mm',
        min: 0.1,
        max: 0.45,
        step: 0.05,
        defaultValue: 0.22,
        safeRange: [0.15, 0.4],
      },
    ],
    build: buildGridfinityBin,
  },
  {
    id: 'compliant-clamp',
    category: 'mechanical',
    nameZh: '柔顺机构一体夹子',
    nameEn: 'Compliant Flexure Clamp',
    taglineZh: '免装弹簧的柔性铰链一体打印夹，精准体检薄壁铰链可打印性',
    taglineEn: 'Monolithic springless flexure clamp for thin-wall DFM verification',
    dfmFocusZh: '默认铰链处 0.72mm 触发深红薄壁报警，调至 ≥0.9mm 立即转为可双层走线安全区',
    dfmFocusEn: 'Default 0.72mm flexure triggers deep-red thin-wall alert until thickened ≥0.9mm',
    params: [
      { key: 'length', labelZh: '夹体长度', labelEn: 'Length', unit: 'mm', min: 48, max: 110, step: 2, defaultValue: 72 },
      { key: 'height', labelZh: '夹体宽度', labelEn: 'Height', unit: 'mm', min: 8, max: 28, step: 1, defaultValue: 14 },
      {
        key: 'flexureThickness',
        labelZh: '柔性铰链厚',
        labelEn: 'Flexure Thick',
        unit: 'mm',
        min: 0.45,
        max: 2.4,
        step: 0.05,
        defaultValue: 0.72,
        safeRange: [0.85, 2.4],
        hintZh: '<0.8mm 极易断层漏印',
      },
      { key: 'jawGap', labelZh: '夹口间隙', labelEn: 'Jaw Gap', unit: 'mm', min: 1.5, max: 10, step: 0.5, defaultValue: 4.0 },
      { key: 'wallThickness', labelZh: '夹臂壁厚', labelEn: 'Arm Thickness', unit: 'mm', min: 1.5, max: 5.0, step: 0.2, defaultValue: 3.0 },
    ],
    build: buildCompliantClamp,
  },
  {
    id: 'helical-gear',
    category: 'mechanical',
    nameZh: '渐开线斜齿轮',
    nameEn: 'Parametric Helical Gear',
    taglineZh: '真正按螺旋角分层扭转挤出的高精度斜齿轮，适配电机轴与 608 轴承',
    taglineEn: 'True multi-layer twisted helical gear with shaft/608 bearing bore',
    dfmFocusZh: '螺旋角超过 45° 时齿面出现倾斜悬垂警示，兼顾斜齿静音传动与免支撑角极限',
    dfmFocusEn: 'Helix angle >45° flags tooth flank overhang limits for support-free gear printing',
    params: [
      { key: 'teeth', labelZh: '齿数 Z', labelEn: 'Teeth', unit: 'count', min: 12, max: 32, step: 1, defaultValue: 18 },
      { key: 'moduleMm', labelZh: '模数 m', labelEn: 'Module', unit: 'mm', min: 1.4, max: 3.5, step: 0.1, defaultValue: 2.2 },
      { key: 'thickness', labelZh: '齿宽厚度', labelEn: 'Face Width', unit: 'mm', min: 6, max: 28, step: 1, defaultValue: 14 },
      {
        key: 'helixAngleDeg',
        labelZh: '螺旋角 β',
        labelEn: 'Helix Angle',
        unit: '°',
        min: 0,
        max: 62,
        step: 2,
        defaultValue: 32,
        safeRange: [0, 45],
      },
      {
        key: 'boreTolerance',
        labelZh: '轴孔补偿',
        labelEn: 'Bore Comp',
        unit: 'mm',
        min: 0.05,
        max: 0.45,
        step: 0.05,
        defaultValue: 0.25,
        safeRange: [0.15, 0.4],
      },
    ],
    build: buildHelicalGear,
  },
  {
    id: 'phone-stand',
    category: 'organizer',
    nameZh: '桌面手机支架',
    nameEn: 'Ergonomic Phone Stand',
    taglineZh: '带底部托唇与人体工学倾角的桌面支架，站立朝向 vs 侧躺放平对比极强',
    taglineEn: 'Angled desktop cradle with front lip — huge contrast upright vs Auto-Oriented',
    dfmFocusZh: '正立摆放背板大面积悬垂；点「一键自动放平」侧面平躺后 0% 悬垂、强度提升 3 倍',
    dfmFocusEn: 'Standing pose creates large backrest overhang; Auto-Orient lays flat to 0% overhang',
    params: [
      { key: 'width', labelZh: '支架宽度', labelEn: 'Width', unit: 'mm', min: 40, max: 95, step: 2, defaultValue: 64 },
      { key: 'height', labelZh: '背板高度', labelEn: 'Height', unit: 'mm', min: 48, max: 100, step: 2, defaultValue: 68 },
      {
        key: 'tiltAngle',
        labelZh: '靠背倾角(与竖直)',
        labelEn: 'Tilt From Vert',
        unit: '°',
        min: 20,
        max: 70,
        step: 2,
        defaultValue: 54,
        safeRange: [20, 45],
      },
      {
        key: 'wallThickness',
        labelZh: '板厚',
        labelEn: 'Wall Thickness',
        unit: 'mm',
        min: 0.6,
        max: 5.0,
        step: 0.2,
        defaultValue: 3.2,
        safeRange: [0.8, 5.0],
      },
      { key: 'lipHeight', labelZh: '挡唇高度', labelEn: 'Lip Height', unit: 'mm', min: 8, max: 22, step: 1, defaultValue: 13 },
    ],
    build: buildPhoneStand,
  },
  {
    id: 'cable-clip',
    category: 'organizer',
    nameZh: '桌面理线卡扣',
    nameEn: 'Snap-In Cable Clip',
    taglineZh: '多槽防脱落理线卡扣，带有上沿限位倒钩',
    taglineEn: 'Multi-slot snap-in desk cable organizer with retention barbs',
    dfmFocusZh: '正立摆放时卡口倒钩 90° 悬空；自动侧躺放平后完美无支撑一次性打印',
    dfmFocusEn: 'Upright barbs are 90° overhangs; Auto-Orient places the clip sideways support-free',
    params: [
      { key: 'slots', labelZh: '线槽数量', labelEn: 'Slots', unit: 'count', min: 1, max: 5, step: 1, defaultValue: 3 },
      { key: 'cableDiameter', labelZh: '线径', labelEn: 'Cable Dia', unit: 'mm', min: 3.5, max: 10, step: 0.2, defaultValue: 6.2 },
      {
        key: 'wallThickness',
        labelZh: '卡扣壁厚',
        labelEn: 'Wall Thickness',
        unit: 'mm',
        min: 0.6,
        max: 3.6,
        step: 0.2,
        defaultValue: 2.0,
        safeRange: [0.8, 3.6],
      },
      { key: 'depth', labelZh: '卡扣长度', labelEn: 'Length', unit: 'mm', min: 10, max: 36, step: 2, defaultValue: 18 },
      { key: 'openingGap', labelZh: '卡口开口', labelEn: 'Opening Gap', unit: 'mm', min: 2.0, max: 6.0, step: 0.2, defaultValue: 3.6 },
    ],
    build: buildCableClip,
  },
  {
    id: 'fan-duct-4010',
    category: 'mechanical',
    nameZh: '4010 散热风道',
    nameEn: '4010 Blower Cooling Duct',
    taglineZh: '带双 M3 安装耳的打印头涡轮风道，斜向导流口直观测试薄壁与悬垂',
    taglineEn: 'Hotend cooling shroud with M3 ears, hollow airway & sloped nozzle outlet',
    dfmFocusZh: '风道中空薄壁常因减重设得过薄 (<0.8mm) 漏气，用 X 光一眼定位薄壁与斜口悬垂',
    dfmFocusEn: 'Hollow airway tests thin-wall leakage (<0.8mm) and angled nozzle overhangs',
    params: [
      { key: 'ductLength', labelZh: '风道长度', labelEn: 'Duct Length', unit: 'mm', min: 28, max: 68, step: 2, defaultValue: 42 },
      { key: 'width', labelZh: '风道宽度', labelEn: 'Width', unit: 'mm', min: 18, max: 42, step: 2, defaultValue: 28 },
      {
        key: 'wallThickness',
        labelZh: '风道壁厚',
        labelEn: 'Wall Thickness',
        unit: 'mm',
        min: 0.5,
        max: 2.8,
        step: 0.1,
        defaultValue: 1.2,
        safeRange: [0.8, 2.8],
      },
      { key: 'slopeAngleDeg', labelZh: '出风倾角', labelEn: 'Slope Angle', unit: '°', min: 25, max: 78, step: 1, defaultValue: 58 },
      {
        key: 'm3Tolerance',
        labelZh: 'M3 孔补偿',
        labelEn: 'M3 Comp',
        unit: 'mm',
        min: 0.05,
        max: 0.45,
        step: 0.05,
        defaultValue: 0.25,
        safeRange: [0.15, 0.4],
      },
    ],
    build: buildFanDuct4010,
  },
  {
    id: 'vslot-2020-bracket',
    category: 'mechanical',
    nameZh: '2020 铝型材角码',
    nameEn: '2020 V-Slot L-Bracket',
    taglineZh: 'Voron / Ender 常用 2020 欧标铝型材 90° 加强角码与 M3 锁孔',
    taglineEn: 'Heavy-duty 90° L-bracket for 2020 extrusion frames with M3 hole',
    dfmFocusZh: '竖立装配姿有顶部折边悬垂，侧躺放平后层纹正交受力更强且零悬垂',
    dfmFocusEn: 'Laying flat on Y eliminates top flange overhang and maximizes layer strength',
    params: [
      { key: 'armLength', labelZh: '臂长', labelEn: 'Arm Length', unit: 'mm', min: 26, max: 70, step: 2, defaultValue: 42 },
      { key: 'width', labelZh: '角码宽度', labelEn: 'Width', unit: 'mm', min: 14, max: 32, step: 2, defaultValue: 20 },
      { key: 'thickness', labelZh: '板厚', labelEn: 'Plate Thick', unit: 'mm', min: 2.5, max: 7.0, step: 0.5, defaultValue: 4.0 },
      { key: 'gussetAngle', labelZh: '加强筋角', labelEn: 'Gusset Angle', unit: '°', min: 30, max: 75, step: 1, defaultValue: 58 },
      {
        key: 'm3Tolerance',
        labelZh: 'M3 孔补偿',
        labelEn: 'M3 Comp',
        unit: 'mm',
        min: 0.05,
        max: 0.45,
        step: 0.05,
        defaultValue: 0.25,
        safeRange: [0.15, 0.4],
      },
    ],
    build: buildVSlotBracket,
  },
  {
    id: 'sd-card-holder',
    category: 'organizer',
    nameZh: 'SD/TF 卡实验底座',
    nameEn: 'SD & MicroSD Lab Tray',
    taglineZh: '打印机旁与实验室必备双排存储卡整理座，带槽隙公差补偿',
    taglineEn: 'Benchtop SD & MicroSD organizer tray with tunable slot clearance',
    dfmFocusZh: '验证紧凑槽位之间的壁厚安全与大底面防翘边热床贴合度',
    dfmFocusEn: 'Audits inter-slot wall thickness and full-footprint bed adhesion',
    params: [
      { key: 'sdSlots', labelZh: 'SD 卡槽数', labelEn: 'SD Slots', unit: 'count', min: 2, max: 8, step: 1, defaultValue: 4 },
      { key: 'microSlots', labelZh: 'TF 卡槽数', labelEn: 'TF Slots', unit: 'count', min: 2, max: 8, step: 1, defaultValue: 4 },
      { key: 'slotClearance', labelZh: '卡槽间隙', labelEn: 'Slot Clearance', unit: 'mm', min: 0.1, max: 0.6, step: 0.05, defaultValue: 0.25 },
      {
        key: 'wallThickness',
        labelZh: '隔板壁厚',
        labelEn: 'Wall Thickness',
        unit: 'mm',
        min: 0.5,
        max: 3.0,
        step: 0.1,
        defaultValue: 1.8,
        safeRange: [0.8, 3.0],
      },
      { key: 'baseHeight', labelZh: '底座高度', labelEn: 'Height', unit: 'mm', min: 10, max: 26, step: 1, defaultValue: 16 },
    ],
    build: buildSdCardHolder,
  },
  {
    id: 'microscope-slide-rack',
    category: 'lab',
    nameZh: '实验室载玻片架',
    nameEn: 'Microscope Slide Rack',
    taglineZh: '生物/材料实验室 25×75mm 载玻片斜插晾干与染色支架',
    taglineEn: 'Slotted drying & staining rack for 25×75mm lab glass slides',
    dfmFocusZh: '斜插锯齿槽倾角超过 45° 时侧壁悬垂报警，自动侧放即可完美免支撑打印',
    dfmFocusEn: 'Tilted comb teeth flag >45° overhang upright; Auto-Orient lays flat cleanly',
    params: [
      { key: 'slotCount', labelZh: '玻片槽数', labelEn: 'Slide Slots', unit: 'count', min: 3, max: 12, step: 1, defaultValue: 6 },
      {
        key: 'slideTiltDeg',
        labelZh: '斜插角度',
        labelEn: 'Tilt Angle',
        unit: '°',
        min: 35,
        max: 78,
        step: 1,
        defaultValue: 58,
        safeRange: [45, 78],
      },
      { key: 'slotWidth', labelZh: '玻片槽宽', labelEn: 'Slot Width', unit: 'mm', min: 1.2, max: 2.6, step: 0.1, defaultValue: 1.6 },
      {
        key: 'wallThickness',
        labelZh: '齿壁厚度',
        labelEn: 'Tooth Thick',
        unit: 'mm',
        min: 0.5,
        max: 3.2,
        step: 0.1,
        defaultValue: 1.8,
        safeRange: [0.8, 3.2],
      },
      { key: 'rackWidth', labelZh: '架体深度', labelEn: 'Rack Width', unit: 'mm', min: 22, max: 60, step: 2, defaultValue: 34 },
    ],
    build: buildMicroscopeSlideRack,
  },
  {
    id: 'motor-mount-nema17',
    category: 'mechanical',
    nameZh: 'NEMA17 电机座',
    nameEn: 'NEMA17 Stepper Mount',
    taglineZh: '带 Ø22.2mm 定位环与 31mm 方阵 M3 螺孔的 L 型 42 步进电机支架',
    taglineEn: 'L-bracket for NEMA17 stepper motor with Ø22mm pilot ring & 4× M3 holes',
    dfmFocusZh: '同时体检 Ø22.2mm 大定位环公差、M3 螺丝孔距和顶部加强折边悬垂',
    dfmFocusEn: 'Simultaneously audits Ø22mm pilot bore, M3 holes, and top flange overhang',
    params: [
      { key: 'plateThickness', labelZh: '板厚', labelEn: 'Plate Thick', unit: 'mm', min: 2.5, max: 7.0, step: 0.5, defaultValue: 4.0 },
      { key: 'height', labelZh: '面板高度', labelEn: 'Height', unit: 'mm', min: 42, max: 64, step: 2, defaultValue: 46 },
      { key: 'baseLength', labelZh: '底板长度', labelEn: 'Base Length', unit: 'mm', min: 34, max: 64, step: 2, defaultValue: 46 },
      {
        key: 'pilotTolerance',
        labelZh: '定位环补偿',
        labelEn: 'Ø22 Comp',
        unit: 'mm',
        min: 0.05,
        max: 0.5,
        step: 0.05,
        defaultValue: 0.25,
        safeRange: [0.15, 0.4],
      },
      {
        key: 'm3Tolerance',
        labelZh: 'M3 孔补偿',
        labelEn: 'M3 Comp',
        unit: 'mm',
        min: 0.05,
        max: 0.5,
        step: 0.05,
        defaultValue: 0.25,
        safeRange: [0.15, 0.4],
      },
    ],
    build: buildNema17Mount,
  },
  {
    id: 'petri-dish-carrier',
    category: 'lab',
    nameZh: '培养皿堆叠提篮',
    nameEn: 'Petri Dish Stack Cradle',
    taglineZh: '适配 Ø90mm 实验培养皿的三爪/四爪防滑防倾倒防卡扣架',
    taglineEn: 'Multi-arm laboratory cradle for stacking Ø90mm Petri dishes safely',
    dfmFocusZh: '顶部限位倒钩悬垂角直接决定是否需要拆除难清理的支撑',
    dfmFocusEn: 'Upper dish-retaining barb angle dictates support-free lab printability',
    params: [
      { key: 'dishDiameter', labelZh: '培养皿直径', labelEn: 'Dish Dia', unit: 'mm', min: 55, max: 110, step: 2, defaultValue: 92 },
      { key: 'stackHeight', labelZh: '堆叠柱高', labelEn: 'Stack Height', unit: 'mm', min: 24, max: 76, step: 2, defaultValue: 42 },
      {
        key: 'wallThickness',
        labelZh: '底环壁厚',
        labelEn: 'Wall Thick',
        unit: 'mm',
        min: 0.6,
        max: 3.6,
        step: 0.2,
        defaultValue: 2.0,
        safeRange: [0.8, 3.6],
      },
      { key: 'armCount', labelZh: '立爪数量', labelEn: 'Arms', unit: 'count', min: 3, max: 6, step: 1, defaultValue: 3 },
      {
        key: 'lipAngleDeg',
        labelZh: '限位钩角',
        labelEn: 'Lip Angle',
        unit: '°',
        min: 25,
        max: 80,
        step: 1,
        defaultValue: 62,
        safeRange: [25, 45],
      },
    ],
    build: buildPetriDishCarrier,
  },
];

export function getTemplateById(id: string): TemplateDefinition {
  return PARAMETRIC_TEMPLATES.find((t) => t.id === id) ?? PARAMETRIC_TEMPLATES[0];
}

export function getDefaultParams(template: TemplateDefinition): Record<string, number> {
  const out: Record<string, number> = {};
  for (const param of template.params) {
    out[param.key] = param.defaultValue;
  }
  return out;
}
