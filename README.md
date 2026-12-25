# Olaf in Blood

The core of [Olaf](https://github.com/JorenSix/Olaf), Joren Six's audio fingerprinting program, written in [Blood](https://github.com/anomalyco/blood) 0.0.22. It is a port of the Rust version, [olaf-rs](https://github.com/CasHil/olaf-rs).

It turns raw audio into fingerprints and matches them against one reference recording in memory. The index on disk is not ported.

```sh
blood build olaf.mem.main -o olaf_mem --opt 3
./olaf_mem store song.raw song > reference.h
OLAF_FP_REF_MEM=reference.h ./olaf_mem query excerpt.raw excerpt
```

Audio is 32-bit float, 16 kHz, mono. `olaf.desktop.main` has the `print` command with the desktop settings.

## Same output as Rust

Output, messages and exit codes are byte for byte those of olaf-rs `08e1029` (CPU times left out):

- 41 recorded cases: `node scripts/replay.ts <olaf-rs checkout> <olaf_mem> <olaf_desktop>`
- 16 tracks, 12 minutes of audio, and 24 odd inputs such as silence, NaN and half a sample
- 16 tracks matched against each of 3 other reference recordings
- On the emulated ESP32: up to 12 seconds of 15 of the 16 tracks, one being too short (`scripts/esp32-check.ts`)

`blood test` runs the unit tests.

## On an ESP32

Blood 0.0.22 has no ESP32 target. `scripts/esp32-object.ts` takes the LLVM IR it writes for 32-bit WebAssembly, points it at the ESP32 and compiles it with [Espressif's clang](https://github.com/espressif/llvm-project/releases). `esp32/` is a small Rust program that starts the chip, links Blood in and gives it 128 KiB of memory, the same as olaf-rs. The audio is compiled into the firmware: reading a microphone is not ported.

```sh
node scripts/esp32-object.ts olaf.o <Espressif clang> olaf.chip_assembly.main
cd esp32
OLAF_BLOOD_OBJECT=$PWD/../olaf.o OLAF_FP_REF_MEM=reference.h OLAF_SELFTEST_AUDIO=audio.s16 cargo +esp build --release
```

This needs LLVM's `llvm-link` and `opt`, [espup](https://github.com/esp-rs/espup)'s Rust and GCC, and `olaf.o` as an absolute path. `node scripts/esp32-check.ts <olaf-rs checkout> <Espressif clang>` builds the firmware, runs it in [Espressif's QEMU](https://github.com/espressif/qemu/releases) and compares what it prints with olaf-rs.

Instructions per second of audio, 12 seconds of `drese-midi` (14 matches):

| Program | Million |
| --- | ---: |
| Blood, the desktop version as it was | 10.9 |
| Blood, `olaf.chip.main` | 4.8 |
| **Blood with assembly, `olaf.chip_assembly.main`** | **3.2** |
| Rust, before the same work | 11.0 |
| Rust with the same assembly | 3.2 |

Counted in QEMU, starting up left out. It is a count, not time: waits for flash and the float unit are not in it, and neither version has run on a real board yet. The assembly in `esp32/asm` is written by a generator in olaf-rs and used by both.

## Speed

Fingerprinting the 16 tracks with `store`, one core of an Intel Xeon with AVX-512, median of 20 interleaved rounds:

| Program | ms | Against Rust |
| --- | --- | --- |
| Blood, first working version | 111 | 1.26x |
| **Blood** | **75** | **0.85x** |
| Rust, as released | 88 | 1.00x |
| Rust with the same FFT changes | 73 | 0.84x |
| C, clang -O3 -flto | 135 | 1.54x |
| C, gcc -O2, as upstream builds it | 163 | 1.85x |

The FFT changes are fixed pass sizes and no copies between buffers. Blood targets x86-64-v3 by default; Rust built for that CPU takes 0.99x. Blood keeps its overflow and bounds checks, and Rust releases have no overflow checks. The first and fourth rows come from separate runs with their own Rust baseline.

Rerun: `node scripts/bench.ts <folder with .raw audio> 20 store,query,print rust=<program> blood=<program>`

## License

AGPL-3.0, like Olaf. Olaf is by [Joren Six](https://github.com/JorenSix/Olaf). `src/pffft.blood` and `src/lane_fft.blood` are translations of PFFFT and keep its FFTPACK license.
