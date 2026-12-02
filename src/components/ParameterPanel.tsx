import { useState } from 'react';
import { Box, Code2, FlaskConical, FolderKanban, Play, RotateCcw, Sliders, Wrench } from 'lucide-react';
import type { TemplateCategory, TemplateDefinition } from '../cad/types.ts';
import type { Lang } from '../i18n.ts';
import { COPY } from '../i18n.ts';

interface ParameterPanelProps {
  templates: readonly TemplateDefinition[];
  activeTemplate: TemplateDefinition;
  params: Record<string, number>;
  customStlName: string | null;
  scriptText: string;
  scriptErrors: Array<{ line: number; message: string }>;
  scriptWarnings: string[];
  lang: Lang;
  onSelectTemplate: (id: string) => void;
  onParamChange: (key: string, value: number) => void;
  onResetParams: () => void;
  onScriptChange: (text: string) => void;
  onApplyScript: () => void;
  onSyncScript: () => void;
}

export function ParameterPanel({
  templates,
  activeTemplate,
  params,
  customStlName,
  scriptText,
  scriptErrors,
  scriptWarnings,
  lang,
  onSelectTemplate,
  onParamChange,
  onResetParams,
  onScriptChange,
  onApplyScript,
  onSyncScript,
}: ParameterPanelProps) {
  const t = COPY[lang];
  const [tab, setTab] = useState<'templates' | 'script'>('templates');
  const [category, setCategory] = useState<'all' | TemplateCategory>('all');

  const filtered =
    category === 'all' ? templates : templates.filter((item) => item.category === category);

  return (
    <aside className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-800/90 bg-slate-900/75 backdrop-blur-md">
      {/* Top Mode Tabs */}
      <div className="grid grid-cols-2 gap-1 border-b border-slate-800/90 bg-slate-950/60 p-1.5">
        <button
          type="button"
          onClick={() => setTab('templates')}
          className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition ${
            tab === 'templates'
              ? 'bg-cyan-400 text-slate-950 shadow-sm'
              : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
          }`}
        >
          <Sliders className="h-3.5 w-3.5" />
          <span>{t.tabTemplates}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('script')}
          className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition ${
            tab === 'script'
              ? 'bg-cyan-400 text-slate-950 shadow-sm'
              : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
          }`}
        >
          <Code2 className="h-3.5 w-3.5" />
          <span>{t.tabScript}</span>
        </button>
      </div>

      {tab === 'templates' ? (
        <div className="flex flex-1 flex-col overflow-y-auto p-3 space-y-3.5">
          {/* Category Filter Pills */}
          <div className="flex flex-wrap gap-1">
            {(
              [
                { id: 'all', label: t.catAll, icon: Box },
                { id: 'mechanical', label: t.catMechanical, icon: Wrench },
                { id: 'lab', label: t.catLab, icon: FlaskConical },
                { id: 'organizer', label: t.catOrganizer, icon: FolderKanban },
              ] as const
            ).map((cat) => {
              const Icon = cat.icon;
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                    active
                      ? 'border-cyan-400/80 bg-cyan-500/20 text-cyan-100'
                      : 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-slate-600 hover:text-white'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </div>

          {/* Template Selector Grid */}
          <div className="grid max-h-[195px] grid-cols-2 gap-1.5 overflow-y-auto pr-1">
            {filtered.map((tpl) => {
              const selected = !customStlName && tpl.id === activeTemplate.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => onSelectTemplate(tpl.id)}
                  className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition ${
                    selected
                      ? 'border-cyan-400 bg-cyan-500/20 text-white shadow-[0_0_0_1px_rgba(34,211,238,0.35)]'
                      : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700 hover:bg-slate-800/70 hover:text-white'
                  }`}
                >
                  <span className="line-clamp-1 text-[11.5px] font-semibold">
                    {lang === 'zh' ? tpl.nameZh : tpl.nameEn}
                  </span>
                  <span className="mt-0.5 text-[10px] text-slate-400">{tpl.id}</span>
                </button>
              );
            })}
          </div>

          {/* Active Template Info & Sliders */}
          {customStlName ? (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">
              <div className="font-semibold">
                {lang === 'zh' ? `当前为外部 STL 模型：${customStlName}` : `Inspecting STL: ${customStlName}`}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-amber-200/85">
                {lang === 'zh'
                  ? '点击上方任意内置零件即可切回实时参数化编辑模式。'
                  : 'Click any built-in parametric template above to resume live parametric modeling.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3 border-t border-slate-800/90 pt-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-xs font-bold text-white">
                    {lang === 'zh' ? activeTemplate.nameZh : activeTemplate.nameEn}
                  </h2>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                    {lang === 'zh' ? activeTemplate.dfmFocusZh : activeTemplate.dfmFocusEn}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onResetParams}
                  title={lang === 'zh' ? '重置默认参数' : 'Reset defaults'}
                  className="shrink-0 rounded-md border border-slate-700 bg-slate-800/80 p-1.5 text-slate-300 transition hover:border-slate-500 hover:text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Parameter Sliders */}
              <div className="space-y-2.5">
                {activeTemplate.params.map((p) => {
                  const val = params[p.key] ?? p.defaultValue;
                  const outOfSafe =
                    p.safeRange !== undefined && (val < p.safeRange[0] || val > p.safeRange[1]);

                  return (
                    <div
                      key={p.key}
                      className={`rounded-lg border px-2.5 py-2 ${
                        outOfSafe
                          ? 'border-orange-500/50 bg-orange-950/20'
                          : 'border-slate-800/90 bg-slate-950/50'
                      }`}
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <label
                          htmlFor={`slider_${p.key}`}
                          className="text-[11.5px] font-medium text-slate-200"
                        >
                          {lang === 'zh' ? p.labelZh : p.labelEn}
                        </label>
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold ${
                            outOfSafe
                              ? 'bg-orange-500/20 text-orange-300'
                              : 'bg-cyan-500/15 text-cyan-300'
                          }`}
                        >
                          {Number.isInteger(p.step) ? val : val.toFixed(2)} {p.unit === 'count' ? '' : p.unit}
                        </span>
                      </div>
                      <input
                        id={`slider_${p.key}`}
                        type="range"
                        min={p.min}
                        max={p.max}
                        step={p.step}
                        value={val}
                        onChange={(e) => onParamChange(p.key, parseFloat(e.target.value))}
                        className="cad-slider w-full"
                      />
                      {(p.safeRange || p.hintZh) && (
                        <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
                          <span>
                            {p.safeRange
                              ? lang === 'zh'
                                ? `安全区间 ${p.safeRange[0]}~${p.safeRange[1]}${p.unit === 'count' ? '' : p.unit}`
                                : `Safe ${p.safeRange[0]}~${p.safeRange[1]}${p.unit === 'count' ? '' : p.unit}`
                              : `${p.min}..${p.max}`}
                          </span>
                          {p.hintZh && <span className="truncate pl-2 text-slate-400">{p.hintZh}</span>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Zero-Eval Safe Parametric Script Mode */
        <div className="flex flex-1 flex-col overflow-hidden p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-300">
              {t.zeroEvalBadge}
            </span>
            <button
              type="button"
              onClick={onSyncScript}
              className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
            >
              {t.resetScriptBtn}
            </button>
          </div>

          <p className="text-[11px] leading-relaxed text-slate-400">
            {lang === 'zh'
              ? '可直接写算术公式（如 height = width * 0.5 + 4;），纯递归下降 AST 安全解析，禁止任意 JS 代码。'
              : 'Supports safe arithmetic formulas (e.g. height = width * 0.5 + 4;) via recursive-descent AST.'}
          </p>

          <textarea
            value={scriptText}
            onChange={(e) => onScriptChange(e.target.value)}
            spellCheck={false}
            className="flex-1 resize-none rounded-lg border border-slate-700/90 bg-slate-950 p-2.5 font-mono text-[11.5px] leading-relaxed text-cyan-100 focus:border-cyan-400 focus:outline-none"
          />

          {scriptErrors.length > 0 && (
            <div className="max-h-24 overflow-y-auto rounded-lg border border-red-500/50 bg-red-950/35 p-2 text-[11px] text-red-200">
              {scriptErrors.map((err, i) => (
                <div key={i}>
                  Line {err.line}: {err.message}
                </div>
              ))}
            </div>
          )}

          {scriptWarnings.length > 0 && (
            <div className="max-h-20 overflow-y-auto rounded-lg border border-amber-500/40 bg-amber-950/30 p-2 text-[11px] text-amber-200">
              {scriptWarnings.map((w, i) => (
                <div key={i}>{w}</div>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={onApplyScript}
            className="flex items-center justify-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-300"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{t.applyScriptBtn}</span>
          </button>
        </div>
      )}
    </aside>
  );
}
