import wave

import numpy as np


def _write_wav(path, rate, samples):
    with wave.open(str(path), "wb") as audio:
        audio.setparams((samples.shape[1], 2, rate, 0, "NONE", "not compressed"))
        audio.writeframes(samples.astype("<i2").tobytes())


def generate_test_wav(path):
    rate = 24000
    t = np.arange(round(1.8 * rate)) / rate
    tone = (6500 * np.sin(2 * np.pi * 220 * t) + 2600 * np.sin(2 * np.pi * 550 * t))
    _write_wav(path, rate, tone[:, None])


def apply_electronic_meltdown(input_wav_path, output_wav_path):
    with wave.open(str(input_wav_path), "rb") as audio:
        if audio.getsampwidth() != 2 or audio.getcomptype() != "NONE":
            raise ValueError("需要 PCM 16-bit WAV")
        rate, channels = audio.getframerate(), audio.getnchannels()
        raw = audio.readframes(audio.getnframes())
    samples = np.frombuffer(raw, dtype="<i2").reshape(-1, channels)
    if not len(samples):
        raise ValueError("WAV 没有音频帧")
    split = len(samples) * 7 // 10
    tail = samples[split:]
    block_length = max(1, round(rate * 0.12))
    block = tail[np.arange(block_length) % len(tail)]
    stutter = np.tile(block, (3, 1))

    # Pick the nearest original frame for each 4 kHz sample, then reconstruct.
    low_rate = min(4000, rate)
    low_count = max(1, round(len(tail) * low_rate / rate))
    down = np.rint(np.arange(low_count) * rate / low_rate).astype(int)
    low = tail[np.minimum(down, len(tail) - 1)]
    up = np.rint(np.arange(len(tail)) * low_rate / rate).astype(int)
    crushed = low[np.minimum(up, len(low) - 1)]

    burst_length = max(1, round(rate * 0.35))
    burst = np.random.default_rng().normal(0, 4200, (burst_length, channels))
    underlying = crushed[-burst_length:]
    burst[:len(underlying)] += underlying
    silence = np.zeros((max(1, rate // 20), channels), dtype="<i2")
    result = np.concatenate((samples[:split], stutter, crushed, np.clip(burst, -32768, 32767), silence))
    _write_wav(output_wav_path, rate, result)
