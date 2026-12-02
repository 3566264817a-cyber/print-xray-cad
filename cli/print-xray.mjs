#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { analyzePrintability } from '../src/cad/analyzer.ts';
import { autoOrientMesh } from '../src/cad/autoOrient.ts';
import { exportBinaryStl, exportThreeMf } from '../src/cad/exporters.ts';
import { parseStl } from '../src/cad/stlParser.ts';
import { getDefaultParams, getTemplateById, PARAMETRIC_TEMPLATES } from '../src/cad/templates.ts';

function printUsage() {
  console.log(`PrintXrayCAD Headless AI-to-CAD Printability Gate CLI

Usage:
  node cli/print-xray.mjs check <file.stl> [options]
    --max-overhang <pct>     Max allowed >45deg overhang ratio % (default: 5.0)
    --min-wall <mm>          Minimum printable wall thickness mm (default: 0.8)
    --auto-orient <out.stl>  Auto-orient to best print pose and save fixed Binary STL
    --json                   Output structured JSON report for CI / AI agents

  node cli/print-xray.mjs generate <template-id> --out <out.stl|out.3mf> [options]
    --auto-orient            Apply optimal bed orientation before exporting
    --param key=value        Override template parameter (repeatable)

  node cli/print-xray.mjs list
    List all built-in parametric CAD templates
`);
}

function parseFlags(args) {
  const flags = { _: [], params: {} };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--json') {
      flags.json = true;
    } else if (arg === '--auto-orient') {
      if (args[i + 1] && !args[i + 1].startsWith('--')) {
        flags.autoOrientOut = args[++i];
      } else {
        flags.autoOrient = true;
      }
    } else if (arg === '--max-overhang' && args[i + 1]) {
      flags.maxOverhang = Number(args[++i]);
    } else if (arg === '--min-wall' && args[i + 1]) {
      flags.minWall = Number(args[++i]);
    } else if (arg === '--out' && args[i + 1]) {
      flags.out = args[++i];
    } else if (arg === '--param' && args[i + 1]) {
      const pair = args[++i];
      const eq = pair.indexOf('=');
      if (eq > 0) {
        flags.params[pair.slice(0, eq)] = Number(pair.slice(eq + 1));
      }
    } else {
      flags._.push(arg);
    }
  }
  return flags;
}

