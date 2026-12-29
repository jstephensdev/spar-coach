import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CaseResult } from "./executors";
import { JUDGED } from "./judge";

/** One run of the evals, as it's saved. */
export type Run = {
  /** As an ISO date. */
  date: string;
  model: string;
  judge: string;
  /** What the model was told, as changing it is the main thing that changes the scores. */
  instructions: string;
  cases: CaseResult[];
};

/** The last run saved in this folder, or nothing if there isn't one that can be read. */
export function readLastRun(folder: string): Run | undefined {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return undefined; // Nothing has been saved yet.
  }
  // They're named by date, so the last by name is the latest.
  const last = names
    .filter((name) => name.endsWith(".json"))
    .sort()
    .at(-1);
  if (!last) return undefined;
  try {
    const run = JSON.parse(readFileSync(join(folder, last), "utf8")) as Run | null;
    if (Array.isArray(run?.cases)) return run;
  } catch {
    // Said below.
  }
  console.error(`${last} is damaged, so there's nothing to compare with.`);
  return undefined;
}

/** Saves a run and gives the file's path. */
export function saveRun(folder: string, run: Run): string {
  mkdirSync(folder, { recursive: true });
  // Windows doesn't allow colons in names.
  const path = join(folder, `${run.date.replaceAll(":", "-")}.json`);
  writeFileSync(path, `${JSON.stringify(run, null, 2)}\n`, { flag: "wx" });
  return path;
}

const TITLES = { turn: "Single turns", game: "Whole games" };

/** The scores as text, each with how it has changed since the last run. */
export function describeRun(run: Run, last?: Run): string {
  const lines: string[] = [`Model: ${run.model}`, `Judge: ${run.judge}`];
  if (run.judge === run.model) {
    lines.push("The model judged its own explanations, so don't rely on those scores alone.");
  }
  if (last) {
    lines.push(`Compared with ${last.date}:`);
    const changed = (["model", "judge", "instructions"] as const).filter(
      (part) => run[part] !== last[part],
    );
    lines.push(
      `Changed since then: ${changed.join(", ") || "neither the model nor what it's told"}`,
    );
  }

  for (const kind of ["turn", "game"] as const) {
    const cases = run.cases.filter((one) => one.kind === kind);
    if (!cases.length) continue;
    lines.push("", `${TITLES[kind]} (${cases.length})`);
    for (const name of new Set(cases.flatMap(({ scores }) => Object.keys(scores)))) {
      const now = average(cases, name);
      const shown = now === undefined ? "-" : `${Math.round(now * 100)}%`;
      lines.push(
        `  ${name.padEnd(32)}${shown.padStart(5)}${describeChange(name, cases, run, last)}`,
      );
    }
  }

  const failed = run.cases.filter(({ problem }) => problem);
  if (failed.length) {
    lines.push("", `Not scored, as something failed (${failed.length} of ${run.cases.length}):`);
    lines.push(...failed.map(({ id, problem }) => `  ${id}: ${problem}`));
  }

  const times = run.cases.flatMap(({ responses }) => responses.map(({ ms }) => ms));
  if (times.length) {
    lines.push("", `Slowest response: ${(Math.max(...times) / 1000).toFixed(1)} seconds`);
  }
  const unjudged = run.cases.reduce((sum, one) => sum + (one.unjudged ?? 0), 0);
  if (unjudged) lines.push(`Explanations the judge gave no usable answer about: ${unjudged}`);
  return lines.join("\n");
}

/** Only over the cases that have this score in both runs, so that the same ones are compared. */
function describeChange(name: string, cases: CaseResult[], run: Run, last?: Run): string {
  // Two judges can't be compared.
  if (!last || (name.startsWith(JUDGED) && run.judge !== last.judge)) return "";
  const isIn = (one: CaseResult, others: CaseResult[]) =>
    others.some(
      ({ kind, id, scores }) =>
        kind === one.kind && id === one.id && typeof scores[name] === "number",
    );
  const shared = cases.filter((one) => isIn(one, last.cases) && isIn(one, cases));
  const now = average(shared, name);
  const before = average(
    last.cases.filter((one) => isIn(one, shared)),
    name,
  );
  if (now === undefined || before === undefined) return "";
  const change = Math.round(now * 100) - Math.round(before * 100);
  const words = change ? `${change > 0 ? "up" : "down"} ${Math.abs(change)}` : "same";
  return `  (${words} over ${shared.length} ${shared.length === 1 ? "case" : "cases"})`;
}

function average(cases: readonly CaseResult[], name: string): number | undefined {
  const values = cases
    .map(({ scores }) => scores[name])
    .filter((value) => typeof value === "number");
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined;
}
