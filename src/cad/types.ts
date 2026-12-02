export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type HoleKind = 'M3' | '608' | 'tube' | 'shaft';

export interface HoleFeature {
  id: string;
  label: string;
  kind: HoleKind;
  nominalDiameterMm: number;
  actualDiameterMm: number;
  compensationMm: number;
  center: Vec3;
  axis: Vec3;
  depthMm: number;
}

export interface CadMesh {
  name: string;
  positions: Float32Array;
  indices: Uint32Array;
  holeFeatures?: HoleFeature[];
}

export type FaceIssueKind = 'safe' | 'overhang' | 'thin_wall' | 'both' | 'bed_contact';

export interface ToleranceCheck {
  id: string;
  label: string;
  kind: HoleKind;
  nominalMm: number;
  actualMm: number;
  compensationMm: number;
  recommendedRangeMm: [number, number];
  status: 'pass' | 'warn' | 'fail';
  source: 'parametric' | 'detected';
  adviceZh: string;
  adviceEn: string;
}

export interface DiagnosticIssue {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category: 'overhang' | 'thin_wall' | 'watertight' | 'bed_adhesion' | 'tolerance';
  titleZh: string;
  titleEn: string;
  detailZh: string;
  detailEn: string;
}

export interface PrintabilityReport {
  triangleCount: number;
  vertexCount: number;
  bounds: {
    min: Vec3;
    max: Vec3;
    size: Vec3;
  };
  surfaceAreaMm2: number;
  volumeCm3: number;
  estimatedFilamentGrams: number;
  estimatedPrintMinutes: number;

  // Topology & Watertightness
  watertight: boolean;
  openEdges: number;
  nonManifoldEdges: number;
  openEdgeIndices: Uint32Array;
  nonManifoldEdgeIndices: Uint32Array;

  // Overhangs (>45° from vertical)
  overhangThresholdDeg: number;
  overhangFaceCount: number;
  overhangAreaMm2: number;
  overhangRatio: number; // percentage 0..100
  maxOverhangDeg: number;
  overhangFaceIndices: number[];

  // Thin walls (<0.8mm)
  thinWallThresholdMm: number;
  thinWallFaceCount: number;
  thinWallAreaMm2: number;
  thinWallRatio: number; // percentage 0..100
  minThicknessMm: number | null;
  thinWallFaceIndices: number[];

  // Bed contact
  bedContactFaceCount: number;
  bedContactAreaMm2: number;
  bedContactRatio: number; // percentage of surface area 0..100

  // Per-face status lookup (0=safe, 1=overhang, 2=thin_wall, 3=both, 4=bed_contact)
  faceStatuses: Uint8Array;
  faceOverhangDegs: Float32Array;
  faceThicknessMm: Float32Array;

  // Fastener / Bearing tolerance checks
  toleranceChecks: ToleranceCheck[];

  // Summary score & gate verdict
  score: number; // 0..100
  verdict: 'PASS' | 'WARN' | 'FAIL';
  issues: DiagnosticIssue[];
}

export type OrientationId = '+Z' | '-Z' | '+X' | '-X' | '+Y' | '-Y';

export interface OrientationCandidate {
  id: OrientationId;
  labelZh: string;
  labelEn: string;
  rotationEulerDeg: Vec3;
  overhangRatio: number;
  overhangAreaMm2: number;
  bedContactAreaMm2: number;
  bedContactRatio: number;
  heightMm: number;
  score: number;
}

export interface AutoOrientResult {
  bestId: OrientationId;
  changed: boolean;
  orientedMesh: CadMesh;
  orientedReport: PrintabilityReport;
  candidates: OrientationCandidate[];
}

export type TemplateCategory = 'mechanical' | 'lab' | 'organizer';

export interface ParamDef {
  key: string;
  labelZh: string;
  labelEn: string;
  unit: 'mm' | '°' | 'count' | 'u';
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  safeRange?: [number, number];
  hintZh?: string;
  hintEn?: string;
}

export interface TemplateDefinition {
  id: string;
  category: TemplateCategory;
  nameZh: string;
  nameEn: string;
  taglineZh: string;
  taglineEn: string;
  dfmFocusZh: string;
  dfmFocusEn: string;
  params: ParamDef[];
  build: (values: Record<string, number>) => CadMesh;
}
