import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CaseResult } from "./executors";
import { OUTPUT_QUALITY } from "./judge";
import type { Response } from "./recorder";
import { describeCall } from "./scorers";

/** One run of the evals, as it's saved. */
export type Run = {
  /** As an ISO date. */
  date: string;
  model: string;
  /** Missing if the explanations weren't judged. */
  judge?: string;
  /** What the model was told, as changing it is the main thing that changes the scores. */
  instructions: string;
  /** It's saved after every case, so one that was stopped is missing some, or the judge's scores. */
  isFinished: boolean;
  cases: CaseResult[];
};

/**
 * The run to compare with, if there is one, and how many later ones were passed over. That's the
 * latest that finished with the coach's service working throughout, or else the latest finished.
 */
export function readLastRun(folder: string): { last?: Run; skipped: number } {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return { skipped: 0 }; // Nothing has been saved yet.
  }
  let fallback: { last?: Run; skipped: number } | undefined;
  // They're named by date, so the last by name is the latest.
  const files = names.filter((name) => name.endsWith(".json")).sort();
  for (const [skipped, name] of files.reverse().entries()) {
    const run = readRun(folder, name);
    if (!run?.isFinished) continue;
    if (!run.cases.some(hadOutage)) {
      return { last: run, skipped };
    }
    fallback ??= { last: run, skipped };
  }
  return fallback ?? { skipped: files.length };
}

const hadOutage = ({ responses }: CaseResult) => responses.some(({ isOutage }) => isOutage);

function readRun(folder: string, name: string): Run | undefined {
  try {
    const run = JSON.parse(readFileSync(join(folder, name), "utf8")) as Run | null;
    if (Array.isArray(run?.cases)) return run;
  } catch {
    // Said below.
  }
  console.error(`${name} is damaged, so it can't be compared with.`);
  return undefined;
}

/** Saves a run, in place of what was saved of it so far, and gives the file's path. */
export function saveRun(folder: string, run: Run): string {
  mkdirSync(folder, { recursive: true });
  // Windows doesn't allow colons in names.
  const path = join(folder, `${run.date.replaceAll(":", "-")}.json`);
  // Renamed once it's whole, so that being stopped half way doesn't damage what was there.
  writeFileSync(`${path}.part`, `${JSON.stringify(run, null, 2)}\n`);
  renameSync(`${path}.part`, path);
  return path;
}

/** The API's reasons for a reply that finished normally. Any other may mean it was cut off. */
const NORMAL_REASONS = ["stop", "tool_calls"];

const TITLES = { turn: "Single turns", game: "Whole games" };

/** A case's scores. If it didn't do all it should have, what was wanted and what it did. */
function listCase({ id, kind, scores, wanted, responses, coaching }: CaseResult): string[] {
  const named = Object.entries(scores);
  const shown = named.map(([name, score]) => `${name} ${Math.round(score * 100)}%`);
  const line = `  ${id}: ${shown.join(", ")}`;
  const usedTools = named.every(([name, score]) => name === OUTPUT_QUALITY || score === 1);
  const hasAnswer = kind === "turn" || coaching?.kind === "explained";
  if (usedTools && hasAnswer) return [line];
  return [line, `    Wanted: ${wanted}`, `    Did:    ${describeSteps(responses)}`];
}

/** Each tool it used, with the move it was for, and each reply it wrote instead. */
function describeSteps(responses: readonly Response[]): string {
  const steps = responses.flatMap(({ reply, failure }, turn) => {
    if (!reply) return [failure ?? "ran out of time"];
    if (!reply.toolCalls.length) return [`replied "${shorten(reply.content)}"`];
    // What a reply's tools gave back is recorded with the response after it.
    const results = responses[turn + 1]?.toolResults;
    return reply.toolCalls.map(
      (call, index) => `${describeCall(call)}${results?.[index]?.failedBy ? " (failed)" : ""}`,
    );
  });
  return steps.join(", ");
}

const MOST_SHOWN = 80;

/** The start of a reply, on one line. */
function shorten(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > MOST_SHOWN ? `${line.slice(0, MOST_SHOWN)}...` : line;
}

/** The scores as text, each with how it has changed since the last run. */
export function describeRun(run: Run, last?: Run, skipped = 0): string {
  const judgeDescription = run.judge ?? "none, so the explanations weren't judged";
  const lines: string[] = [`Model: ${run.model}`, `Judge: ${judgeDescription}`];
  if (run.judge === run.model) {
    lines.push("The model judged its own explanations, so don't rely on those scores alone.");
  }
  if (skipped) {
    const runs = skipped === 1 ? "The last run wasn't" : `The last ${skipped} runs weren't`;
    lines.push(`${runs} compared with, as something stopped or went wrong.`);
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
    lines.push(...cases.filter(({ problem }) => !problem).flatMap(listCase), "");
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

  const errors = run.cases.flatMap(({ id, problem, responses }) =>
    problem ? [] : responses.flatMap(({ failure }) => (failure ? `  ${id}: ${failure}` : [])),
  );
  if (errors.length) {
    lines.push("", `Errors that count against the model (${errors.length}):`, ...errors);
  }

  const unusual: string[] = [];
  let withoutReason = 0;
  for (const { id, responses } of run.cases) {
    for (const { reply } of responses) {
      if (!reply) continue;
      if (!reply.finishReason) withoutReason++;
      else if (!NORMAL_REASONS.includes(reply.finishReason)) {
        unusual.push(`  ${id}: ${reply.finishReason}`);
      }
    }
  }
  if (unusual.length) {
    lines.push("", `Replies that may have been cut off (${unusual.length}):`, ...unusual);
  }
  if (withoutReason) lines.push("", `Replies that didn't say why they stopped: ${withoutReason}`);

  const times = run.cases.flatMap(({ responses }) => responses.map(({ ms }) => ms));
  if (times.length) {
    lines.push("", `Slowest response: ${(Math.max(...times) / 1000).toFixed(1)} seconds`);
  }
  return lines.join("\n");
}

/** Only over the cases that have this score in both runs, so that the same ones are compared. */
function describeChange(name: string, cases: CaseResult[], run: Run, last?: Run): string {
  // Two judges can't be compared.
  if (!last || (name === OUTPUT_QUALITY && run.judge !== last.judge)) return "";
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
