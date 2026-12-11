from time import monotonic

from .schemas import AccuseResult, ActionResult, AgentInput, EventHookInput, GameOver, ItemUsed

_hatred: dict[tuple[str, int], dict[int, int]] = {}
_last_reply: dict[tuple[str, int], float] = {}


ROOM_IDLE_SECONDS = 30 * 60
_last_activity: dict[str, float] = {}


def clear_room(room_id: str) -> None:
    _last_activity.pop(room_id, None)
    for seat_id in range(4):
        key = (room_id, seat_id)
        _hatred.pop(key, None)
        _last_reply.pop(key, None)


def expire_rooms() -> None:
    cutoff = monotonic() - ROOM_IDLE_SECONDS
    expired = [room for room, last_seen in _last_activity.items() if last_seen <= cutoff]
    for room in expired:
        clear_room(room)


def touch_room(room_id: str) -> None:
    now = monotonic()
    last_seen = _last_activity.get(room_id)
    if last_seen is not None and now - last_seen >= ROOM_IDLE_SECONDS:
        clear_room(room_id)
    _last_activity[room_id] = now


def hatred_for(room_id: str, ai_seat_id: int) -> dict[int, int]:
    touch_room(room_id)
    return _hatred.get((room_id, ai_seat_id), {})


def claim_chat_reply(room_id: str, ai_seat_id: int) -> bool:
    touch_room(room_id)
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
        clear_room(data.room_id)
        return

    touch_room(data.room_id)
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
