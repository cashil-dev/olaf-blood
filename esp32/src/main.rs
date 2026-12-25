#![no_std]
#![no_main]
#![feature(asm_experimental_arch)]

use core::cell::UnsafeCell;
use core::sync::atomic::{AtomicUsize, Ordering};

use esp_backtrace as _;
use esp_hal::main;
use esp_println::{print, println};

esp_bootloader_esp_idf::esp_app_desc!();

core::arch::global_asm!(include_str!("../asm/lane_fft_esp32.S"));
core::arch::global_asm!(include_str!("../asm/integer_esp32.S"));

include!(concat!(env!("OUT_DIR"), "/reference.rs"));

const HEAP_BYTES: usize = 128 * 1024;

#[repr(C, align(16))]
struct Aligned<T: ?Sized>(T);

static AUDIO: &Aligned<[u8]> = &Aligned(*include_bytes!(env!("OLAF_SELFTEST_AUDIO")));
static AUDIO_AT: AtomicUsize = AtomicUsize::new(0);

#[repr(transparent)]
pub struct Heap(UnsafeCell<Aligned<[u8; HEAP_BYTES]>>);

// SAFETY: only Blood's allocator touches the heap, from one core.
unsafe impl Sync for Heap {}

#[export_name = "__heap_base"]
pub static HEAP: Heap = Heap(UnsafeCell::new(Aligned([0; HEAP_BYTES])));

extern "C" {
    fn olaf_blood_run(argc: i32, argv: *const u8, envp: *const u8) -> i32;
}

/// # Safety
///
/// `out` points to `count` writable samples.
#[no_mangle]
pub unsafe extern "C" fn olaf_board_read(out: *mut i16, count: usize) -> usize {
    let at = AUDIO_AT.fetch_add(count * 2, Ordering::Relaxed);
    let Some(bytes) = AUDIO.0.get(at..at + count * 2) else {
        return 0;
    };
    // SAFETY: the caller's `out` holds `count` samples, and `bytes` as many.
    unsafe { core::ptr::copy_nonoverlapping(bytes.as_ptr(), out.cast(), bytes.len()) };
    count
}

#[no_mangle]
pub extern "C" fn olaf_board_reference_size() -> usize {
    FINGERPRINTS.len()
}

#[no_mangle]
pub extern "C" fn olaf_board_reference_id() -> u32 {
    ID
}

#[no_mangle]
pub extern "C" fn olaf_board_fingerprint(at: usize) -> u64 {
    FINGERPRINTS[at]
}

/// # Safety
///
/// `out` points to `count` writable bytes.
#[no_mangle]
pub unsafe extern "C" fn olaf_board_read_path(out: *mut u8, count: usize) -> usize {
    let source = &PATH.as_bytes()[..count.min(PATH.len())];
    // SAFETY: the caller's `out` holds `count` bytes, and `source` no more.
    unsafe { core::ptr::copy_nonoverlapping(source.as_ptr(), out, source.len()) };
    source.len()
}

/// # Safety
///
/// `text` points to `length` readable bytes.
#[no_mangle]
pub unsafe extern "C" fn olaf_board_print(text: *const u8, length: usize) {
    // SAFETY: the caller's `text` holds `length` bytes.
    let bytes = unsafe { core::slice::from_raw_parts(text, length) };
    for chunk in bytes.utf8_chunks() {
        print!("{}", chunk.valid());
    }
}

#[main]
fn main() -> ! {
    let _peripherals = esp_hal::init(esp_hal::Config::default());
    println!("[OLAF] selftest start");
    // SAFETY: the Blood program ignores its arguments and runs once.
    unsafe { olaf_blood_run(0, core::ptr::null(), core::ptr::null()) };
    println!("[OLAF] selftest done");
    loop {}
}
