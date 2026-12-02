import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { CadMesh, PrintabilityReport } from '../cad/types.ts';
import type { Lang } from '../i18n.ts';
import { COPY } from '../i18n.ts';

export type ViewportMode = 'solid' | 'xray' | 'wireframe';
export type CameraPreset = 'iso' | 'under' | 'front' | 'top';

export interface CadXrayViewportHandle {
  setCameraPreset: (preset: CameraPreset) => void;
}

interface CadXrayViewportProps {
  mesh: CadMesh;
  report: PrintabilityReport;
  mode: ViewportMode;
  lang: Lang;
  frameTrigger: number;
  filamentColor?: string;
}

function createPeiPlateTexture(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Dark textured PEI powder-coat base
  ctx.fillStyle = '#131a26';
  ctx.fillRect(0, 0, size, size);

  // Subtle PEI micro-grain texture
  for (let i = 0; i < 6500; i++) {
    const x = (i * 733) % size;
    const y = (i * 397) % size;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.024)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(x, y, 2, 2);
  }

  const plateMm = 220;
  const pxPerMm = size / plateMm;

  // Minor 10mm grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  for (let mm = 0; mm <= plateMm; mm += 10) {
    const p = mm * pxPerMm;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  // Major 50mm grid centered on (0, 0)
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.28)';
  ctx.lineWidth = 1.6;
  for (let offset = -100; offset <= 100; offset += 50) {
    const p = (plateMm * 0.5 + offset) * pxPerMm;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  // Center crosshair
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.42)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(size * 0.5, 0);
  ctx.lineTo(size * 0.5, size);
  ctx.moveTo(0, size * 0.5);
  ctx.lineTo(size, size * 0.5);
  ctx.stroke();

  // Outer perimeter gold silkscreen border
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
  ctx.lineWidth = 5;
  ctx.strokeRect(10, 10, size - 20, size - 20);

  // Clean bed markings
  ctx.fillStyle = 'rgba(226, 232, 240, 0.5)';
  ctx.font = 'bold 20px monospace';
  ctx.fillText('PrintXrayCAD • TEXTURED PEI 220×220mm (Z=0)', 28, size - 26);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const meshObj = obj as THREE.Mesh;
    if (meshObj.geometry) {
      meshObj.geometry.dispose();
    }
    const mat = (meshObj as { material?: THREE.Material | THREE.Material[] }).material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => m.dispose());
    } else if (mat) {
      mat.dispose();
    }
  });
}

