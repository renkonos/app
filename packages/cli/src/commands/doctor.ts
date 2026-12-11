import { type CheckReport, runDoctor } from "../../../../scripts/doctor.ts";

export interface DoctorOptions {
  json?: boolean;
}

export interface DoctorReport {
  ok: boolean;
  checks: CheckReport[];
}

/** Wraps `scripts/doctor.ts` — the single source of truth for env checks. */
export async function doctorCommand(
  opts: DoctorOptions = {},
): Promise<DoctorReport> {
  const { ok, reports } = await runDoctor({ quiet: opts.json });
  return { ok, checks: reports };
}
