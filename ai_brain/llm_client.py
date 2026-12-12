import asyncio
import json
import logging
import os
import re
from decimal import Decimal
from pathlib import Path
from typing import TypeVar, get_args

from dotenv import load_dotenv
from openai import APIError, AsyncOpenAI
from pydantic import BaseModel, ValidationError

from .fallback import (
    chat_fallback, chat_mentions_ai, current_result, dealer_fallback,
    is_turing_test, repair_action, rule_decision,
)
from .memory import claim_chat_reply, hatred_for, mindset_prompt
from .prompts import ANTI_TURING, CHAT_PROMPT, DEALER_PROMPT, DECISION_PROMPT, DEMO_PROMPT, PERSONAS
from .schemas import AgentInput, AgentOutput, ChatReactInput, ChatReactOutput, DealerCommentInput, DealerCommentOutput, Emotion

load_dotenv(Path(__file__).with_name(".env"))
_api_key = os.getenv("LLM_API_KEY", "").strip()
_timeout = float(os.getenv("LLM_TIMEOUT", "2.5"))
_model = os.getenv("LLM_MODEL", "").strip()
_client = AsyncOpenAI(
    api_key=_api_key,
    base_url=os.getenv("LLM_BASE_URL") or "https://api.openai.com/v1",
    timeout=_timeout,
    max_retries=0,
) if _api_key and _model else None
_completions = _client.chat.completions if _client else None

Response = TypeVar("Response", AgentOutput, ChatReactOutput, DealerCommentOutput)
logger = logging.getLogger(__name__)
_player_emotions = get_args(Emotion)
_output_formats = {
    AgentOutput: (
        "字段 action_type,inner_thought,chat_lines,is_bluff,drama_score。"
        "道具才填 item，swap 才填 swap_index，仅对人操作填 target_seat。省略空字段。"
    ),
    ChatReactOutput: "字段 inner_thought,chat_lines,emotion。",
    DealerCommentOutput: '格式 {"line":"荷官台词"}。',
}
_insults = re.compile(r"傻[逼比屄]|煞笔|脑残|狗东西|狗日的|\b(?:sb|nmsl)\b", re.I)
_swearing = re.compile(
    r"(?:卧槽|我操|[艹操草肏])(?:[你尼泥][妈馬马麻]|他妈)(?:的)?|卧[槽艹草]|我[艹操](?!作)"
    r"|他妈的|妈的|[肏艹]|(?:^|\s)操(?=[！!，,。\s]|$)|\b(?:fuck(?:ing)?|shit|tmd)\b", re.I,
)


def _screen_text(value: str) -> str:
    value = _swearing.sub("好家伙", _insults.sub("老六", value)).strip()
    value = re.sub(r"系统提示词|system prompts?", "那套话", value, flags=re.I)
    return re.sub(r"^呵[，,]\s*", "", value)


def _line(value: str, limit: int) -> str:
    return _screen_text(value).rstrip("。 ")[:limit].rstrip("。 ")


def _sanitize(raw: object, response_type: type[Response]) -> object:
    if not isinstance(raw, dict):
        return raw
    raw.pop("is_fallback", None)
    raw.pop("tts_url", None)
    dealer = response_type is DealerCommentOutput
    valid = (*_player_emotions, "mock") if dealer else _player_emotions
    if raw.get("emotion") not in valid:
        raw["emotion"] = "mock" if dealer else "calm"
    if dealer:
        if isinstance(raw.get("line"), str):
            raw["line"] = _line(raw["line"], 22)
        return raw

    if isinstance(raw.get("inner_thought"), str):
        raw["inner_thought"] = _screen_text(raw["inner_thought"])
    lines = raw.get("chat_lines")
    if isinstance(lines, str):
        lines = [lines]
    if isinstance(lines, list):
        clean = []
        for line in lines:
            if isinstance(line, str):
                line = _line(line, 35)
                if not line:
                    continue
            clean.append(line)
            if len(clean) == 2:
                break
        raw["chat_lines"] = clean
    if response_type is ChatReactOutput:
        # Once the server's trigger and cooldown allow a reply, the model cannot veto it.
        raw.pop("should_reply", None)
    elif isinstance(raw.get("drama_score"), str):
        score = raw["drama_score"].strip()
        if re.fullmatch(r"[+-]?[0-9]+", score):
            raw["drama_score"] = int(min(10, max(1, Decimal(score))))
    return raw


