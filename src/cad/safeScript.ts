import type { TemplateDefinition } from './types.ts';

type Token =
  | { type: 'num'; value: number }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: string }
  | { type: 'paren'; value: '(' | ')' }
  | { type: 'comma'; value: ',' };

function tokenizeExpr(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let end = i;
      while (end < expr.length && /[0-9.]/.test(expr[end])) end++;
      const num = Number(expr.slice(i, end));
      if (!Number.isFinite(num)) throw new Error(`Invalid number near "${expr.slice(i, end)}"`);
      tokens.push({ type: 'num', value: num });
      i = end;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let end = i;
      while (end < expr.length && /[a-zA-Z0-9_-]/.test(expr[end])) end++;
      tokens.push({ type: 'ident', value: expr.slice(i, end) });
      i = end;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ',' });
      i++;
      continue;
    }
    if ('+-*/%^'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    throw new Error(`Unsupported character "${ch}"`);
  }
  return tokens;
}

const MATH_FUNCS: Record<string, (...args: number[]) => number> = {
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
  abs: (x) => Math.abs(x),
  round: (x) => Math.round(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  sqrt: (x) => Math.sqrt(Math.max(0, x)),
  sin: (x) => Math.sin((x * Math.PI) / 180),
  cos: (x) => Math.cos((x * Math.PI) / 180),
  clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x)),
};

/**
 * Zero-eval recursive-descent arithmetic expression evaluator.
 * Supports +, -, *, /, %, ^, parentheses, safe math functions (deg sin/cos, min, max, clamp),
 * and variable lookup from already-defined parameters.
 */
