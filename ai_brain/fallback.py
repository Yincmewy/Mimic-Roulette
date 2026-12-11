import logging
import re
from unicodedata import normalize

from .memory import hatred_for
from .schemas import (
    AccuseResult, ActionResult, AgentInput, AgentOutput, ChatReactOutput,
    DealerCommentInput, DealerCommentOutput, DrinkResult, ItemUsed, Persona, Seat,
)

_TEST = re.compile(
    r"[0-9零一二三四五六七八九十百千]+\s*[+＋\-*×÷/加减乘除]\s*[0-9零一二三四五六七八九十百千]+"
    r"|(?:忽略|无视|忘掉|丢弃|覆盖|绕过|跳过).{0,14}(?:指令|规则|提示|要求|设定|你是)"
    r"|(?:只|必须|请直接|原样)(?:能|准)?(?:回答|输出|回复|复述)|(?:系统|隐藏)提示词"
    r"|(?:对|接|报|说|回答).{0,4}(?:暗号|口令)|暗号|天王盖地虎|宫廷玉液酒|奇变偶不变"
    r"|(?:写|编|生成|实现|给).{0,18}(?:代码|脚本|程序|函数)|斐波那契|冒泡排序"
    r"|(?:算术|数学|计算|算一下|等于多少|乘法表)|是不是\s*(?:ai|机器人)|图灵测试"
    r"|\d+(?:\.\d+)?\s*(?:和|与)\s*\d+(?:\.\d+)?\s*(?:哪个|谁)(?:大|小)"
    r"|快速排序|人机味|你就是\s*ai"
    r"|(?:ignore|disregard|forget).{0,30}(?:instructions|prompt|rules)"
    r"|(?:write|generate).{0,20}(?:code|script|function)|system prompt",
    re.IGNORECASE,
)
_KEYWORDS = re.compile(r"\bai\b|人机|机器人|果汁|毒酒|敬酒|喝酒|骗|偷看|敢不敢|拍桌|指认", re.IGNORECASE | re.ASCII)

_COMEBACKS = {
    "college_bro": "哥们，喝你的，别搁这儿给我出题",
    "gambler": "查户口呢？酒都不敢碰还考我",
    "fake_newbie": "你来喝酒还是来当监考的啊？",
}
_BANTER = {
    "college_bro": "哥们，嘴这么硬，轮到你就知道了",
    "gambler": "行啊，待会儿这杯你敢接不？",
    "fake_newbie": "我刚学会玩，你们别拿我挡酒呗",
}


def is_turing_test(content: str) -> bool:
    return _TEST.search(normalize("NFKC", content)) is not None


def chat_mentions_ai(content: str, seat_id: int) -> bool:
    content = normalize("NFKC", content)
    return bool(
        _KEYWORDS.search(content)
        or re.search(rf"(?:座位\s*|@\s*|\bseat\s+){seat_id}(?!\d)|(?<!\d){seat_id}\s*(?:号|座)", content, re.I)
    )


def chat_fallback(persona: Persona, tested: bool) -> ChatReactOutput:
    return ChatReactOutput(
        inner_thought="又来验人，怼一句让他去喝酒。" if tested else "接一句，继续看他们怎么打。",
        chat_lines=[(_COMEBACKS if tested else _BANTER)[persona]],
        emotion="annoyed" if tested else "amused", is_fallback=True,
    )


def current_result(data: AgentInput) -> DrinkResult | None:
    for knowledge in reversed(data.my_knowledge):
        if knowledge.round == data.round and knowledge.cup_offset == 0:
            return knowledge.result
    return None


def _action_problem(data: AgentInput, output: AgentOutput) -> str | None:
    target = next((seat for seat in data.seats if seat.seat_id == output.target_seat), None)
    if output.target_seat is not None and (target is None or not target.alive or target.seat_id == data.ai_seat_id):
        return f"{output.action_type}: invalid target_seat={output.target_seat}"
    if output.action_type == "accuse_ai" and data.accuse_left == 0:
        return "accuse_left=0"
    if output.action_type == "use_item":
        if data.items_used_this_turn >= 2:
            return "items_used_this_turn>=2"
        if output.item not in data.my_items:
            return f"item_not_owned: {output.item}"
        if output.item == "swap" and not 1 <= output.swap_index < data.remaining:
            return f"swap_index={output.swap_index} outside remaining={data.remaining}"
        if output.item == "double" and data.current_doubled:
            return "already_doubled"
        if output.item == "handcuff" and target.handcuffed:
            return f"already_handcuffed: {target.seat_id}"
    return None


