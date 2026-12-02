import { useMemo, useRef, useState } from 'react';
import {
  Box,
  Download,
  Eye,
  FileUp,
  Grid3X3,
  Languages,
  RotateCcw,
  Scan,
  Sparkles,
  Terminal,
  Wrench,
} from 'lucide-react';
import { analyzePrintability } from './cad/analyzer.ts';
import { autoOrientMesh } from './cad/autoOrient.ts';
import { exportBinaryStl, exportThreeMf } from './cad/exporters.ts';
import { parseParametricScript, serializeParamsToScript } from './cad/safeScript.ts';
import { parseStl } from './cad/stlParser.ts';
import { getDefaultParams, getTemplateById, PARAMETRIC_TEMPLATES } from './cad/templates.ts';
import type { CadMesh } from './cad/types.ts';
import {
  CadXrayViewport,
  type CadXrayViewportHandle,
  type CameraPreset,
  type ViewportMode,
} from './components/CadXrayViewport.tsx';
import { CliGateModal } from './components/CliGateModal.tsx';
import { ParameterPanel } from './components/ParameterPanel.tsx';
import { PrintabilityReportPanel } from './components/PrintabilityReport.tsx';
import { COPY, type Lang } from './i18n.ts';

function downloadBytes(bytes: Uint8Array, filename: string, mime: string): void {
  const safeCopy = new Uint8Array(bytes);
  const blob = new Blob([safeCopy.buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function App() {
  const [lang, setLang] = useState<Lang>('zh');
  const [templateId, setTemplateId] = useState<string>('m3-snap-box');
  const [params, setParams] = useState<Record<string, number>>(() =>
    getDefaultParams(getTemplateById('m3-snap-box')),
  );
  const [customMesh, setCustomMesh] = useState<CadMesh | null>(null);
  const [customStlName, setCustomStlName] = useState<string | null>(null);

  const [mode, setMode] = useState<ViewportMode>('xray');
  const [isAutoOriented, setIsAutoOriented] = useState(false);
  const [frameTrigger, setFrameTrigger] = useState(0);
  const [cliOpen, setCliOpen] = useState(false);
  const [stlError, setStlError] = useState<string | null>(null);

  const activeTemplate = useMemo(() => getTemplateById(templateId), [templateId]);

  const [scriptText, setScriptText] = useState<string>(() =>
    serializeParamsToScript(getTemplateById('m3-snap-box'), getDefaultParams(getTemplateById('m3-snap-box')), false),
  );
  const [scriptErrors, setScriptErrors] = useState<Array<{ line: number; message: string }>>([]);
  const [scriptWarnings, setScriptWarnings] = useState<string[]>([]);

  const viewportRef = useRef<CadXrayViewportHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const t = COPY[lang];

  const rawMesh = useMemo(() => {
    if (customMesh) return customMesh;
    return activeTemplate.build(params);
  }, [customMesh, activeTemplate, params]);

  const orientResult = useMemo(() => autoOrientMesh(rawMesh), [rawMesh]);

  const displayMesh = isAutoOriented ? orientResult.orientedMesh : rawMesh;
  const displayReport = useMemo(() => {
    if (isAutoOriented) return orientResult.orientedReport;
    return analyzePrintability(rawMesh);
  }, [isAutoOriented, orientResult, rawMesh]);

  const rawReport = useMemo(() => analyzePrintability(rawMesh), [rawMesh]);

  const handleSelectTemplate = (id: string) => {
    const nextTpl = getTemplateById(id);
    const nextDefaults = getDefaultParams(nextTpl);
    setCustomMesh(null);
    setCustomStlName(null);
    setStlError(null);
    setTemplateId(id);
    setParams(nextDefaults);
    setIsAutoOriented(false);
    setScriptText(serializeParamsToScript(nextTpl, nextDefaults, false));
    setScriptErrors([]);
    setScriptWarnings([]);
    setFrameTrigger((n) => n + 1);
  };

  const handleParamChange = (key: string, value: number) => {
    const nextParams = { ...params, [key]: value };
    setParams(nextParams);
    setScriptText(serializeParamsToScript(activeTemplate, nextParams, isAutoOriented));
  };

  const handleResetParams = () => {
    const defaults = getDefaultParams(activeTemplate);
    setParams(defaults);
    setIsAutoOriented(false);
    setScriptText(serializeParamsToScript(activeTemplate, defaults, false));
    setScriptErrors([]);
    setScriptWarnings([]);
  };

  const handleApplySafeFixes = () => {
    if (customMesh) return;
    const fixed = { ...params };
    for (const p of activeTemplate.params) {
      const val = fixed[p.key] ?? p.defaultValue;
      if (p.safeRange) {
        if (val < p.safeRange[0]) fixed[p.key] = Math.min(p.max, Math.max(p.safeRange[0], 1.2));
        else if (val > p.safeRange[1]) fixed[p.key] = p.safeRange[1];
      }
      if (p.key === 'wallThickness' || p.key === 'flexureThickness') {
        if (fixed[p.key] < 1.2) fixed[p.key] = 1.2;
      }
      if (p.key === 'm3Tolerance' || p.key === 'bearingTolerance' || p.key === 'boreTolerance' || p.key === 'pilotTolerance') {
        if (fixed[p.key] < 0.2 || fixed[p.key] > 0.35) fixed[p.key] = 0.25;
      }
    }
    setParams(fixed);
    setScriptText(serializeParamsToScript(activeTemplate, fixed, isAutoOriented));
  };

  const handleApplyScript = () => {
    const parsed = parseParametricScript(scriptText, PARAMETRIC_TEMPLATES, activeTemplate, params);
    setScriptErrors(parsed.errors);
    setScriptWarnings(parsed.warnings);
    if (parsed.errors.length === 0) {
      if (parsed.templateId && parsed.templateId !== templateId) {
        setTemplateId(parsed.templateId);
        setFrameTrigger((n) => n + 1);
      }
      setCustomMesh(null);
      setCustomStlName(null);
      setParams(parsed.params);
      if (parsed.autoOrient !== undefined) {
        setIsAutoOriented(parsed.autoOrient);
      }
    }
  };

  const handleSyncScript = () => {
    setScriptText(serializeParamsToScript(activeTemplate, params, isAutoOriented));
    setScriptErrors([]);
    setScriptWarnings([]);
  };

  const handleUploadStl = async (file: File) => {
    try {
      setStlError(null);
      const buf = await file.arrayBuffer();
      const parsed = parseStl(buf, file.name);
      setCustomMesh(parsed);
      setCustomStlName(file.name);
      setIsAutoOriented(false);
      setMode('xray');
      setFrameTrigger((n) => n + 1);
    } catch (err) {
      setStlError(err instanceof Error ? err.message : 'Failed to parse STL file');
    }
  };

  const handleExportStl = () => {
    const fileSlug = (customStlName ? customStlName.replace(/\.stl$/i, '') : activeTemplate.id) +
      (isAutoOriented ? '_oriented' : '');
    const bytes = exportBinaryStl(displayMesh, `PrintXrayCAD ${fileSlug}`);
    downloadBytes(bytes, `${fileSlug}.stl`, 'model/stl');
  };

  const handleExport3mf = () => {
    const fileSlug = (customStlName ? customStlName.replace(/\.stl$/i, '') : activeTemplate.id) +
      (isAutoOriented ? '_oriented' : '');
    const bytes = exportThreeMf(displayMesh, fileSlug);
    downloadBytes(bytes, `${fileSlug}.3mf`, 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml');
  };

  const hasParamFixableWarning =
    !customMesh &&
    activeTemplate.params.some((p) => {
      const val = params[p.key] ?? p.defaultValue;
      return p.safeRange !== undefined && (val < p.safeRange[0] || val > p.safeRange[1]);
    });

  return (
    <div className="flex min-h-screen flex-col bg-[#060a13] text-slate-100 lg:h-screen lg:overflow-hidden">
      {/* Compact Studio Top Header */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950/90 px-4 py-2.5 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-400/40 bg-cyan-500/15 text-cyan-300">
            <Scan className="h-4.5 w-4.5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-extrabold tracking-tight text-white">{t.appTitle}</h1>
              <span className="hidden rounded border border-cyan-500/40 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300 sm:inline-block">
                GPU DFM X-Ray
              </span>
            </div>
            <p className="text-[11px] text-slate-400">{t.appSubtitle}</p>
          </div>
        </div>

        {/* Right Toolbar Actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".stl"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleUploadStl(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-400/60 hover:text-white"
          >
            <FileUp className="h-3.5 w-3.5 text-cyan-400" />
            <span>{t.uploadStl}</span>
          </button>

          <button
            type="button"
            onClick={handleExportStl}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:text-white"
          >
            <Download className="h-3.5 w-3.5 text-emerald-400" />
            <span>{t.exportStl}</span>
          </button>

          <button
            type="button"
            onClick={handleExport3mf}
            className="flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t.export3mf}</span>
          </button>

          <button
            type="button"
            onClick={() => setCliOpen(true)}
            className="flex items-center gap-1.5 rounded-lg border border-amber-500/45 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20"
          >
            <Terminal className="h-3.5 w-3.5 text-amber-400" />
            <span>{t.cliGateBtn}</span>
          </button>

          <button
            type="button"
            onClick={() => setLang((l) => (l === 'zh' ? 'en' : 'zh'))}
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
          >
            <Languages className="h-3.5 w-3.5" />
            <span>{lang === 'zh' ? 'EN' : '中文'}</span>
          </button>
        </div>
      </header>

      {stlError && (
        <div className="border-b border-red-500/40 bg-red-950/50 px-4 py-1.5 text-xs text-red-200">
          STL Error: {stlError}
        </div>
      )}

      {/* Main 3-Column Studio Workspace */}
      <main className="grid flex-1 grid-cols-1 gap-3 p-3 lg:min-h-0 lg:grid-cols-[296px_1fr_336px]">
        {/* Left: Parametric Parts & Safe Script */}
        <div className="min-h-[380px] lg:min-h-0">
          <ParameterPanel
            templates={PARAMETRIC_TEMPLATES}
            activeTemplate={activeTemplate}
            params={params}
            customStlName={customStlName}
            scriptText={scriptText}
            scriptErrors={scriptErrors}
            scriptWarnings={scriptWarnings}
            lang={lang}
            onSelectTemplate={handleSelectTemplate}
            onParamChange={handleParamChange}
            onResetParams={handleResetParams}
            onScriptChange={setScriptText}
            onApplyScript={handleApplyScript}
            onSyncScript={handleSyncScript}
          />
        </div>

        {/* Center: GPU X-Ray Viewport + Mode Toolbar + Hero Auto-Orient Bar */}
        <section className="flex min-h-[540px] flex-col gap-2.5 lg:min-h-0">
          {/* Top Mode & Camera Control Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/90 bg-slate-900/75 px-3 py-2">
            {/* 3 Display Modes */}
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  { id: 'solid', label: t.modeSolid, icon: Box },
                  { id: 'xray', label: t.modeXray, icon: Scan },
                  { id: 'wireframe', label: t.modeWire, icon: Grid3X3 },
                ] as const
              ).map((m) => {
                const Icon = m.icon;
                const active = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                      active
                        ? m.id === 'xray'
                          ? 'border-orange-400 bg-orange-500/20 text-orange-100'
                          : 'border-cyan-400 bg-cyan-400 text-slate-950'
                        : 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-slate-600 hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Camera Angle Presets */}
            <div className="flex items-center gap-1">
              <Eye className="mr-1 h-3.5 w-3.5 text-slate-400" />
              {(
                [
                  { id: 'iso', label: t.camIso },
                  { id: 'under', label: t.camUnder },
                  { id: 'front', label: t.camFront },
                  { id: 'top', label: t.camTop },
                ] as ReadonlyArray<{ id: CameraPreset; label: string }>
              ).map((cam) => (
                <button
                  key={cam.id}
                  type="button"
                  onClick={() => viewportRef.current?.setCameraPreset(cam.id)}
                  className="rounded-md border border-slate-700/80 bg-slate-950/70 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-cyan-400/60 hover:text-white"
                >
                  {cam.label}
                </button>
              ))}
            </div>
          </div>

          {/* 3D Canvas Container */}
          <div className="relative flex-1 min-h-[460px]">
            <div className="absolute inset-0">
              <CadXrayViewport
                ref={viewportRef}
                mesh={displayMesh}
                report={displayReport}
                mode={mode}
                lang={lang}
                frameTrigger={frameTrigger}
              />
            </div>
          </div>

          {/* Bottom Hero Action Bar: 1-Click Auto-Orient & DFM Param Auto-Fix */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/90 bg-slate-900/80 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              {!isAutoOriented ? (
                <button
                  type="button"
                  disabled={!orientResult.changed}
                  onClick={() => {
                    setIsAutoOriented(true);
                    setFrameTrigger((n) => n + 1);
                  }}
                  className={`flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold transition ${
                    orientResult.changed
                      ? 'bg-gradient-to-r from-cyan-400 to-emerald-400 text-slate-950 shadow-lg shadow-cyan-500/20 hover:brightness-105'
                      : 'cursor-default border border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    {orientResult.changed ? t.autoOrientBtn : t.autoOrientAlreadyOptimal}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setIsAutoOriented(false);
                    setFrameTrigger((n) => n + 1);
                  }}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-700"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-cyan-300" />
                  <span>{t.resetOrientBtn}</span>
                </button>
              )}

              {/* Delta Badge */}
              {orientResult.changed && (
                <span className="rounded-md border border-slate-700 bg-slate-950/80 px-2.5 py-1 font-mono text-[11px] text-slate-200">
                  {isAutoOriented ? (
                    <span className="text-emerald-300">
                      ✅ {orientResult.bestId}: {rawReport.overhangRatio.toFixed(1)}% →{' '}
                      {orientResult.orientedReport.overhangRatio.toFixed(1)}%
                    </span>
                  ) : (
                    <span>
                      {orientResult.bestId}:{' '}
                      <span className="text-orange-300">{rawReport.overhangRatio.toFixed(1)}%</span>{' '}
                      →{' '}
                      <span className="text-emerald-300">
                        {orientResult.orientedReport.overhangRatio.toFixed(1)}%
                      </span>
                    </span>
                  )}
                </span>
              )}
            </div>

            {hasParamFixableWarning && (
              <button
                type="button"
                onClick={handleApplySafeFixes}
                className="flex items-center gap-1.5 rounded-lg border border-orange-400/50 bg-orange-500/15 px-3 py-2 text-xs font-semibold text-orange-100 transition hover:bg-orange-500/25"
              >
                <Wrench className="h-3.5 w-3.5 text-orange-300" />
                <span>{t.applySafeFixBtn}</span>
              </button>
            )}
          </div>
        </section>

        {/* Right: Printability Report & Tolerance Gauge */}
        <div className="min-h-[380px] lg:min-h-0">
          <PrintabilityReportPanel
            report={displayReport}
            orientResult={orientResult}
            isAutoOriented={isAutoOriented}
            lang={lang}
          />
        </div>
      </main>

      <CliGateModal
        open={cliOpen}
        templateId={activeTemplate.id}
        lang={lang}
        onClose={() => setCliOpen(false)}
      />
    </div>
  );
}

export default App;
