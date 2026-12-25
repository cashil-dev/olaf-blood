import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const RATE = 16000;
const FROM_SECOND = 4;
const MICROPHONE_LEVEL = 32768 / 40;
const SECONDS_TO_WAIT = 300;
const CHIP_REVISION_3 = { bytes: 124, set: [[13, 0x80], [22, 0x10]] } as const;

const [rust, clang, entry = "olaf.chip_assembly.main", seconds = "12", ...only] = process.argv.slice(2);
if (!rust || !clang) {
  console.error("usage: node scripts/esp32-check.ts <olaf-rs checkout> <Espressif clang> [entry] [seconds] [track...]");
  process.exit(2);
}
const olafRs = resolve(rust);
const root = resolve(import.meta.dirname, "..");
const work = mkdtempSync(join(tmpdir(), "olaf-blood-check-"));
const corpus = join(olafRs, "rust/bench/corpus/raw");
const object = join(work, "olaf.o");
const flash = join(work, "flash.bin");
const fuses = join(work, "efuse.bin");

function run(command: string, args: string[], options: { cwd?: string; env?: Record<string, string>; input?: Buffer } = {}) {
  return execFileSync(command, args, {
    cwd: options.cwd ?? work,
    env: { ...process.env, ...options.env },
    input: options.input,
    stdio: ["pipe", "pipe", "ignore"],
    maxBuffer: 2 ** 28,
  }).toString();
}

function microphoneAudio(track: string): Buffer {
  const raw = readFileSync(join(corpus, `${track}.raw`));
  const all = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
  const part = all.subarray(FROM_SECOND * RATE, (FROM_SECOND + Number(seconds)) * RATE);
  const samples = Int16Array.from(part, (x) => Math.max(-32768, Math.min(32767, Math.round(x * MICROPHONE_LEVEL))));
  return Buffer.from(samples.buffer);
}

async function onTheChip(track: string): Promise<{ text: string; instructions?: string }> {
  const serial = join(work, "serial.out");
  rmSync(serial, { force: true });
  const count = process.env.COUNT ? ["-plugin", process.env.COUNT] : [];
  const qemu = spawn(process.env.QEMU ?? "qemu-system-xtensa", [
    "-nographic", "-machine", "esp32", "-monitor", "none", "-serial", `file:${serial}`,
    "-drive", `file=${flash},if=mtd,format=raw`,
    "-drive", `file=${fuses},if=none,format=raw,id=efuse`,
    "-global", "driver=nvram.esp32.efuse,property=drive,value=efuse", ...count,
  ], { stdio: ["ignore", "ignore", "pipe"] });
  let log = "";
  qemu.stderr.setEncoding("utf8").on("data", (part) => (log += part));
  const closed = new Promise((done) => qemu.on("close", done));
  const printed = () => (existsSync(serial) ? readFileSync(serial, "utf8").replaceAll("\r", "") : "");
  for (let waited = 0; waited < SECONDS_TO_WAIT && !/selftest done|panicked|PANIC/.test(printed()); waited++) await sleep(1000);
  qemu.kill();
  await closed;
  const text = /selftest start\n([\s\S]*)\[OLAF\] selftest done/.exec(printed())?.[1];
  if (text === undefined) throw new Error(`the firmware did not finish ${track}:\n${printed().slice(-2000)}`);
  return { text, instructions: /^instructions: (\d+)$/m.exec(log)?.[1] };
}

async function check(track: string): Promise<boolean> {
  const audio = microphoneAudio(track);
  const header = join(work, "reference.h");
  const samples = join(work, "audio.s16");
  writeFileSync(samples, audio);
  writeFileSync(header, run(join(olafRs, "bin/olaf_mem"), ["store", join(corpus, `${track}.raw`), track], { env: { HOME: work } }));
  const reference = { OLAF_FP_REF_MEM: header };
  run("cargo", ["build", "--release", "--manifest-path", join(olafRs, "rust/nostd-check/Cargo.toml")], {
    env: { ...reference, CARGO_TARGET_DIR: join(work, "host") },
  });
  const expected = run(join(work, "host/release/olaf-nostd-check"), ["listen"], { input: audio }).replace(/^.*Mem DB for .*\n/m, "");
  run("cargo", ["+esp", "build", "--release"], {
    cwd: join(root, "esp32"),
    env: { ...reference, OLAF_BLOOD_OBJECT: object, OLAF_SELFTEST_AUDIO: samples, CARGO_TARGET_DIR: join(work, "chip") },
  });
  const firmware = join(work, "chip/xtensa-esp32-none-elf/release/olaf-blood-esp32");
  run("espflash", ["save-image", "--chip", "esp32", "--merge", "--flash-size", "4mb", firmware, flash]);
  const { text, instructions } = await onTheChip(track);
  const same = text === expected;
  const lines = expected.split("\n").filter((line) => /^[1-9]/.test(line)).length;
  console.log(`${track}: ${same ? "identical to Rust" : "DIFFERENT from Rust"}, ${lines} match lines${instructions ? `, ${instructions} instructions` : ""}`);
  return same;
}

try {
  const efuse = Buffer.alloc(CHIP_REVISION_3.bytes);
  for (const [at, value] of CHIP_REVISION_3.set) efuse[at] = value;
  writeFileSync(fuses, efuse);
  execFileSync("node", [join(root, "scripts/esp32-object.ts"), object, resolve(clang), entry], { stdio: "ignore" });
  const tracks = only.length > 0 ? only : readdirSync(corpus).map((file) => file.replace(/\.raw$/, ""));
  let failures = 0;
  for (const track of tracks) if (!(await check(track))) failures++;
  process.exitCode = failures > 0 ? 1 : 0;
} finally {
  rmSync(work, { recursive: true });
}
