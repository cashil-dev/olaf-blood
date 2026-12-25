import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

type Case = { name: string; program: string; folder: string };
const THROUGH_A_PIPE = 'sh "$@" | cat';

type Outcome = { name: string; problem: string | undefined };

const [olafRs, memProgram, desktopProgram] = process.argv.slice(2).map((path) => resolve(path));
if (!olafRs || !memProgram || !desktopProgram) {
  console.error("usage: node scripts/replay.ts <olaf-rs checkout> <olaf.mem.main binary> <olaf.desktop.main binary>");
  process.exit(2);
}

function casesIn(folder: string, program: string, prefix: string): Case[] {
  return readdirSync(join(olafRs, "rust", folder))
    .filter((file) => file.endsWith(".toml") && file.startsWith(prefix))
    .map((file) => ({ name: file.slice(0, -".toml".length), program, folder: join(olafRs, "rust", folder) }));
}

function argumentsOf(toml: string): string[] {
  const list = /^args = (\[[\s\S]*?\])$/m.exec(toml)?.[1];
  if (!list) throw new Error("a case without args");
  return JSON.parse(list);
}

function lineMatches(expected: string, actual: string): boolean {
  const [start, ...rest] = expected.split("[..]");
  if (rest.length === 0) return expected === actual;
  const end = rest.join("[..]");
  return actual.length >= start.length + end.length && actual.startsWith(start) && actual.endsWith(end);
}

function matches(expected: string, actual: string): boolean {
  const lines = actual.split("\n");
  const expectedLines = expected.split("\n");
  return lines.length === expectedLines.length && lines.every((line, i) => lineMatches(expectedLines[i], line));
}

function replay({ name, program, folder }: Case): Promise<Outcome> {
  const args = argumentsOf(readFileSync(join(folder, `${name}.toml`), "utf8"));
  const session = join(olafRs, "rust", "olaf_session.sh");
  const child = spawn("sh", ["-c", THROUGH_A_PIPE, "sh", session, program, ...args]);
  const output = { stdout: "", stderr: "" };
  child.stdout.setEncoding("utf8").on("data", (text) => (output.stdout += text));
  child.stderr.setEncoding("utf8").on("data", (text) => (output.stderr += text));
  return new Promise((done) =>
    child.on("close", () => {
      const differing = (["stdout", "stderr"] as const).filter((stream) => {
        const expected = readFileSync(join(folder, `${name}.${stream}`), "utf8");
        return !matches(expected.trimEnd(), output[stream].trimEnd());
      });
      done({ name, problem: differing.length > 0 ? `${differing.join(" and ")} differ` : undefined });
    }),
  );
}

const cases = [...casesIn("mem-cases", memProgram, ""), ...casesIn("app-cases", desktopProgram, "print-")];
const expectedAtLeast = 40;
const outcomes: Outcome[] = [];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let next = cases.pop(); next; next = cases.pop()) outcomes.push(await replay(next));
  }),
);
const failures = outcomes.filter((outcome) => outcome.problem);
for (const { name, problem } of failures) console.log(`DIFF ${name}: ${problem}`);
console.log(`${outcomes.length - failures.length} of ${outcomes.length} recorded cases identical`);
process.exit(failures.length > 0 || outcomes.length < expectedAtLeast ? 1 : 0);
