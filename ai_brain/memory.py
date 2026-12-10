from time import monotonic

from .schemas import AccuseResult, ActionResult, AgentInput, EventHookInput, GameOver, ItemUsed

_hatred: dict[tuple[str, int], dict[int, int]] = {}
_last_reply: dict[tuple[str, int], float] = {}


def hatred_for(room_id: str, ai_seat_id: int) -> dict[int, int]:
    return _hatred.get((room_id, ai_seat_id), {})


def claim_chat_reply(room_id: str, ai_seat_id: int) -> bool:
    key = (room_id, ai_seat_id)
    now = monotonic()
    if key in _last_reply and now - _last_reply[key] < 6:
        return False
    _last_reply[key] = now
    return True


def mindset_prompt(data: AgentInput) -> str:
    me = next(seat for seat in data.seats if seat.seat_id == data.ai_seat_id)
    mood = "血线见底，嘴硬但惜命" if me.hp <= 1 else "血量尚稳，可以和人周旋"
    scores = hatred_for(data.room_id, data.ai_seat_id)
    enemies = "、".join(
        f"{seat.seat_id}号 {scores[seat.seat_id]}/100"
        for seat in data.seats if seat.alive and scores.get(seat.seat_id, 0)
    )
    return f"心态：{mood}。仇恨：{enemies or '暂时没有特别记恨的人'}。"


def apply_event(data: EventHookInput) -> None:
    key = (data.room_id, data.ai_seat_id)
    event = data.payload
    if isinstance(event, GameOver):
        _hatred.pop(key, None)
        _last_reply.pop(key, None)
        return

    if (
        isinstance(event, ActionResult) and event.action == "TOAST_OTHER"
        and event.drinker_seat == data.ai_seat_id and event.drink_result == "poison"
    ):
        actor, increase = event.actor_seat, 25 * event.damage
    elif isinstance(event, ItemUsed) and event.target_seat == data.ai_seat_id:
        actor, increase = event.actor_seat, 20
    elif isinstance(event, AccuseResult) and event.target_seat == data.ai_seat_id:
        actor, increase = event.accuser_seat, 35
    else:
        return

    if actor != data.ai_seat_id and increase:
        scores = _hatred.setdefault(key, {})
        scores[actor] = min(100, scores.get(actor, 0) + increase)
