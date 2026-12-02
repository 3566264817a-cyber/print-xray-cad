import { useState } from 'react';
import { Check, Copy, Terminal, X } from 'lucide-react';
import type { Lang } from '../i18n.ts';

interface CliGateModalProps {
  open: boolean;
  templateId: string;
  lang: Lang;
  onClose: () => void;
}

export function CliGateModal({ open, templateId, lang, onClose }: CliGateModalProps) {
  const [copied, setCopied] = useState(false);
  if (!open) return null;

  const commands = [
    `# 1. 生成待检 STL 零件`,
    `node cli/print-xray.mjs generate ${templateId} --out ./samples/${templateId}.stl`,
    ``,
    `# 2. 无头 DFM 门禁质检（若悬垂 >5% 或薄壁 <0.8mm 直接返回 exit code 1！）`,
    `node cli/print-xray.mjs check ./samples/${templateId}.stl --max-overhang 5 --auto-orient ./samples/${templateId}_oriented.stl`,
    ``,
    `# 3. 给 AI-to-CAD Agent 消费的结构化 JSON 报告`,
    `node cli/print-xray.mjs check ./samples/${templateId}_oriented.stl --json`,
  ].join('\n');

  const handleCopy = () => {
    void navigator.clipboard.writeText(commands);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Terminal className="h-5 w-5 text-cyan-400" />
            <h3 className="text-sm font-bold text-white">
              {lang === 'zh'
                ? 'AI-to-CAD 无头可打印性体检门禁 CLI (cli/print-xray.mjs)'
                : 'Headless AI-to-CAD Printability Gate CLI (cli/print-xray.mjs)'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-slate-300">
          {lang === 'zh'
            ? '专为 2026 年 AI 生 3D 模型（Text/Image-to-CAD）与 CI 流水线打造：在无头 Node 环境中校验水密破洞、>45° 悬垂比例、<0.8mm 薄壁与 M3/608 孔公差，不达标直接返回退出码 1 并支持一键自动放平输出修复版 STL。'
            : 'Designed for AI-to-CAD agents and CI pipelines: verifies watertightness, >45° overhangs, <0.8mm thin walls, and M3/608 bores headlessly with exit code gating and auto-oriented STL output.'}
        </p>

        <div className="relative mt-3 rounded-xl border border-slate-800 bg-slate-950 p-3.5">
          <button
            type="button"
            onClick={handleCopy}
            className="absolute top-2.5 right-2.5 flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? (lang === 'zh' ? '已复制' : 'Copied') : lang === 'zh' ? '复制命令' : 'Copy'}</span>
          </button>
          <pre className="overflow-x-auto pr-20 font-mono text-[11.5px] leading-relaxed text-cyan-200">
            {commands}
          </pre>
        </div>
      </div>
    </div>
  );
}