function buildDisplayGeometries(mesh: CadMesh, report: PrintabilityReport) {
  const { positions, indices } = mesh;
  const triCount = (indices.length / 3) | 0;

  const basePos = new Float32Array(triCount * 9);
  const baseColors = new Float32Array(triCount * 9);

  // Separate crisp overlay geometry for >45° overhang & <0.8mm thin-wall zones in X-Ray mode
  const alertPositions: number[] = [];
  const alertColors: number[] = [];

  const cSafe = new THREE.Color('#18b6e0');
  const cBed = new THREE.Color('#10b981');
  const cOverhangMod = new THREE.Color('#fb923c');
  const cOverhangMax = new THREE.Color('#ff3d00');
  const cThin = new THREE.Color('#dc2626');
  const tmpColor = new THREE.Color();

  for (let t = 0; t < triCount; t++) {
    const ia = indices[t * 3] * 3;
    const ib = indices[t * 3 + 1] * 3;
    const ic = indices[t * 3 + 2] * 3;

    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
    const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];

    const out = t * 9;
    basePos[out] = ax; basePos[out + 1] = ay; basePos[out + 2] = az;
    basePos[out + 3] = bx; basePos[out + 4] = by; basePos[out + 5] = bz;
    basePos[out + 6] = cx; basePos[out + 7] = cy; basePos[out + 8] = cz;

    const status = report.faceStatuses[t] ?? 0;
    const ovhDeg = report.faceOverhangDegs[t] ?? 0;

    if (status === 2 || status === 3) {
      // Deep crimson <0.8mm thin-wall alarm
      tmpColor.copy(cThin);
      alertPositions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      alertColors.push(cThin.r, cThin.g, cThin.b, cThin.r, cThin.g, cThin.b, cThin.r, cThin.g, cThin.b);
    } else if (status === 1) {
      // >45° overhang bright orange-red
      const alpha = Math.min(1, Math.max(0, (ovhDeg - 45) / 45));
      tmpColor.copy(cOverhangMod).lerp(cOverhangMax, alpha);
      alertPositions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      alertColors.push(
        tmpColor.r, tmpColor.g, tmpColor.b,
        tmpColor.r, tmpColor.g, tmpColor.b,
        tmpColor.r, tmpColor.g, tmpColor.b,
      );
    } else if (status === 4) {
      tmpColor.copy(cBed);
    } else {
      tmpColor.copy(cSafe);
    }

    baseColors[out] = tmpColor.r; baseColors[out + 1] = tmpColor.g; baseColors[out + 2] = tmpColor.b;
    baseColors[out + 3] = tmpColor.r; baseColors[out + 4] = tmpColor.g; baseColors[out + 5] = tmpColor.b;
    baseColors[out + 6] = tmpColor.r; baseColors[out + 7] = tmpColor.g; baseColors[out + 8] = tmpColor.b;
  }

  const baseGeo = new THREE.BufferGeometry();
  baseGeo.setAttribute('position', new THREE.BufferAttribute(basePos, 3));
  baseGeo.setAttribute('color', new THREE.BufferAttribute(baseColors, 3));
  baseGeo.computeVertexNormals();
  baseGeo.computeBoundingSphere();

  const alertGeo = new THREE.BufferGeometry();
  if (alertPositions.length > 0) {
    alertGeo.setAttribute('position', new THREE.Float32BufferAttribute(alertPositions, 3));
    alertGeo.setAttribute('color', new THREE.Float32BufferAttribute(alertColors, 3));
    alertGeo.computeVertexNormals();
  }

  return { baseGeo, alertGeo, hasAlerts: alertPositions.length > 0 };
}