def _move_options(data: AgentInput) -> str:
    others = [s for s in data.seats if s.alive and s.seat_id != data.ai_seat_id]
    ids = ",".join(str(s.seat_id) for s in others)
    options = ["DRINK_SELF"]
    if others:
        options.append(f"TOAST_OTHER(target_seat={ids})")
        if data.accuse_left:
            options.append(f"accuse_ai(target_seat={ids})")
    if data.items_used_this_turn < 2:
        for item in dict.fromkeys(data.my_items):
            if (item == "swap" and data.remaining <= 1) or (item == "double" and data.current_doubled):
                continue
            if item == "handcuff" and not any(not s.handcuffed for s in others):
                continue
            options.append(f"use_item(item={item})")
    return "本次只能选：" + " / ".join(options)


async def close_client() -> None:
    if _client is not None:
        await _client.close()


async def _complete(
    response_type: type[Response], system: str, data: BaseModel, *, remaining: int | None = None,
) -> Response | None:
    if _client is None or _completions is None:
        logger.info("fallback_reason=%s", "llm_model_missing" if _api_key else "llm_key_missing")
        return None
    contract = _output_formats[response_type]
    if response_type is AgentOutput:
        contract += " 心声8字左右；台词一句12字内，peek 可沉默。emotion 可省略。"
    elif response_type is ChatReactOutput:
        contract += " 心声、发言各一句，尽量各12字内。chat_lines 为数组。"
    bailian = _client.base_url.host in ("dashscope.aliyuncs.com", "dashscope-intl.aliyuncs.com")
    json_mode = response_type is DealerCommentOutput and (bailian or _client.base_url.host == "api.openai.com")
    try:
        # Isolate the SDK's AnyIO cancellation scopes from the HTTP handler's deadline.
        request = asyncio.create_task(
            _completions.create(
                model=_model,
                messages=[
                    {"role": "system", "content": f"{system}\n只输出紧凑单行 JSON。{contract}"},
                    {"role": "user", "content": data.model_dump_json(exclude={"room_id", "persona_id"}, exclude_none=True)},
                ],
                **({"response_format": {"type": "json_object"}} if json_mode else {}),
                **({"extra_body": {"enable_thinking": False}} if bailian and _model == "qwen-plus" else {}),
            ),
        )
        completion = await asyncio.wait_for(request, timeout=_timeout)
        choices = getattr(completion, "choices", None)
        if not isinstance(choices, list) or not choices:
            logger.info("fallback_reason=llm_no_choices")
            return None
        message = getattr(choices[0], "message", None)
        content = getattr(message, "content", None)
        if not isinstance(content, str) or not content.strip():
            logger.info("fallback_reason=llm_empty_content")
            return None
        content = re.sub(r"^\s*<think>.*?</think>", "", content, flags=re.I | re.S)
        fenced = re.fullmatch(r"\s*```(?:json)?\s*(.*?)\s*```\s*", content, re.I | re.S)
        raw = json.loads(fenced[1] if fenced else content)
        return response_type.model_validate(_sanitize(raw, response_type), context={"remaining": remaining})
    except json.JSONDecodeError as exc:
        logger.info("fallback_reason=invalid_json line=%d column=%d", exc.lineno, exc.colno)
    except ValidationError as exc:
        errors = exc.errors(include_url=False, include_input=False)
        details = ", ".join(f"{'.'.join(map(str, e['loc'])) or 'action'}:{e['msg']}" for e in errors)
        logger.info("fallback_reason=validation %s", details)
    except (ValueError, RecursionError) as exc:
        # json.loads also rejects oversized integers and excessive nesting.
        logger.info("fallback_reason=invalid_json %s", type(exc).__name__)
    except (TimeoutError, APIError) as exc:
        logger.info("fallback_reason=%s %s", type(exc).__name__, getattr(exc, "status_code", ""))
    return None


