import asyncio
import hashlib
import json
import logging
import os
import wave
from pathlib import Path
from tempfile import TemporaryDirectory

import dashscope
from dashscope.audio.tts_v2 import AudioFormat, SpeechSynthesizer
from dotenv import load_dotenv

from .glitch_fx import apply_electronic_meltdown
from .schemas import TtsInput, TtsOutput

load_dotenv(Path(__file__).with_name(".env"))
AUDIO_DIR = Path(__file__).parent / "static" / "audio"
_pending: dict[Path, asyncio.Task] = {}
MAX_PENDING_SYNTHESIS = 4
logger = logging.getLogger(__name__)


def _audio_path(voice: str, text: str, glitch: bool) -> Path:
    key = json.dumps([voice, text, glitch], ensure_ascii=False, separators=(",", ":")).encode()
    return AUDIO_DIR / (hashlib.md5(key, usedforsecurity=False).hexdigest() + ".wav")


def _voice(role: str) -> str:
    if role == "dealer":
        return os.getenv("ALIYUN_TTS_DEALER_VOICE") or "longxiaochun_v2"
    return os.getenv("ALIYUN_TTS_PLAYER_VOICE") or "longxiaoxia_v2"


def cached_speech(role: str, text: str, glitch: bool = False) -> str | None:
    path = _audio_path(_voice(role), text, glitch)
    return f"/static/audio/{path.name}" if text and path.is_file() else None


def _render(path: Path, voice: str, data: TtsInput, timeout_millis: int) -> bool:
    try:
        dashscope.api_key = os.environ["DASHSCOPE_API_KEY"]
        synth = SpeechSynthesizer(
            model=os.getenv("ALIYUN_TTS_MODEL") or "cosyvoice-v2", voice=voice,
            format=AudioFormat.PCM_24000HZ_MONO_16BIT,
        )
        pcm = synth.call(data.text, timeout_millis=timeout_millis)
        if not pcm or len(pcm) % 2:
            return False
        path.parent.mkdir(parents=True, exist_ok=True)
        # Keep partial files outside the served directory. Publish a complete WAV atomically.
        with TemporaryDirectory(dir=path.parent.parent) as temp:
            wav = Path(temp) / "speech.wav"
            with wave.open(str(wav), "wb") as audio:
                audio.setparams((1, 2, 24000, 0, "NONE", "not compressed"))
                audio.writeframes(pcm)
            if data.glitch_death:
                effect = Path(temp) / "glitch.wav"
                apply_electronic_meltdown(wav, effect)
                wav = effect
            wav.replace(path)
        source_frames = len(pcm) // 2  # PCM_24000HZ_MONO_16BIT has two bytes per frame.
        logger.info("synthesized %s from %d PCM frames", path.name, source_frames,
                    extra={"audio_file": path.name, "source_frames": source_frames})
        return True
    except Exception:
        # The optional voice channel must never interrupt a turn, including SDK and disk failures.
        return False


async def synthesize(data: TtsInput) -> TtsOutput:
    return await synthesize_audio(data, timeout=3.5)


async def synthesize_audio(data: TtsInput, *, timeout: float) -> TtsOutput:
    if not os.getenv("DASHSCOPE_API_KEY"):
        return TtsOutput()
    voice = data.voice or _voice(data.role)
    path = _audio_path(voice, data.text, data.glitch_death)
    cached = path.is_file()
    if not cached:
        task = _pending.get(path)
        if task is None:
            # Timed-out callers cannot interrupt a running SDK thread. Keep its slot
            # until completion and skip new clips instead of queuing expired speech.
            if len(_pending) >= MAX_PENDING_SYNTHESIS:
                return TtsOutput()
            task = asyncio.create_task(asyncio.to_thread(_render, path, voice, data, round(timeout * 1000)))
            _pending[path] = task
            task.add_done_callback(lambda _: _pending.pop(path, None))
        try:
            if not await asyncio.wait_for(asyncio.shield(task), timeout=timeout):
                return TtsOutput()
        except TimeoutError:
            return TtsOutput()
    return TtsOutput(tts_url=f"/static/audio/{path.name}", cached=cached, glitch_applied=data.glitch_death)