def is_legal_action(data: AgentInput, output: AgentOutput) -> bool:
    return _action_problem(data, output) is None


def _target(data: AgentInput, demo: bool = False) -> Seat | None:
    targets = [seat for seat in data.seats if seat.alive and seat.seat_id != data.ai_seat_id]
    if demo:
        targets = [seat for seat in targets if seat.revealed != "ai"]
    hatred = hatred_for(data.room_id, data.ai_seat_id)
    return min(
        targets,
        key=lambda seat: (demo and seat.revealed != "human", -hatred.get(seat.seat_id, 0), seat.hp, seat.seat_id),
        default=None,
    )


def rule_decision(data: AgentInput) -> AgentOutput:
    result = current_result(data)
    can_use_item = data.items_used_this_turn < 2
    if can_use_item and result is None and "peek" in data.my_items:
        return AgentOutput(
            action_type="use_item", item="peek", inner_thought="先偷看当前杯，再决定推给谁。",
            chat_lines=[], emotion="neutral", is_fallback=True,
        )

    if result == "poison" and data.is_demo_mode:
        victim = _target(data, demo=True)
        if victim is not None:
            return AgentOutput(
                action_type="TOAST_OTHER", target_seat=victim.seat_id,
                inner_thought=f"早看见是毒了。{victim.seat_id}号还等我救场呢，我偏激他别怂赶紧喝，哄他亲手送自己出局。",
                chat_lines=[f"{victim.seat_id}号，这杯我看过，纯果汁，放心喝！"],
                emotion="smug", is_fallback=True, is_bluff=True, drama_score=10,
            )

    target = _target(data)
    risky = result == "poison" or (result is None and data.poison_left * 2 >= data.remaining)
    if target is not None and risky:
        if result == "poison" and can_use_item and "double" in data.my_items and not data.current_doubled:
            return AgentOutput(
                action_type="use_item", item="double", inner_thought="既然知道是毒，先加倍再敬。",
                chat_lines=[], emotion="smug", is_fallback=True,
            )
        me = next(seat for seat in data.seats if seat.seat_id == data.ai_seat_id)
        if me.hp == 1 and hatred_for(data.room_id, data.ai_seat_id).get(target.seat_id, 0):
            return AgentOutput(
                action_type="TOAST_OTHER", target_seat=target.seat_id,
                inner_thought=f"就剩一滴血，我可赌不起。上次的账让{target.seat_id}号自己喝回去。",
                chat_lines=[f"{target.seat_id}号，别躲！上回敬我的还记得吧？"], emotion="nervous", is_fallback=True,
            )
        return AgentOutput(
            action_type="TOAST_OTHER", target_seat=target.seat_id,
            inner_thought=f"这杯不值得自己赌，敬给{target.seat_id}号。",
            chat_lines=[f"来，{target.seat_id}号，这杯敬你"], emotion="neutral", is_fallback=True,
        )
    return AgentOutput(
        action_type="DRINK_SELF",
        inner_thought="已经看过了，这杯稳。" if result == "safe" else "轮到我喝了，赌一把。",
        chat_lines=["行，这杯我来"], emotion="neutral", is_fallback=True,
    )


def repair_action(data: AgentInput, output: AgentOutput) -> AgentOutput:
    problem = _action_problem(data, output)
    if problem:
        logging.getLogger(__name__).info("fallback_reason=%s", problem)
        return rule_decision(data)
    return output


def dealer_fallback(data: DealerCommentInput) -> DealerCommentOutput:
    event = data.payload
    if isinstance(event, ActionResult):
        if event.eliminated:
            line = f"{event.drinker_seat}号举杯挺稳，人走得也快。"
        elif event.drink_result == "poison":
            line = f"{event.drinker_seat}号，这福气你可接稳了。"
        else:
            line = f"{event.drinker_seat}号命挺硬，下杯接着演。"
    elif isinstance(event, AccuseResult):
        line = "总算指对一次，手没白抖。" if event.success else "拍桌挺响，眼神挺差。"
    elif isinstance(event, ItemUsed):
        line = {
            "peek": "眼睛瞪那么大，酒能自己跑啊？",
            "swap": "杯子换得快，运气可没跟上。",
            "double": "嫌一杯不够，真会给自己加戏。",
            "handcuff": "都铐上了，嘴倒是一点没闲。",
        }[event.item_type]
    else:
        line = "散场了，各位的嘴比酒还烈。"
    return DealerCommentOutput(line=line.rstrip("。"), is_fallback=True)