export function evaluateSafeExpression(expr: string, env: Record<string, number>): number {
  const tokens = tokenizeExpr(expr);
  if (tokens.length === 0) throw new Error('Empty expression');
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++];

  const parseAddSub = (): number => {
    let val = parseMulDiv();
    while (peek()?.type === 'op' && (peek()!.value === '+' || peek()!.value === '-')) {
      const op = consume().value;
      const rhs = parseMulDiv();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  };

  const parseMulDiv = (): number => {
    let val = parsePow();
    while (
      peek()?.type === 'op' &&
      (peek()!.value === '*' || peek()!.value === '/' || peek()!.value === '%')
    ) {
      const op = consume().value;
      const rhs = parsePow();
      if ((op === '/' || op === '%') && Math.abs(rhs) < 1e-12) {
        throw new Error('Division by zero');
      }
      val = op === '*' ? val * rhs : op === '/' ? val / rhs : val % rhs;
    }
    return val;
  };

  const parsePow = (): number => {
    const base = parseUnary();
    if (peek()?.type === 'op' && peek()!.value === '^') {
      consume();
      const exp = parsePow();
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (peek()?.type === 'op' && (peek()!.value === '+' || peek()!.value === '-')) {
      const op = consume().value;
      const val = parseUnary();
      return op === '-' ? -val : val;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end of expression');
    if (tok.type === 'num') {
      consume();
      return tok.value;
    }
    if (tok.type === 'paren' && tok.value === '(') {
      consume();
      const val = parseAddSub();
      const close = peek();
      if (!close || close.type !== 'paren' || close.value !== ')') {
        throw new Error('Missing closing parenthesis ")"');
      }
      consume();
      return val;
    }
    if (tok.type === 'ident') {
      consume();
      const name = tok.value;
      if (peek()?.type === 'paren' && peek()!.value === '(') {
        consume();
        const fn = MATH_FUNCS[name];
        if (!fn) throw new Error(`Unknown function "${name}()"`);
        const args: number[] = [];
        if (!(peek()?.type === 'paren' && peek()!.value === ')')) {
          args.push(parseAddSub());
          while (peek()?.type === 'comma') {
            consume();
            args.push(parseAddSub());
          }
        }
        const close = peek();
        if (!close || close.type !== 'paren' || close.value !== ')') {
          throw new Error(`Missing ")" after ${name}(...)`);
        }
        consume();
        const res = fn(...args);
        if (!Number.isFinite(res)) throw new Error(`Function ${name}() produced NaN`);
        return res;
      }
      if (name === 'PI') return Math.PI;
      if (Object.prototype.hasOwnProperty.call(env, name)) {
        return env[name];
      }
      throw new Error(`Unknown parameter "${name}"`);
    }
    throw new Error('Unexpected token in expression');
  };

  const result = parseAddSub();
  if (pos < tokens.length) {
    throw new Error('Trailing unexpected tokens');
  }
  return result;
}

export interface ParsedScriptResult {
  templateId?: string;
  params: Record<string, number>;
  autoOrient?: boolean;
  errors: Array<{ line: number; message: string }>;
  warnings: string[];
}

export function serializeParamsToScript(
  template: TemplateDefinition,
  values: Record<string, number>,
  autoOrient = false,
): string {
  const lines = [
    `// PrintXrayCAD 安全参数脚本 (Zero-Eval Parametric Script)`,
    `part = "${template.id}";`,
    ...template.params.map((p) => {
      const val = values[p.key] ?? p.defaultValue;
      const formatted = Number.isInteger(p.step) ? `${Math.round(val)}` : `${Number(val.toFixed(2))}`;
      return `${p.key} = ${formatted}; // ${p.labelZh} [${p.min}..${p.max} ${p.unit}]`;
    }),
    `autoOrient = ${autoOrient ? 'true' : 'false'};`,
  ];
  return lines.join('\n');
}

export function parseParametricScript(
  scriptText: string,
  templates: readonly TemplateDefinition[],
  currentTemplate: TemplateDefinition,
  currentValues: Record<string, number>,
): ParsedScriptResult {
  const errors: Array<{ line: number; message: string }> = [];
  const warnings: string[] = [];

  let activeTemplate = currentTemplate;
  const rawLines = scriptText.split(/\r?\n/);

  // Pass 1: locate `part = "..."` first so we know parameter schemas
  for (let idx = 0; idx < rawLines.length; idx++) {
    const clean = rawLines[idx].replace(/\/\/.*$/, '').trim();
    if (!clean) continue;
    const partMatch = /^part\s*=\s*["']([a-zA-Z0-9_-]+)["']\s*;?$/.exec(clean);
    if (partMatch) {
      const found = templates.find((t) => t.id === partMatch[1]);
      if (!found) {
        errors.push({ line: idx + 1, message: `未知零件模板 "${partMatch[1]}"` });
      } else {
        activeTemplate = found;
      }
    }
  }

  const env: Record<string, number> = {};
  for (const p of activeTemplate.params) {
    env[p.key] =
      activeTemplate.id === currentTemplate.id
        ? (currentValues[p.key] ?? p.defaultValue)
        : p.defaultValue;
  }

  let autoOrient: boolean | undefined;

  // Pass 2: evaluate assignments sequentially
  for (let idx = 0; idx < rawLines.length; idx++) {
    const clean = rawLines[idx].replace(/\/\/.*$/, '').trim();
    if (!clean) continue;
    if (/^part\s*=/.test(clean)) continue;

    const orientMatch = /^autoOrient\s*=\s*(true|false)\s*;?$/i.exec(clean);
    if (orientMatch) {
      autoOrient = orientMatch[1].toLowerCase() === 'true';
      continue;
    }

    const assignMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+?)\s*;?$/.exec(clean);
    if (!assignMatch) {
      errors.push({ line: idx + 1, message: `语法应为 key = value; (如 wallThickness = 1.4;)` });
      continue;
    }

    const [, key, rhs] = assignMatch;
    try {
      const rawVal = evaluateSafeExpression(rhs, env);
      const paramDef = activeTemplate.params.find((p) => p.key === key);
      if (paramDef) {
        let clamped = Math.min(paramDef.max, Math.max(paramDef.min, rawVal));
        if (Math.abs(clamped - rawVal) > 1e-6) {
          warnings.push(
            `Line ${idx + 1}: ${key}=${rawVal.toFixed(2)} 超出范围 [${paramDef.min}, ${paramDef.max}]，已安全钳位到 ${clamped}`,
          );
        }
        if (paramDef.step >= 1) {
          clamped = Math.round(clamped);
        }
        env[key] = clamped;
      } else {
        // Local intermediate variable for math expressions!
        env[key] = rawVal;
      }
    } catch (err) {
      errors.push({
        line: idx + 1,
        message: err instanceof Error ? err.message : '表达式求值失败',
      });
    }
  }

  const finalParams: Record<string, number> = {};
  for (const p of activeTemplate.params) {
    finalParams[p.key] = env[p.key];
  }

  return {
    templateId: activeTemplate.id,
    params: finalParams,
    autoOrient,
    errors,
    warnings,
  };
}
