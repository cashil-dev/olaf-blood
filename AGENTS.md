This is a Blood package (`package.blood` + `.blood` files).
Run `blood guide` for syntax/laws, `blood guide std` for typed stdlib signatures, and `blood guide list` for all topics.
Run `blood check` and `blood test` after edits (both auto-sync disk).
Output must stay byte for byte equal to olaf-rs: after a change, run `scripts/replay.ts` (see README.md).
Keep hot loops on slices of a fixed length (`work[..VECTORS]`), or their bounds checks come back; `blood profile olaf.mem.main --static` counts them.
After a change to `src/chip`, `src/lane_fft.blood`, `src/lazy_peaks.blood` or `src/listener.blood`, run `scripts/esp32-check.ts` too.
`esp32/asm` comes from olaf-rs (`rust/olaf/asm`): change it there and copy it.
