import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [output, clang, entry = "olaf.chip.main", heapBytes = "131072"] = process.argv.slice(2);
if (!output || !clang) {
  console.error("usage: node scripts/esp32-object.ts <output.o> <Espressif clang> [olaf.chip.main | olaf.chip_assembly.main] [heap bytes]");
  process.exit(2);
}

const ESP32 = {
  triple: "xtensa-esp32-none-elf",
  layout: "e-m:e-p:32:32-v1:8:8-i64:64-i128:128-n32",
};
const package_ = resolve(import.meta.dirname, "..");
const work = mkdtempSync(join(tmpdir(), "olaf-blood-esp32-"));

function run(command: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  execFileSync(command, args, {
    cwd: package_,
    env: { ...process.env, ...env },
    stdio: ["ignore", "ignore", "inherit"],
  });
}

function replaceOnce(text: string, pattern: RegExp, replacement: string): string {
  if (!pattern.test(text)) throw new Error(`the compiler output has no ${pattern}`);
  return text.replace(pattern, replacement);
}

function growWithinTheArena(ir: string): string {
  return replaceOnce(
    ir,
    /define private i1 @__blood_wasm_grow_to\(i64 %end64\)([^{]*)\{[\s\S]*?\n\}/,
    [
      "define private i1 @__blood_wasm_grow_to(i64 %end64)$1{",
      "  %base = ptrtoint ptr @__heap_base to i32",
      `  %limit = add i32 %base, ${Number(heapBytes)}`,
      "  %limit64 = zext i32 %limit to i64",
      "  %fits = icmp ule i64 %end64, %limit64",
      "  ret i1 %fits",
      "}",
    ].join("\n"),
  );
}

function retarget(ir: string): string {
  let text = growWithinTheArena(ir);
  text = replaceOnce(text, /^target datalayout = .*$/m, `target datalayout = "${ESP32.layout}"`);
  text = replaceOnce(text, /^target triple = .*$/m, `target triple = "${ESP32.triple}"`);
  text = replaceOnce(text, /^define i32 @main\(/m, "define i32 @olaf_blood_run(");
  return text
    .replaceAll(/\bthread_local(\([a-z]+\))? global\b/g, "global")
    .replaceAll(/call [^\n]*@llvm\.threadlocal\.address\.p0\(ptr [^@\n]*(@[^ )]+)\)/g, "getelementptr i8, ptr $1, i32 0")
    .replaceAll(/^define private /gm, "define internal ")
    .replaceAll(/ "frame-pointer"="[^"]*"/g, "")
    .replaceAll(/ "target-(cpu|features)"="[^"]*"/g, "")
    .replaceAll(/^declare [^\n]*@llvm\.(wasm|threadlocal)\.[^\n]*$/gm, "");
}

try {
  const shards = join(work, "ir");
  run("blood", ["build", entry, "--emit", "ir", "--target", "wasm32-unknown-unknown", "-o", shards], {
    BLOOD_CPU: "-mno-simd128",
  });
  const files = readdirSync(shards).filter((f) => f.endsWith(".ll")).map((f) => join(shards, f));
  const linked = join(work, "linked.ll");
  run("llvm-link", ["-S", ...files, "-o", linked]);
  run("opt", ["-S", "-passes=internalize,globaldce", "-internalize-public-api-list=main", linked, "-o", linked]);
  const retargeted = join(work, "esp32.ll");
  writeFileSync(retargeted, retarget(readFileSync(linked, "utf8")));
  if (process.env.KEEP_IR) writeFileSync(process.env.KEEP_IR, readFileSync(retargeted));
  run(clang, [
    `--target=${ESP32.triple}`, "-mcpu=esp32", "-O3", "-ffunction-sections", "-fdata-sections",
    "-Wno-override-module", "-c", retargeted, "-o", resolve(output),
  ]);
} finally {
  rmSync(work, { recursive: true });
}
