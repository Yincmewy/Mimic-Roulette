import asyncio
import os
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .llm_client import close_client, decide, dealer_comment, react_to_chat
from .memory import apply_event, clear_room, expire_rooms, touch_room
from .schemas import AgentInput, AgentOutput, ChatReactInput, ChatReactOutput, DealerCommentInput, DealerCommentOutput, EventHookInput
from .tts_service import AUDIO_DIR, cached_speech, synthesize


async def sweep_idle_rooms():
    while True:
        await asyncio.sleep(60)
        expire_rooms()


@asynccontextmanager
async def lifespan(app: FastAPI):
    cleanup = asyncio.create_task(sweep_idle_rooms())
    try:
        yield
    finally:
        cleanup.cancel()
        with suppress(asyncio.CancelledError):
            await cleanup
        await close_client()


app = FastAPI(title="拟态酒馆 AI 大脑", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[s.strip() for s in os.getenv("AI_CORS_ORIGINS", "").split(",") if s.strip()],
    allow_origin_regex=r"https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?",
    allow_methods=["GET", "HEAD", "POST"],
    allow_headers=["Content-Type", "Range"],
    expose_headers=["Accept-Ranges", "Content-Range"],
)
AUDIO_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/static/audio", StaticFiles(directory=AUDIO_DIR), name="audio")
app.post("/tts/synthesize")(synthesize)


@app.get("/tts/presets", response_class=FileResponse)
async def audio_presets():
    return FileResponse(AUDIO_DIR / "presets" / "audio_presets.json", media_type="application/json")


@app.post("/rooms/{room_id}/reset")
async def reset_room(room_id: str) -> dict[str, bool]:
    clear_room(room_id)
    return {"ok": True}


@app.post("/decide")
async def decide_turn(data: AgentInput) -> AgentOutput:
    touch_room(data.room_id)
    result = await decide(data)
    result.tts_url = cached_speech("player", " ".join(result.chat_lines))
    return result


@app.post("/chat_react")
async def respond(data: ChatReactInput) -> ChatReactOutput:
    touch_room(data.room_id)
    result = await react_to_chat(data)
    result.tts_url = cached_speech("player", " ".join(result.chat_lines))
    return result


@app.post("/dealer_comment")
async def comment(data: DealerCommentInput) -> DealerCommentOutput:
    touch_room(data.room_id)
    result = await dealer_comment(data)
    result.tts_url = cached_speech("dealer", result.line)
    return result


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/event_hook")
async def event_hook(data: EventHookInput) -> dict[str, bool]:
    apply_event(data)
    return {"ok": True}