export const CadXrayViewport = forwardRef<CadXrayViewportHandle, CadXrayViewportProps>(
  function CadXrayViewport({ mesh, report, mode, lang, frameTrigger, filamentColor = '#3297b2' }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const t = COPY[lang];

    const sceneCtxRef = useRef<{
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer;
      controls: OrbitControls;
      partGroup: THREE.Group;
      peiPlateMat: THREE.MeshStandardMaterial;
      peiTexture: THREE.CanvasTexture;
      envTarget: THREE.WebGLRenderTarget;
      boundsRadius: number;
      boundsCenterY: number;
    } | null>(null);

    const applyPreset = (preset: CameraPreset) => {
      const ctx = sceneCtxRef.current;
      if (!ctx) return;
      const r = Math.max(24, ctx.boundsRadius);
      const cy = Math.max(6, ctx.boundsCenterY);
      ctx.controls.target.set(0, cy, 0);

      switch (preset) {
        case 'iso':
          ctx.camera.position.set(r * 1.48, cy + r * 1.05, r * 1.55);
          break;
        case 'under':
          // Low grazing view peering upward under overhang faces
          ctx.camera.position.set(r * 1.52, Math.max(2.5, cy * 0.25), r * 1.38);
          ctx.controls.target.set(0, cy * 0.9, 0);
          break;
        case 'front':
          ctx.camera.position.set(0, cy + r * 0.35, r * 2.15);
          break;
        case 'top':
          ctx.camera.position.set(0, cy + r * 2.35, 0.01);
          break;
      }
      ctx.controls.update();
    };

    useImperativeHandle(ref, () => ({
      setCameraPreset: applyPreset,
    }));

    // Initialize WebGL Studio Scene once
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      const width = Math.max(320, Math.round(rect.width || container.clientWidth || 800));
      const height = Math.max(320, Math.round(rect.height || container.clientHeight || 540));

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x090f1d);

      const camera = new THREE.PerspectiveCamera(40, width / height, 0.5, 2500);
      camera.position.set(78, 56, 84);

      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.0;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      container.appendChild(renderer.domElement);

      // RoomEnvironment + PMREMGenerator physical lighting
      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      const envTarget = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envTarget.texture;
      scene.environmentIntensity = 0.48;
      roomEnv.dispose();
      pmrem.dispose();

      // Studio 3-point lighting (balanced, zero bloom washout)
      const hemi = new THREE.HemisphereLight(0xcbe7ff, 0x162032, 0.55);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff8f0, 1.5);
      keyLight.position.set(110, 170, 95);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 20;
      keyLight.shadow.camera.far = 500;
      const d = 130;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.025;
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.55);
      rimLight.position.set(-100, 70, -110);
      scene.add(rimLight);

      // Textured PEI Heated Build Plate (220x220mm) lying in Three.js XZ plane at Y = 0
      const peiTexture = createPeiPlateTexture();
      const plateGeo = new THREE.BoxGeometry(220, 3.0, 220);
      const peiPlateMat = new THREE.MeshStandardMaterial({
        map: peiTexture,
        roughness: 0.78,
        metalness: 0.16,
      });
      const plateSideMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.5,
        metalness: 0.65,
      });
      const peiPlate = new THREE.Mesh(plateGeo, [
        plateSideMat,
        plateSideMat,
        peiPlateMat,
        plateSideMat,
        plateSideMat,
        plateSideMat,
      ]);
      peiPlate.position.set(0, -1.52, 0);
      peiPlate.receiveShadow = true;
      scene.add(peiPlate);

      // Subtle dark studio ground plane around build plate
      const floorGeo = new THREE.CircleGeometry(380, 48);
      const floorMat = new THREE.MeshStandardMaterial({
        color: 0x070b14,
        roughness: 0.92,
        metalness: 0.08,
      });
      const studioFloor = new THREE.Mesh(floorGeo, floorMat);
      studioFloor.rotation.x = -Math.PI / 2;
      studioFloor.position.y = -3.1;
      scene.add(studioFloor);

      // Z-up CAD container rotated -90° around X so CAD +Z points +Y (up) and Z=0 sits on PEI Y=0
      const cadRoot = new THREE.Group();
      cadRoot.rotation.x = -Math.PI / 2;
      scene.add(cadRoot);

      const partGroup = new THREE.Group();
      cadRoot.add(partGroup);

      // Compact coordinate triad at front-left corner of PEI plate
      const axes = new THREE.AxesHelper(18);
      axes.position.set(-102, 0.25, 102);
      scene.add(axes);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.07;
      controls.minDistance = 24;
      controls.maxDistance = 420;
      controls.maxPolarAngle = Math.PI * 0.56;
      controls.target.set(0, 14, 0);
      controls.update();

      sceneCtxRef.current = {
        scene,
        camera,
        renderer,
        controls,
        partGroup,
        peiPlateMat,
        peiTexture,
        envTarget,
        boundsRadius: 48,
        boundsCenterY: 14,
      };

      const resizeObs = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = Math.max(100, entry.contentRect.width);
        const h = Math.max(100, entry.contentRect.height);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      });
      resizeObs.observe(container);

      let rafId = 0;
      const animate = () => {
        rafId = requestAnimationFrame(animate);
        controls.update();
        renderer.render(scene, camera);
      };
      animate();

      return () => {
        cancelAnimationFrame(rafId);
        resizeObs.disconnect();
        controls.dispose();
        disposeObjectTree(scene);
        peiTexture.dispose();
        envTarget.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
        sceneCtxRef.current = null;
      };
    }, []);

    // Rebuild 3D geometry & materials when mesh, report, mode, or filament color updates
    useEffect(() => {
      const ctx = sceneCtxRef.current;
      if (!ctx) return;

      disposeObjectTree(ctx.partGroup);
      ctx.partGroup.clear();

      const { baseGeo, alertGeo, hasAlerts } = buildDisplayGeometries(mesh, report);
      const b = report.bounds.size;
      ctx.boundsRadius = Math.max(22, Math.hypot(b.x, b.y, b.z) * 0.52);
      ctx.boundsCenterY = Math.max(6, b.z * 0.48);

      if (mode === 'solid') {
        const solidMat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(filamentColor),
          roughness: 0.36,
          metalness: 0.14,
        });
        const solidMesh = new THREE.Mesh(baseGeo, solidMat);
        solidMesh.castShadow = true;
        solidMesh.receiveShadow = true;
        ctx.partGroup.add(solidMesh);

        const edgesGeo = new THREE.EdgesGeometry(baseGeo, 28);
        const edgesMat = new THREE.LineBasicMaterial({
          color: 0x0f172a,
          transparent: true,
          opacity: 0.28,
        });
        ctx.partGroup.add(new THREE.LineSegments(edgesGeo, edgesMat));
      } else if (mode === 'xray') {
        // Translucent cyan-blue X-ray body shell (allows seeing internal ceilings & bores!)
        const xrayMat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          transparent: true,
          opacity: 0.42,
          roughness: 0.25,
          metalness: 0.08,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const xrayMesh = new THREE.Mesh(baseGeo, xrayMat);
        ctx.partGroup.add(xrayMesh);

        // Crisp translucent cyan silhouette edges
        const edgesGeo = new THREE.EdgesGeometry(baseGeo, 24);
        const edgesMat = new THREE.LineBasicMaterial({
          color: 0x67e8f9,
          transparent: true,
          opacity: 0.36,
        });
        ctx.partGroup.add(new THREE.LineSegments(edgesGeo, edgesMat));

        // High-contrast vivid orange-red (>45°) and deep crimson (<0.8mm) alert faces!
        if (hasAlerts) {
          const alertMat = new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.34,
            metalness: 0.06,
            emissive: new THREE.Color(0x551205),
            emissiveIntensity: 0.55,
            transparent: true,
            opacity: 0.92,
            side: THREE.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: -1,
            polygonOffsetUnits: -1,
          });
          const alertMesh = new THREE.Mesh(alertGeo, alertMat);
          alertMesh.castShadow = true;
          ctx.partGroup.add(alertMesh);
        } else {
          alertGeo.dispose();
        }
      } else {
        // Wireframe topology audit mode
        alertGeo.dispose();
        const ghostMat = new THREE.MeshBasicMaterial({
          color: 0x0ea5e9,
          transparent: true,
          opacity: 0.12,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        ctx.partGroup.add(new THREE.Mesh(baseGeo, ghostMat));

        const wireGeo = new THREE.WireframeGeometry(baseGeo);
        const wireMat = new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.58,
        });
        ctx.partGroup.add(new THREE.LineSegments(wireGeo, wireMat));

        // Highlight open / non-manifold boundary edges if any exist
        if (report.openEdgeIndices.length > 0 || report.nonManifoldEdgeIndices.length > 0) {
          const badVerts: number[] = [];
          const pushEdgeVerts = (edgeArr: Uint32Array) => {
            for (let i = 0; i < edgeArr.length; i += 2) {
              const a = edgeArr[i] * 3;
              const bIdx = edgeArr[i + 1] * 3;
              badVerts.push(
                mesh.positions[a], mesh.positions[a + 1], mesh.positions[a + 2],
                mesh.positions[bIdx], mesh.positions[bIdx + 1], mesh.positions[bIdx + 2],
              );
            }
          };
          pushEdgeVerts(report.openEdgeIndices);
          pushEdgeVerts(report.nonManifoldEdgeIndices);
          const badGeo = new THREE.BufferGeometry();
          badGeo.setAttribute('position', new THREE.Float32BufferAttribute(badVerts, 3));
          const badMat = new THREE.LineBasicMaterial({ color: 0xf43f5e });
          ctx.partGroup.add(new THREE.LineSegments(badGeo, badMat));
        }
      }

      // Highlight M3 / 608 bore feature rings in X-ray mode for clear fastener verification
      if (mode === 'xray' && mesh.holeFeatures && mesh.holeFeatures.length > 0) {
        const ringById = new Set<string>();
        for (const hf of mesh.holeFeatures) {
          if (hf.kind !== 'M3' && hf.kind !== '608') continue;
          const key = `${hf.center.x.toFixed(1)},${hf.center.y.toFixed(1)},${hf.center.z.toFixed(1)}`;
          if (ringById.has(key)) continue;
          ringById.add(key);

          const tolMatch = report.toleranceChecks.find((tc) => tc.kind === hf.kind);
          const ringColor =
            tolMatch?.status === 'fail'
              ? 0xef4444
              : tolMatch?.status === 'warn'
                ? 0xf59e0b
                : 0x34d399;

          const r = hf.actualDiameterMm * 0.5 + 0.15;
          const torusGeo = new THREE.TorusGeometry(r, 0.32, 8, 28);
          const torusMat = new THREE.MeshBasicMaterial({
            color: ringColor,
            transparent: true,
            opacity: 0.85,
          });
          const ring = new THREE.Mesh(torusGeo, torusMat);
          ring.position.set(hf.center.x, hf.center.y, hf.center.z);
          // Align torus normal (local +Z) with hole axis
          const q = new THREE.Quaternion().setFromUnitVectors(
            new THREE.Vector3(0, 0, 1),
            new THREE.Vector3(hf.axis.x, hf.axis.y, hf.axis.z).normalize(),
          );
          ring.quaternion.copy(q);
          ctx.partGroup.add(ring);
        }
      }
    }, [mesh, report, mode, filamentColor]);

    // Auto-frame only when template switches or explicit reset triggers
    useEffect(() => {
      applyPreset('iso');
    }, [frameTrigger]);

    return (
      <div className="relative h-full w-full min-h-[460px] overflow-hidden rounded-xl border border-slate-800/90 bg-slate-950 shadow-2xl">
        <div
          ref={containerRef}
          className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing"
        />

        {/* Top-left subtle dimensions & triangle pill */}
        <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-2">
          <span className="rounded-md border border-slate-700/80 bg-slate-900/85 px-2.5 py-1 font-mono text-[11px] text-slate-200 backdrop-blur-md">
            {report.bounds.size.x.toFixed(1)} × {report.bounds.size.y.toFixed(1)} ×{' '}
            {report.bounds.size.z.toFixed(1)} mm
          </span>
          <span className="rounded-md border border-slate-700/80 bg-slate-900/85 px-2.5 py-1 font-mono text-[11px] text-cyan-300 backdrop-blur-md">
            {report.triangleCount.toLocaleString()} tris · {report.estimatedFilamentGrams.toFixed(1)}g PLA
          </span>
        </div>

        {/* Bottom-left color legend in X-Ray mode */}
        {mode === 'xray' && (
          <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-3 rounded-lg border border-slate-700/80 bg-slate-950/85 px-3 py-1.5 text-[11px] text-slate-200 backdrop-blur-md">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.7)]" />
              {t.legendSafe}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-orange-500 shadow-[0_0_8px_rgba(249,115,22,0.8)]" />
              {t.legendOverhang}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-red-600 shadow-[0_0_8px_rgba(220,38,38,0.9)]" />
              {t.legendThin}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
              {t.legendBed}
            </span>
          </div>
        )}
      </div>
    );
  },
);