function formatSummary(filePath, report, orientResult, maxOverhang, gatePassed) {
  const b = report.bounds.size;
  const lines = [
    `=== PrintXrayCAD DFM Gate Audit: ${path.basename(filePath)} ===`,
    `Dimensions        : ${b.x.toFixed(1)} x ${b.y.toFixed(1)} x ${b.z.toFixed(1)} mm`,
    `Triangles         : ${report.triangleCount} (${report.volumeCm3.toFixed(2)} cm^3, ~${report.estimatedFilamentGrams.toFixed(1)} g PLA)`,
    `Watertight        : ${report.watertight ? 'PASS (0 open, 0 non-manifold)' : `FAIL (${report.openEdges} open, ${report.nonManifoldEdges} non-manifold)`}`,
    `Overhang (>45deg) : ${report.overhangRatio.toFixed(2)}% (${report.overhangAreaMm2.toFixed(1)} mm^2, limit <= ${maxOverhang.toFixed(1)}%)`,
    `Thin Wall (<0.8mm): ${report.thinWallFaceCount} faces (min ${report.minThicknessMm !== null ? `${report.minThicknessMm.toFixed(2)} mm` : 'OK >= 2.0 mm'})`,
    `Bed Contact       : ${report.bedContactAreaMm2.toFixed(1)} mm^2 (${report.bedContactRatio.toFixed(1)}%)`,
    `Printability Score: ${report.score} / 100`,
  ];

  if (report.toleranceChecks.length > 0) {
    lines.push('Tolerance Audit   :');
    for (const t of report.toleranceChecks) {
      lines.push(`  - [${t.status.toUpperCase()}] ${t.label}: D=${t.actualMm.toFixed(2)} mm (comp ${t.compensationMm >= 0 ? '+' : ''}${t.compensationMm.toFixed(2)} mm)`);
    }
  }

  if (orientResult) {
    lines.push(
      `Auto-Orient Hint  : best="${orientResult.bestId}" -> overhang ${orientResult.orientedReport.overhangRatio.toFixed(2)}%, bed contact ${orientResult.orientedReport.bedContactAreaMm2.toFixed(1)} mm^2`,
    );
  }

  lines.push(`Gate Verdict      : ${gatePassed ? 'PASS (Ready for Slicing)' : 'FAIL (Blocked by Printability Gate)'}`);
  return lines.join('\n');
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    printUsage();
    process.exit(argv.length === 0 ? 2 : 0);
  }

  const cmd = argv[0];
  const flags = parseFlags(argv.slice(1));

  if (cmd === 'list') {
    if (flags.json) {
      console.log(
        JSON.stringify(
          PARAMETRIC_TEMPLATES.map((t) => ({
            id: t.id,
            category: t.category,
            nameZh: t.nameZh,
            nameEn: t.nameEn,
            params: t.params.map((p) => ({
              key: p.key,
              defaultValue: p.defaultValue,
              min: p.min,
              max: p.max,
              unit: p.unit,
            })),
          })),
          null,
          2,
        ),
      );
      process.exit(0);
    }
    console.log(`Available Templates (${PARAMETRIC_TEMPLATES.length}):`);
    for (const t of PARAMETRIC_TEMPLATES) {
      console.log(`  - ${t.id.padEnd(22)} | ${t.nameZh} (${t.nameEn})`);
    }
    process.exit(0);
  }

  if (cmd === 'generate') {
    const templateId = flags._[0];
    if (!templateId) {
      console.error('Error: missing <template-id>. Run `node cli/print-xray.mjs list`.');
      process.exit(2);
    }
    const tpl = getTemplateById(templateId);
    const params = { ...getDefaultParams(tpl), ...flags.params };
    let mesh = tpl.build(params);
    if (flags.autoOrient || flags.autoOrientOut) {
      mesh = autoOrientMesh(mesh).orientedMesh;
    }
    const outPath = flags.out || `${tpl.id}.stl`;
    const absOut = path.resolve(outPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    if (absOut.toLowerCase().endsWith('.3mf')) {
      fs.writeFileSync(absOut, exportThreeMf(mesh, tpl.nameEn));
    } else {
      fs.writeFileSync(absOut, exportBinaryStl(mesh, `PrintXrayCAD ${tpl.id}`));
    }
    const report = analyzePrintability(mesh);
    if (flags.json) {
      console.log(
        JSON.stringify(
          {
            output: absOut,
            template: tpl.id,
            watertight: report.watertight,
            overhangRatio: Number(report.overhangRatio.toFixed(2)),
            thinWallFaceCount: report.thinWallFaceCount,
            score: report.score,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(
        `Generated ${absOut} (${report.triangleCount} tris, watertight=${report.watertight}, overhang=${report.overhangRatio.toFixed(2)}%, score=${report.score}/100)`,
      );
    }
    process.exit(0);
  }

  if (cmd === 'check') {
    const filePath = flags._[0];
    if (!filePath) {
      console.error('Error: missing <file.stl> path.');
      printUsage();
      process.exit(2);
    }
    const absPath = path.resolve(filePath);
    if (!fs.existsSync(absPath)) {
      console.error(`Error: file not found: ${absPath}`);
      process.exit(2);
    }

    const maxOverhang = Number.isFinite(flags.maxOverhang) ? flags.maxOverhang : 5.0;
    const minWall = Number.isFinite(flags.minWall) ? flags.minWall : 0.8;

    let mesh;
    try {
      const buf = fs.readFileSync(absPath);
      mesh = parseStl(buf, path.basename(absPath));
    } catch (err) {
      console.error(`Error parsing STL: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(2);
    }

    const report = analyzePrintability(mesh, {
      overhangThresholdDeg: 45.0,
      thinWallThresholdMm: minWall,
    });
    const orientResult = autoOrientMesh(mesh);

    if (flags.autoOrientOut) {
      const absFixed = path.resolve(flags.autoOrientOut);
      fs.mkdirSync(path.dirname(absFixed), { recursive: true });
      fs.writeFileSync(absFixed, exportBinaryStl(orientResult.orientedMesh));
    }

    const gatePassed =
      report.watertight &&
      report.overhangRatio <= maxOverhang &&
      report.thinWallFaceCount === 0;

    if (flags.json) {
      console.log(
        JSON.stringify(
          {
            file: absPath,
            gatePassed,
            score: report.score,
            verdict: report.verdict,
            watertight: report.watertight,
            openEdges: report.openEdges,
            nonManifoldEdges: report.nonManifoldEdges,
            triangleCount: report.triangleCount,
            boundsMm: report.bounds.size,
            volumeCm3: Number(report.volumeCm3.toFixed(3)),
            overhangRatioPct: Number(report.overhangRatio.toFixed(2)),
            overhangAreaMm2: Number(report.overhangAreaMm2.toFixed(2)),
            thinWallFaceCount: report.thinWallFaceCount,
            minThicknessMm: report.minThicknessMm !== null ? Number(report.minThicknessMm.toFixed(3)) : null,
            bedContactAreaMm2: Number(report.bedContactAreaMm2.toFixed(2)),
            bedContactRatioPct: Number(report.bedContactRatio.toFixed(2)),
            toleranceChecks: report.toleranceChecks.map((t) => ({
              label: t.label,
              kind: t.kind,
              actualMm: Number(t.actualMm.toFixed(2)),
              status: t.status,
            })),
            autoOrient: {
              bestId: orientResult.bestId,
              changed: orientResult.changed,
              projectedOverhangRatioPct: Number(orientResult.orientedReport.overhangRatio.toFixed(2)),
              projectedBedContactAreaMm2: Number(orientResult.orientedReport.bedContactAreaMm2.toFixed(2)),
            },
          },
          null,
          2,
        ),
      );
    } else {
      console.log(formatSummary(absPath, report, orientResult, maxOverhang, gatePassed));
    }

    process.exit(gatePassed ? 0 : 1);
  }

  console.error(`Unknown command "${cmd}".`);
  printUsage();
  process.exit(2);
}

main();
