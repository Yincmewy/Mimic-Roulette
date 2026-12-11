from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationInfo, field_validator, model_validator

SeatId = Annotated[int, Field(strict=True, ge=0, le=3)]
Count = Annotated[int, Field(strict=True, ge=0)]
Round = Annotated[int, Field(strict=True, ge=1)]
RoomId = Annotated[str, StringConstraints(min_length=1)]
ChatLine = Annotated[str, StringConstraints(min_length=1, max_length=35)]
Item = Literal["peek", "swap", "double", "handcuff"]
DrinkResult = Literal["safe", "poison"]
Camp = Literal["human", "ai"]
DrinkAction = Literal["DRINK_SELF", "TOAST_OTHER"]
Action = Literal["use_item", "DRINK_SELF", "TOAST_OTHER", "accuse_ai"]
Persona = Literal["college_bro", "gambler", "fake_newbie"]
Emotion = Literal["calm", "neutral", "smug", "annoyed", "nervous", "amused"]
STRICT = ConfigDict(extra="forbid", strict=True)


class Seat(BaseModel):
    model_config = STRICT

    seat_id: SeatId
    nickname: Annotated[str, StringConstraints(min_length=1, max_length=32)]
    hp: Count
    alive: bool
    handcuffed: bool
    revealed: Camp | None = None
    max_hp: Count | None = None
    connected: bool | None = None
    item_count: Count | None = None
    accuse_used: bool | None = None
    is_typing: bool | None = None


class Knowledge(BaseModel):
    model_config = STRICT

    round: Round
    cup_offset: Count
    result: DrinkResult
    via: Literal["peek"]


class ChatMessage(BaseModel):
    model_config = STRICT

    seat_id: SeatId
    content: Annotated[str, StringConstraints(min_length=1, max_length=40)]
    ts: Count


class AgentInput(BaseModel):
    model_config = STRICT

    room_id: RoomId
    round: Round
    ai_seat_id: SeatId
    persona_id: Persona
    remaining: Annotated[int, Field(strict=True, gt=0)]
    safe_left: Count
    poison_left: Count
    current_doubled: bool
    my_items: list[Item]
    my_knowledge: list[Knowledge]
    accuse_left: Count
    items_used_this_turn: Count
    seats: Annotated[list[Seat], Field(min_length=1, max_length=4)]
    recent_chats: list[ChatMessage]
    is_demo_mode: bool

    @model_validator(mode="after")
    def validate_turn(self) -> Self:
        seat_ids = {seat.seat_id for seat in self.seats}
        if len(seat_ids) != len(self.seats):
            raise ValueError("座位号不能重复")
        if not any(seat.seat_id == self.ai_seat_id and seat.alive for seat in self.seats):
            raise ValueError("AI 行动座位必须存在且存活")
        if self.safe_left + self.poison_left != self.remaining:
            raise ValueError("安全酒与毒酒数量之和必须等于剩余杯数")
        return self


class AgentOutput(BaseModel):
    model_config = STRICT

    action_type: Action
    item: Item | None = None
    swap_index: Annotated[int, Field(strict=True, ge=1)] | None = None
    target_seat: SeatId | None = None
    inner_thought: str
    chat_lines: Annotated[list[ChatLine], Field(max_length=2)]
    emotion: Emotion
    is_fallback: bool = False
    tts_url: str | None = None

    is_bluff: bool = False
    drama_score: Annotated[int, Field(ge=1, le=10)] = 5

    @field_validator("drama_score", mode="before")
    @classmethod
    def clamp_score(cls, value):
        return min(10, max(1, value)) if type(value) is int else value

    @model_validator(mode="after")
    def validate_action_fields(self, info: ValidationInfo) -> Self:
        if (self.action_type == "use_item") != (self.item is not None):
            raise ValueError("只有 use_item 需要 item")
        if (self.item == "swap") != (self.swap_index is not None):
            raise ValueError("只有 swap 需要 swap_index")
        remaining = (info.context or {}).get("remaining")
        if self.swap_index is not None and remaining is not None and self.swap_index >= remaining:
            raise ValueError("swap_index 必须小于 remaining")
        needs_target = self.item == "handcuff" or self.action_type in ("TOAST_OTHER", "accuse_ai")
        if needs_target != (self.target_seat is not None):
            raise ValueError("只有 handcuff、TOAST_OTHER 与 accuse_ai 需要目标")
        return self


class ChatReactInput(BaseModel):
    model_config = STRICT

    room_id: RoomId
    ai_seat_id: SeatId
    persona_id: Persona
    message: ChatMessage
    force_reply: bool = False


class ChatReactOutput(BaseModel):
    model_config = STRICT

    inner_thought: str
    chat_lines: Annotated[list[ChatLine], Field(max_length=2)]
    emotion: Emotion
    is_fallback: bool = False
    tts_url: str | None = None


class ActionResult(BaseModel):
    model_config = STRICT

    actor_seat: SeatId
    action: DrinkAction
    drinker_seat: SeatId
    drink_result: DrinkResult
    doubled: bool
    damage: Count
    hp_after: Count
    eliminated: bool
    extra_turn: bool
    drawn_item: bool
    timeout: bool


class ItemUsed(BaseModel):
    model_config = STRICT

    actor_seat: SeatId
    item_type: Item
    target_seat: SeatId | None = None

    @model_validator(mode="after")
    def validate_target(self) -> Self:
        if (self.item_type == "handcuff") != (self.target_seat is not None):
            raise ValueError("只有 handcuff 公开 target_seat")
        return self


class AccuseResult(BaseModel):
    model_config = STRICT

    accuser_seat: SeatId
    target_seat: SeatId
    success: bool
    target_camp: Camp
    accuser_hp_after: Count
    target_eliminated: bool
    accuser_eliminated: bool


class FinalSeat(BaseModel):
    model_config = STRICT

    seat_id: SeatId
    nickname: str
    camp: Camp
    alive: bool
    hp: Count


class Highlight(BaseModel):
    model_config = STRICT

    seat_id: SeatId
    round: Round
    public_chat: str
    inner_thought: str
    truth: DrinkResult


class GameOver(BaseModel):
    model_config = STRICT

    winner: Camp
    reason: Literal["all_ai_eliminated", "last_human_standing", "all_human_eliminated"]
    seats: list[FinalSeat]
    highlights: list[Highlight]


class DealerCommentInput(BaseModel):
    model_config = STRICT

    room_id: RoomId
    event: Literal["action_result", "item_used", "accuse_result", "game_over"]
    payload: ActionResult | ItemUsed | AccuseResult | GameOver

    @model_validator(mode="after")
    def validate_event_payload(self) -> Self:
        payload_type = {
            "action_result": ActionResult, "item_used": ItemUsed,
            "accuse_result": AccuseResult, "game_over": GameOver,
        }[self.event]
        if not isinstance(self.payload, payload_type):
            raise ValueError(f"payload 与 {self.event} 事件不匹配")
        return self


class DealerCommentOutput(BaseModel):
    model_config = STRICT

    line: Annotated[str, StringConstraints(min_length=1, max_length=22)]
    emotion: Emotion | Literal["mock"] = Field(default="mock", exclude=True)
    is_fallback: bool = False
    tts_url: str | None = None


class EventHookInput(DealerCommentInput):
    ai_seat_id: SeatId


class TtsInput(BaseModel):
    model_config = STRICT

    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    role: Literal["dealer", "player"]
    voice: str | None = None
    glitch_death: bool = False


class TtsOutput(BaseModel):
    model_config = STRICT

    tts_url: str | None = None
    cached: bool = False
    glitch_applied: bool = False