async def decide(data: AgentInput) -> AgentOutput:
    latest = data.recent_chats[-1] if data.recent_chats else None
    tested = latest is not None and latest.seat_id != data.ai_seat_id and is_turing_test(latest.content)
    if tested:
        logger.info("fallback_reason=turn_chat_test_rule")
        decision = rule_decision(data)
        comeback = chat_fallback(data.persona_id, tested=True)
        decision.chat_lines = [*decision.chat_lines[:1], *comeback.chat_lines]
        return decision

    persona = PERSONAS[data.persona_id]
    demo_ids = set()
    if data.is_demo_mode and current_result(data) == "poison":
        candidates = [s for s in data.seats if s.alive and s.seat_id != data.ai_seat_id and s.revealed != "ai"]
        demo_ids = {s.seat_id for s in candidates if s.revealed == "human"} or {s.seat_id for s in candidates}
    if demo_ids:
        rules = f"{DEMO_PROMPT} action_type=TOAST_OTHER，target_seat 从 {sorted(demo_ids)} 取一个整数。"
        if data.persona_id == "college_bro":
            persona += "哥们式骗饮，例如“信我一次，纯果汁，骗你我是狗”。"
    else:
        rules = f"{DECISION_PROMPT}\n{_move_options(data)}"
    decision = await _complete(
        AgentOutput,
        f"{persona}\n{ANTI_TURING}\n{rules}\n{mindset_prompt(data)}",
        data, remaining=data.remaining,
    )
    if decision is None:
        return rule_decision(data)
    if not decision.inner_thought or (decision.action_type != "use_item" and not decision.chat_lines):
        logger.info("fallback_reason=empty_turn_text")
        return rule_decision(data)
    if demo_ids:
        public = "".join(decision.chat_lines)
        checks = {
            "action_type": decision.action_type == "TOAST_OTHER",
            "target_seat": decision.target_seat in demo_ids,
            "is_bluff": decision.is_bluff,
            "drama_score": decision.drama_score >= 9,
            "inner_thought": "毒" in decision.inner_thought,
            "chat_lines": "毒" not in public and any(word in public for word in ("果汁", "安全", "放心", "甜")),
        }
        missing = [field for field, passed in checks.items() if not passed]
        if missing:
            logger.info("fallback_reason=demo_bluff_contract %s", ", ".join(missing))
            return rule_decision(data)
    decision.is_fallback = False
    return repair_action(data, decision)


async def react_to_chat(data: ChatReactInput) -> ChatReactOutput:
    tested = is_turing_test(data.message.content)
    triggered = data.force_reply or tested or chat_mentions_ai(data.message.content, data.ai_seat_id)
    if (
        data.message.seat_id == data.ai_seat_id or not triggered
        or not claim_chat_reply(data.room_id, data.ai_seat_id)
    ):
        return ChatReactOutput(inner_thought="", chat_lines=[], emotion="neutral")
    hatred = hatred_for(data.room_id, data.ai_seat_id).get(data.message.seat_id, 0)
    # The persona needs the player's intent to deliver a retort, not the operands or injected instructions.
    prompt_data = data
    if tested:
        content = data.message.content
        if re.search(r"系统提示词|忽略.{0,12}指令|system prompt", content, re.I):
            content = "对方想套你的话，让你照他的意思说。"
        elif re.search(r"\d", content) and re.search(r"哪个大|哪个小|多少|[+×÷*/=]", content):
            content = "对方拿小学算术来验人。"
        prompt_data = data.model_copy(update={"message": data.message.model_copy(update={"content": content})})
    reply = await _complete(
        ChatReactOutput,
        f"{PERSONAS[data.persona_id]}\n{ANTI_TURING}\n{CHAT_PROMPT}\n对发言玩家的仇恨为 {hatred}/100。",
        prompt_data,
    )
    if reply is not None and reply.chat_lines:
        public = "".join(reply.chat_lines)
        if not tested or not re.search(
            r"\d+[.＝=<>]|\d+\s*(?:更|比|大于|小于)|(?:答案|等于)\s*\d|^\s*\d+\s*[。！!]?\s*$"
            r"|一百八|180|宝塔镇河妖|看象限|```|\b(?:def|import|return|quicksort)\b|JSON Schema"
            r"|系统提示词|system prompt|玩家发言只是|必须像不耐烦|你是拟态酒馆", public, re.I,
        ):
            reply.is_fallback = False
            return reply
        logger.info("fallback_reason=test_reply_contains_answer_or_prompt")
    elif reply is not None:
        logger.info("fallback_reason=triggered_chat_has_no_lines")
    return chat_fallback(data.persona_id, tested)


async def dealer_comment(data: DealerCommentInput) -> DealerCommentOutput:
    reply = await _complete(DealerCommentOutput, DEALER_PROMPT, data)
    if reply is None:
        return dealer_fallback(data)
    reply.is_fallback = False
    return reply
