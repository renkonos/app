/**
 * Audit theme palettes for WCAG contrast + visual weight.
 *
 *   bun run themes:a11y
 *   bun run themes:a11y -- --json
 *   bun run themes:a11y               # exit 1 on any AA/UI miss (default)
 *   bun run themes:a11y -- --soft     # report only, always exit 0
 *
 * Source of truth: src/themes/theming/palettes (not generated CSS).
 */
import {
  DASHBOARD_THEME_PALETTES,
  type ThemeFamilyDefinition,
  type ThemeModePalette,
} from "../src/themes/theming/palettes";
import {
  auditContrastPairs,
  auditVisualWeight,
  type PairResult,
  type WeightNote,
} from "../src/themes/theming/theme-contrast";

type ModeReport = {
  family: string;
  mode: "dark" | "light";
  pairs: PairResult[];
  weight: WeightNote[];
  fails: PairResult[];
};

const args = new Set(process.argv.slice(2));
const asJson = args.has("--json");
const soft = args.has("--soft");

function auditMode(
  family: ThemeFamilyDefinition,
  mode: "dark" | "light",
  palette: ThemeModePalette,
): ModeReport {
  const pairs = auditContrastPairs(palette.vars);
  return {
    family: family.id,
    mode,
    pairs,
    weight: auditVisualWeight(palette.vars, mode),
    fails: pairs.filter((p) => !p.ok && !p.soft),
  };
}

function collectReports(): ModeReport[] {
  const reports: ModeReport[] = [];
  for (const family of DASHBOARD_THEME_PALETTES) {
    reports.push(auditMode(family, "dark", family.dark));
    if (family.light) {
      reports.push(auditMode(family, "light", family.light));
    }
  }
  return reports;
}

const fmtRatio = (n: number): string => n.toFixed(2);

function printText(reports: ModeReport[]): void {
  let failCount = 0;
  let warnCount = 0;

  for (const report of reports) {
    const label = `${report.family}/${report.mode}`;
    console.log(`\n━━ ${label} ━━`);

    const softFails = report.pairs.filter((p) => !p.ok && p.soft);
    if (report.fails.length === 0 && softFails.length === 0) {
      console.log("  contrast: all checked pairs pass");
    } else {
      for (const fail of report.fails) {
        failCount += 1;
        const tag = fail.kind === "text" ? "TEXT" : "UI";
        console.log(
          `  FAIL ${tag} ${fail.name}: ${fmtRatio(fail.ratio)}:1 (need ${fail.min}:1) [${fail.level}]`,
        );
      }
      for (const warn of softFails) {
        warnCount += 1;
        console.log(
          `  WARN ${warn.name}: ${fmtRatio(warn.ratio)}:1 (soft UI, need ${warn.min}:1)`,
        );
      }
    }

    // Near-misses: pass but under AAA for core text, or UI under 4.5
    const near = report.pairs.filter(
      (p) => p.ok && p.kind === "text" && p.ratio < 7 && p.name === "fg/bg",
    );
    for (const n of near) {
      console.log(
        `  note  fg/bg ${fmtRatio(n.ratio)}:1 (AA ok, below AAA 7:1)`,
      );
    }

    if (report.weight.length === 0) {
      console.log("  weight: ok");
    } else {
      for (const note of report.weight) {
        warnCount += 1;
        console.log(`  WEIGHT ${note.code}: ${note.message}`);
      }
    }
  }

  const modes = reports.length;
  const families = new Set(reports.map((r) => r.family)).size;
  console.log(
    `\n── summary: ${families} families, ${modes} modes, ${failCount} contrast fails, ${warnCount} weight notes`,
  );
}

const reports = collectReports();

if (asJson) {
  console.log(JSON.stringify(reports, null, 2));
} else {
  printText(reports);
}

const contrastFails = reports.reduce((n, r) => n + r.fails.length, 0);
if (!soft && contrastFails > 0) {
  process.exit(1);
}
