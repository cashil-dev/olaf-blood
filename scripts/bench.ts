import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { basename, join, resolve } from "node:path";

type Program = { name: string; path: string };

const [folder, roundsText, commandList, ...programList] = process.argv.slice(2);
const rounds = Number(roundsText);
if (!folder || !(rounds >= 5) || !commandList || programList.length < 2) {
  console.error("usage: node scripts/bench.ts <folder with .raw audio> <rounds, at least 5> <print,query,...> <name=program> <name=program> ...");
  process.exit(2);
}
const programs: Program[] = programList.map((text) => {
  const at = text.indexOf("=");
  return { name: text.slice(0, at), path: resolve(text.slice(at + 1)) };
});
const tracks = readdirSync(folder).filter((file) => file.endsWith(".raw")).sort();
const audio = tracks.flatMap((file) => [join(folder, file), basename(file, ".raw")]);

function shuffled<T>(items: T[]): T[] {
  return items
    .map((item) => ({ item, order: Math.random() }))
    .sort((a, b) => a.order - b.order)
    .map(({ item }) => item);
}

function milliseconds(program: Program, args: string[]): number {
  const start = process.hrtime.bigint();
  const run = spawnSync("taskset", ["-c", "2", program.path, ...args], { stdio: "ignore" });
  const elapsed = Number(process.hrtime.bigint() - start) / 1e6;
  if (run.status !== 0) throw new Error(`${program.name} ${args[0]} exited with ${run.status}`);
  return elapsed;
}

function digest(program: Program, args: string[]): string {
  const output = execFileSync(program.path, args, { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 });
  return createHash("sha256").update(output).digest("hex");
}

function quantile(sorted: number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

function middleHalfOfRatios(times: number[], baseline: number[]): { median: number; low: number; high: number } {
  const ratios = times.map((time, i) => time / baseline[i]).sort((a, b) => a - b);
  return { median: quantile(ratios, 0.5), low: quantile(ratios, 0.25), high: quantile(ratios, 0.75) };
}

console.log(`${cpus()[0].model}, load ${loadavg()[0].toFixed(2)}, ${tracks.length} tracks, ${rounds} rounds`);
for (const command of commandList.split(",")) {
  const args = [command, ...audio];
  const digests = new Set(programs.map((program) => digest(program, args)));
  if (digests.size !== 1) throw new Error(`${command}: the programs print different output`);
  const times = new Map(programs.map((program) => [program.name, [] as number[]]));
  for (const program of programs) milliseconds(program, args);
  for (let round = 0; round < rounds; round += 1) {
    for (const program of shuffled(programs)) times.get(program.name)?.push(milliseconds(program, args));
  }
  const baseline = times.get(programs[0].name) ?? [];
  console.log(`\n${command}, same output\n  median ms   min ms   against ${programs[0].name} (middle half)`);
  for (const { name } of programs) {
    const measured = times.get(name) ?? [];
    const sorted = [...measured].sort((a, b) => a - b);
    const { median, low, high } = middleHalfOfRatios(measured, baseline);
    console.log(
      `  ${quantile(sorted, 0.5).toFixed(1).padStart(9)} ${sorted[0].toFixed(1).padStart(8)}   ${median.toFixed(2)}x (${low.toFixed(2)} to ${high.toFixed(2)})  ${name}`,
    );
  }
}
