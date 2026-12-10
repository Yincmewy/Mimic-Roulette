from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from .llm_client import close_client, decide, dealer_comment, react_to_chat
from .memory import apply_event
from .schemas import AgentInput, AgentOutput, ChatReactInput, ChatReactOutput, DealerCommentInput, DealerCommentOutput, EventHookInput
from .tts_service import AUDIO_DIR, cached_speech, synthesize


@asynccontextmanager
async def lifespan(app: FastAPI):
    yield
    await close_client()


app = FastAPI(title="拟态酒馆 AI 大脑", lifespan=lifespan)
AUDIO_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/static/audio", StaticFiles(directory=AUDIO_DIR), name="audio")
app.post("/tts/synthesize")(synthesize)


@app.post("/decide")
async def decide_turn(data: AgentInput) -> AgentOutput:
    result = await decide(data)
    result.tts_url = cached_speech("player", " ".join(result.chat_lines))
    return result


@app.post("/chat_react")
async def respond(data: ChatReactInput) -> ChatReactOutput:
    result = await react_to_chat(data)
    result.tts_url = cached_speech("player", " ".join(result.chat_lines))
    return result


@app.post("/dealer_comment")
async def comment(data: DealerCommentInput) -> DealerCommentOutput:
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
