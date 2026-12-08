use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};

#[derive(Clone, Default)]
pub struct AlarmController {
    generation: Arc<AtomicU64>,
}

impl AlarmController {
    pub fn new() -> Self {
        Self {
            generation: Arc::new(AtomicU64::new(0)),
        }
    }

    /// Plays a clear, warm 4-note ascending bell chime repeatedly until stopped
    /// or until max cycles complete (~19 seconds).
    pub fn start_chime_loop(&self) {
        let gen_id = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let gen_ref = Arc::clone(&self.generation);

        std::thread::spawn(move || {
            #[cfg(windows)]
            {
                let wav = chime_wav_bytes();
                // Repeat 8 times (~2.4s apart = ~19s total) unless dismissed earlier
                for cycle in 0..8 {
                    if gen_ref.load(Ordering::SeqCst) != gen_id {
                        break;
                    }
                    play_wav_async(wav);
                    // Wait 2.4s in 50ms slices so stop() cancels almost instantly
                    let wait_slices = if cycle == 7 { 32 } else { 48 };
                    for _ in 0..wait_slices {
                        if gen_ref.load(Ordering::SeqCst) != gen_id {
                            stop_wav_playback();
                            return;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(50));
                    }
                }
            }
            #[cfg(not(windows))]
            {
                let _ = (gen_id, gen_ref);
            }
        });
    }

    /// Immediately stops any ongoing alarm chime loop and silences playback.
    pub fn stop(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        #[cfg(windows)]
        {
            stop_wav_playback();
        }
    }
}

#[cfg(windows)]
fn play_wav_async(wav: &'static [u8]) {
    use windows_sys::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT};
    unsafe {
        PlaySoundW(
            wav.as_ptr() as *const u16,
            std::ptr::null_mut(),
            SND_MEMORY | SND_ASYNC | SND_NODEFAULT,
        );
    }
}

#[cfg(windows)]
fn stop_wav_playback() {
    use windows_sys::Win32::Media::Audio::PlaySoundW;
    unsafe {
        PlaySoundW(std::ptr::null(), std::ptr::null_mut(), 0);
    }
}

#[cfg(windows)]
fn chime_wav_bytes() -> &'static [u8] {
    static WAV: OnceLock<Vec<u8>> = OnceLock::new();
    WAV.get_or_init(|| synthesize_chime_wav()).as_slice()
}

/// Synthesizes a 44.1kHz 16-bit mono PCM WAV in memory:
/// a warm, crisp 4-note ascending bell motif (A5 -> C#6 -> E6 -> A6).
#[cfg(windows)]
fn synthesize_chime_wav() -> Vec<u8> {
    let sample_rate: u32 = 44_100;
    let duration_secs: f64 = 1.55;
    let total_samples = (sample_rate as f64 * duration_secs) as usize;

    // (start_sec, freq_hz, decay_rate, gain)
    let notes: [(f64, f64, f64, f64); 4] = [
        (0.00, 880.00, 7.2, 0.34),  // A5
        (0.14, 1108.73, 7.2, 0.36), // C#6
        (0.28, 1318.51, 6.8, 0.38), // E6
        (0.43, 1760.00, 4.2, 0.42), // A6 (warm ring-out)
    ];

    let data_bytes = (total_samples * 2) as u32;
    let mut wav = Vec::with_capacity(44 + data_bytes as usize);

    // RIFF header
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    wav.extend_from_slice(b"WAVE");
    // fmt chunk
    wav.extend_from_slice(b"fmt ");
    wav.extend_from_slice(&16u32.to_le_bytes()); // PCM chunk size
    wav.extend_from_slice(&1u16.to_le_bytes()); // PCM format
    wav.extend_from_slice(&1u16.to_le_bytes()); // mono
    wav.extend_from_slice(&sample_rate.to_le_bytes());
    wav.extend_from_slice(&(sample_rate * 2).to_le_bytes()); // byte rate
    wav.extend_from_slice(&2u16.to_le_bytes()); // block align
    wav.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
    // data chunk
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_bytes.to_le_bytes());

    let two_pi = std::f64::consts::TAU;
    for i in 0..total_samples {
        let t = i as f64 / sample_rate as f64;
        let mut mix = 0.0f64;

        for &(start, freq, decay, gain) in &notes {
            if t >= start {
                let dt = t - start;
                let attack = (dt / 0.006).min(1.0);
                let env = attack * (-decay * dt).exp();
                let fundamental = (two_pi * freq * dt).sin();
                let harmonic2 = 0.24 * (two_pi * freq * 2.0 * dt).sin() * (-decay * 1.4 * dt).exp();
                let harmonic3 = 0.08 * (two_pi * freq * 3.0 * dt).sin() * (-decay * 2.0 * dt).exp();
                mix += gain * env * (fundamental + harmonic2 + harmonic3);
            }
        }

        // Gentle fade-out at the very end to avoid any click
        let remaining = duration_secs - t;
        if remaining < 0.03 {
            mix *= (remaining / 0.03).max(0.0);
        }

        let clamped = (mix * 0.85).clamp(-1.0, 1.0);
        let sample_i16 = (clamped * i16::MAX as f64) as i16;
        wav.extend_from_slice(&sample_i16.to_le_bytes());
    }

    wav
}
