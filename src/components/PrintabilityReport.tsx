import { AlertTriangle, CheckCircle2, Layers, ShieldAlert, ShieldCheck, Wrench } from 'lucide-react';
import type { AutoOrientResult, PrintabilityReport } from '../cad/types.ts';
import type { Lang } from '../i18n.ts';
import { COPY } from '../i18n.ts';

interface PrintabilityReportProps {
  report: PrintabilityReport;
  orientResult: AutoOrientResult;
  isAutoOriented: boolean;
  lang: Lang;
}

export function PrintabilityReportPanel({
  report,
  orientResult,
  isAutoOriented,
  lang,
}: PrintabilityReportProps) {
  const t = COPY[lang];

  const scoreColor =
    report.score >= 88
      ? 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10'
      : report.score >= 68
        ? 'text-amber-300 border-amber-500/40 bg-amber-500/10'
        : 'text-rose-400 border-rose-500/50 bg-rose-500/15';

  const verdictLabel =
    report.verdict === 'PASS'
      ? lang === 'zh'
        ? 'PASS · 可免支撑切片'
        : 'PASS · Print Ready'
      : report.verdict === 'WARN'
        ? lang === 'zh'
          ? 'WARN · 建议微调'
          : 'WARN · Check Advice'
        : lang === 'zh'
          ? 'FAIL · 存在打印风险'
          : 'FAIL · Action Required';

  return (
    <aside className="flex h-full flex-col overflow-y-auto rounded-xl border border-slate-800/90 bg-slate-900/75 p-3.5 space-y-3.5 backdrop-blur-md">
      {/* Header Scorecard */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <h2 className="text-xs font-bold tracking-wide text-white uppercase">{t.reportTitle}</h2>
          <p className="mt-0.5 font-mono text-[11px] text-slate-400">
            {report.volumeCm3.toFixed(1)} cm³ · ~{report.estimatedPrintMinutes} min ·{' '}
            {report.estimatedFilamentGrams.toFixed(1)}g
          </p>
        </div>
        <div className={`flex flex-col items-end rounded-lg border px-2.5 py-1.5 ${scoreColor}`}>
          <span className="font-mono text-lg leading-none font-extrabold">{report.score}</span>
          <span className="mt-0.5 text-[10px] font-semibold">{verdictLabel}</span>
        </div>
      </div>

      {/* 4 Core DFM Metrics */}
      <div className="grid grid-cols-2 gap-2">
        <div
          className={`rounded-lg border p-2.5 ${
            report.watertight
              ? 'border-emerald-500/35 bg-emerald-950/20'
              : 'border-rose-500/50 bg-rose-950/30'
          }`}
        >
          <div className="flex items-center justify-between text-[10.5px] text-slate-400">
            <span>{lang === 'zh' ? '流形水密' : 'Watertight'}</span>
            {report.watertight ? (
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5 text-rose-400" />
            )}
          </div>
          <div className="mt-1 text-xs font-bold text-white">
            {report.watertight ? t.watertightPass : `${report.openEdges} open`}
          </div>
        </div>

        <div
          className={`rounded-lg border p-2.5 ${
            report.overhangRatio <= 3.0
              ? 'border-emerald-500/35 bg-emerald-950/20'
              : 'border-orange-500/50 bg-orange-950/25'
          }`}
        >
          <div className="text-[10.5px] text-slate-400">{t.overhangMetric}</div>
          <div
            className={`mt-1 font-mono text-sm font-bold ${
              report.overhangRatio <= 3.0 ? 'text-emerald-300' : 'text-orange-300'
            }`}
          >
            {report.overhangRatio.toFixed(1)}%
          </div>
        </div>

        <div
          className={`rounded-lg border p-2.5 ${
            report.thinWallFaceCount === 0
              ? 'border-emerald-500/35 bg-emerald-950/20'
              : 'border-red-500/55 bg-red-950/30'
          }`}
        >
          <div className="text-[10.5px] text-slate-400">{t.thinWallMetric}</div>
          <div
            className={`mt-1 font-mono text-xs font-bold ${
              report.thinWallFaceCount === 0 ? 'text-emerald-300' : 'text-red-300'
            }`}
          >
            {report.minThicknessMm !== null
              ? `${report.minThicknessMm.toFixed(2)} mm`
              : lang === 'zh'
                ? '安全 ≥1.5mm'
                : 'OK ≥1.5mm'}
          </div>
        </div>

        <div
          className={`rounded-lg border p-2.5 ${
            report.bedContactRatio >= 3.0
              ? 'border-emerald-500/35 bg-emerald-950/20'
              : 'border-amber-500/45 bg-amber-950/25'
          }`}
        >
          <div className="text-[10.5px] text-slate-400">{t.bedContactMetric}</div>
          <div className="mt-1 font-mono text-xs font-bold text-slate-100">
            {report.bedContactAreaMm2.toFixed(0)} mm² ({report.bedContactRatio.toFixed(1)}%)
          </div>
        </div>
      </div>

      {/* M3 / 608 Tolerance Checks */}
      {report.toleranceChecks.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-200">
            <Wrench className="h-3.5 w-3.5 text-cyan-400" />
            <span>{t.toleranceTitle}</span>
          </div>
          {report.toleranceChecks.map((tol) => {
            const badgeCls =
              tol.status === 'pass'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : tol.status === 'warn'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-red-500/50 bg-red-500/15 text-red-300';
            return (
              <div key={tol.id} className={`rounded-lg border p-2 text-[11px] ${badgeCls}`}>
                <div className="flex items-center justify-between font-semibold">
                  <span>{tol.label}</span>
                  <span className="font-mono">
                    Ø{tol.actualMm.toFixed(2)}mm ({tol.compensationMm >= 0 ? '+' : ''}
                    {tol.compensationMm.toFixed(2)})
                  </span>
                </div>
                <p className="mt-1 text-[10.5px] leading-relaxed opacity-90">
                  {lang === 'zh' ? tol.adviceZh : tol.adviceEn}
                </p>
              </div>
            );
          })}
        </div>
      )}

      {/* Plain-Language Diagnostics */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-bold text-slate-200">{t.issuesTitle}</div>
        {report.issues.length === 0 ? (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/25 p-2.5 text-[11px] text-emerald-200">
            <div className="flex items-center gap-1.5 font-bold text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{t.allClearTitle}</span>
            </div>
            <p className="mt-1 text-[10.5px] leading-relaxed text-emerald-200/85">
              {t.allClearDetail}
            </p>
          </div>
        ) : (
          <div className="space-y-1.5">
            {report.issues.map((issue) => (
              <div
                key={issue.id}
                className={`rounded-lg border p-2.5 text-[11px] ${
                  issue.severity === 'critical'
                    ? 'border-red-500/45 bg-red-950/25 text-red-100'
                    : 'border-amber-500/40 bg-amber-950/20 text-amber-100'
                }`}
              >
                <div className="flex items-start gap-1.5 font-semibold">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-400" />
                  <span>{lang === 'zh' ? issue.titleZh : issue.titleEn}</span>
                </div>
                <p className="mt-1 pl-5 text-[10.5px] leading-relaxed opacity-85">
                  {lang === 'zh' ? issue.detailZh : issue.detailEn}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 6-Orientation Comparison Matrix */}
      <div className="space-y-1.5 border-t border-slate-800 pt-2.5">
        <div className="flex items-center justify-between text-[11px] font-bold text-slate-200">
          <span className="flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 text-cyan-400" />
            <span>{t.orientBreakdownTitle}</span>
          </span>
          {isAutoOriented && (
            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
              {lang === 'zh' ? '已采用最优' : 'Active'}
            </span>
          )}
        </div>
        <div className="space-y-1">
          {orientResult.candidates.map((cand) => {
            const isBest = cand.id === orientResult.bestId;
            return (
              <div
                key={cand.id}
                className={`flex items-center justify-between rounded border px-2 py-1 text-[10.5px] ${
                  isBest
                    ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-100 font-semibold'
                    : 'border-slate-800 bg-slate-950/50 text-slate-400'
                }`}
              >
                <span className="truncate">{lang === 'zh' ? cand.labelZh : cand.labelEn}</span>
                <span className="shrink-0 font-mono">
                  {cand.overhangRatio.toFixed(1)}% · {cand.bedContactAreaMm2.toFixed(0)}mm²
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
