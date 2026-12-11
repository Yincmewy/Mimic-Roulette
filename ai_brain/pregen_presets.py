"""Build the v1.0 voice pack. Run from the repo root with python ai_brain/pregen_presets.py."""
import asyncio
import json
import logging
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory
import wave

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from ai_brain.schemas import TtsInput
from ai_brain.tts_service import AUDIO_DIR, cached_speech, synthesize_audio


# item_double = item_used(double), poison_hit = action_result(poison).
# accuse_result(success) triggers accuse_success and ai_meltdown; failure triggers accuse_fail.
PRESETS = {
    "ai_meltdown": (
        "不是，你们别听他瞎说，我真的是活人，你听我解释",
        "别拍别拍！我刚都在喝酒，我怎么可能是假货",
        "卧槽冤枉啊！你们真信那老六？我信号—我怎么",
        "等等！我真不是人机，你们抓错人了，我心脏都",
    ),
    "round_started": (
        "新酒上桌了，今晚谁先醉倒在吧台下呢",
        "重新洗牌，猜猜看，哪一杯藏着恶魔",
    ),
    "item_double": (
        "哟，加倍了，这杯喝下去可不止头疼哦",
        "火药味上来了，祝下一位好运",
    ),
    "poison_hit": (
        "哎呀，这口烈酒看着都替你嗓子疼",
        "真可惜，这可不是甜甜的果汁哦",
    ),
    "accuse_started": (
        "有人拍桌了，心跳加速，准备揭面吧",
        "嘘，别吵，看看今晚抓到的是谁",
    ),
    "accuse_success": (
        " bingo，抓到一只漏电的铁皮假货",
        "演技穿帮咯，把这台废铁抬下去吧",
    ),
    "accuse_fail": (
        "眼神不太好呢，冤枉活人罚酒双倍",
        "抓错好人咯，这杯双倍烈酒我亲自喂你",
    ),
}


async def generate() -> None:
    destination = AUDIO_DIR / "presets"
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    groups = {}
    # Stage outside the static mount; an upstream failure leaves the published pack usable.
    with TemporaryDirectory(dir=AUDIO_DIR.parent) as temporary:
        stage = Path(temporary)
        for category, texts in PRESETS.items():
            entries = groups[category] = []
            glitch = category == "ai_meltdown"
            role = "player" if glitch else "dealer"
            for index, text in enumerate(texts, start=1):
                clip_id = f"{category}_{index:02d}"
                request = TtsInput(text=text, role=role, glitch_death=glitch)
                url = cached_speech(role, request.text, glitch)
                if url is None:
                    # The shared TTS renderer applies glitch_fx once when glitch_death is true.
                    result = await synthesize_audio(request, timeout=30)
                    url = result.tts_url
                if not url:
                    raise RuntimeError(f"{clip_id} 合成失败，请检查百炼配置与连接后重跑")
                clip = stage / f"{clip_id}.wav"
                shutil.copyfile(AUDIO_DIR / Path(url).name, clip)
                with wave.open(str(clip), "rb") as audio:
                    frames = audio.getnframes()
                    width = audio.getsampwidth()
                    channels = audio.getnchannels()
                    if (audio.getcomptype() != "NONE" or width != 2 or not frames
                            or len(audio.readframes(frames)) != frames * channels * width):
                        raise ValueError(f"{clip_id} 的 PCM16 WAV 不完整")
                    duration = round(frames / audio.getframerate(), 6)
                entries.append(dict(id=clip_id, text=text, url=f"/static/audio/presets/{clip.name}",
                                    duration_sec=duration, glitch=glitch))
                print(f"{clip_id}  {duration:.3f}s", flush=True)

        manifest = stage / "audio_presets.json"
        manifest.write_text(json.dumps({"version": "1.0", "presets": groups},
                                       ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        destination.mkdir(exist_ok=True)
        for clip in stage.glob("*.wav"):
            clip.replace(destination / clip.name)
        manifest.replace(destination / manifest.name)
    print(destination / "audio_presets.json")


if __name__ == "__main__":
    logging.getLogger("dashscope").setLevel(logging.CRITICAL)
    logging.getLogger("websocket").setLevel(logging.CRITICAL)
    asyncio.run(generate())
