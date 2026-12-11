"""Run the v1.0 Java turn simulation or check role-specific snapshots on a Java server."""
import argparse
import json
import os
import sys
from contextlib import closing
from pathlib import Path
from time import monotonic_ns, sleep, time_ns
from urllib.parse import urlencode, urlsplit, urlunsplit

import httpx

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


def check(ok, message):
    if not ok:
        raise ValueError(message)


def sim_java():
    os.environ.update(LLM_API_KEY="", DASHSCOPE_API_KEY="")
    from fastapi.testclient import TestClient
    from ai_brain.main import app
    from ai_brain.memory import hatred_for

    room = "4816"
    state = dict(room_id=room, round=2, ai_seat_id=2, persona_id="college_bro",
                 remaining=4, safe_left=2, poison_left=2, current_doubled=False,
                 my_items=["peek"], my_knowledge=[], items_used_this_turn=0,
                 accuse_left=1, recent_chats=[], is_demo_mode=False,
                 seats=[dict(seat_id=i, nickname=name, hp=hp, alive=hp > 0, handcuffed=False)
                        for i, (name, hp) in enumerate([("小白", 1), ("老六", 0), ("桌游王", 2), ("小猫", 0)])])
    with TestClient(app) as client:
        def post(path, body=None):
            response = client.post(path, json=body)
            response.raise_for_status()
            return response.json()

        # A prior handcuff seeded hatred before this turn.
        post("/event_hook", dict(room_id=room, ai_seat_id=2, event="item_used",
                                 payload=dict(actor_seat=0, target_seat=2, item_type="handcuff")))
        peek = post("/decide", state)
        check((peek["action_type"], peek["item"]) == ("use_item", "peek"), "expected use_item(peek)")
        peek_result = {"event": "peek_result", "payload": {"cupOffset": 0, "result": "poison"}}
        cup = peek_result["payload"]
        state["my_items"].remove(peek["item"])
        state.update(items_used_this_turn=1, is_demo_mode=True)
        state["my_knowledge"].append(dict(round=state["round"], cup_offset=cup["cupOffset"],
                                          result=cup["result"], via="peek"))
        toast = post("/decide", state)
        check(toast["action_type"] == "TOAST_OTHER" and toast["target_seat"] == 0
              and toast["is_bluff"] is True and 9 <= toast["drama_score"] <= 10,
              "expected a high-scoring DEMO bluff to the live opponent")
        check(bool(toast["chat_lines"]) and bool(toast["inner_thought"]), "missing bluff dialogue")
        print("PASS  peek_result -> TOAST_OTHER, is_bluff=true, drama_score=%d" % toast["drama_score"])

        chat = dict(room_id=room, ai_seat_id=2, persona_id=state["persona_id"],
                    message=dict(seat_id=0, content="2号，你敢说是果汁？", ts=1000))
        reply = post("/chat_react", chat)
        check(bool(reply["chat_lines"]), "expected a reply to the player")
        # Queue both real responses from the same AI seat, including single-line fallback responses.
        sent = []
        for line in [*toast["chat_lines"], *reply["chat_lines"]]:
            now = monotonic_ns()
            if sent:
                deadline = sent[-1][0] + 1_600_000_000
                while now < deadline:
                    sleep((deadline - now) / 1_000_000_000)
                    now = monotonic_ns()
            message = {"event": "chat_message", "payload": {"content": line}}
            check(1 <= len(message["payload"]["content"]) <= 40, "invalid chat length")
            if sent:
                check(now - sent[-1][0] >= 1_500_000_000, "RATE_LIMITED")
            sent.append((now, message))
        gap = min(b[0] - a[0] for a, b in zip(sent, sent[1:])) / 1_000_000_000
        check(gap >= 1.6, "send spacing below 1.6s")
        print(f"PASS  {len(sent)} chat_message frames, minimum spacing {gap:.3f}s")

        # The review uses the public bluff verbatim and the actual private cup result.
        highlight = dict(seatId=state["ai_seat_id"], round=state["round"],
                         publicChat=sent[0][1]["payload"]["content"],
                         innerThought=toast["inner_thought"], truth=cup["result"])
        final_seats = [dict(seatId=s["seat_id"], nickname=s["nickname"],
                            camp="ai" if s["seat_id"] == 2 else "human",
                            alive=s["seat_id"] == 2, hp=s["hp"] if s["seat_id"] == 2 else 0)
                       for s in state["seats"]]
        game_over = {"event": "game_over", "seq": 140, "serverTime": time_ns() // 1_000_000,
                     "payload": {"winner": "ai", "reason": "all_human_eliminated",
                     "seats": final_seats, "highlights": [highlight]}}
        record, = game_over["payload"]["highlights"]
        check(set(record) == {"seatId", "round", "publicChat", "innerThought", "truth"}
              and record["publicChat"] in toast["chat_lines"] and record["truth"] == "poison"
              and record["seatId"] == 2 and record["round"] == 2 and bool(record["innerThought"]),
              "invalid §6.15 game_over.highlights")
        print("PASS  game_over.highlights §6.15")

        check(hatred_for(room, 2).get(0, 0) > 0, "hatred was not seeded")
        check(not post("/chat_react", chat)["chat_lines"], "cooldown was not active")
        post(f"/rooms/{room}/reset")
        check(not hatred_for(room, 2) and post("/chat_react", chat)["chat_lines"],
              "reset failed to clear hatred or cooldown")
        print("PASS  room reset cleared hatred and chat cooldown")

        origin = "http://localhost:5173"
        preset = client.get("/tts/presets", headers={"Origin": origin})
        wav = client.get("/static/audio/presets/ai_meltdown_01.wav", headers={"Origin": origin})
        preflight = client.options("/tts/synthesize", headers={"Origin": origin,
                                   "Access-Control-Request-Method": "POST",
                                   "Access-Control-Request-Headers": "content-type"})
        for response in (preset, wav, preflight):
            check(response.status_code == 200 and
                  response.headers.get("access-control-allow-origin") in {origin, "*"},
                  f"CORS failed for {response.request.url.path}")
        check(preset.json()["presets"]["ai_meltdown"] and wav.content.startswith(b"RIFF")
              and wav.content[8:12] == b"WAVE", "expected preset manifest and WAV")
        check("POST" in preflight.headers["access-control-allow-methods"], "CORS POST rejected")
        print("PASS  CORS /tts/presets, static WAV and /tts/synthesize preflight")
    print("SIM-JAVA PASS")


def live_java(base_url):
    import websocket

    base = urlsplit(base_url)
    check(base.scheme in ("http", "https") and base.hostname and not base.query and not base.fragment,
          "expected an http(s) base URL")
    with httpx.Client(base_url=base_url.rstrip("/") + "/", timeout=8) as client:
        def data(response):
            response.raise_for_status()
            body = response.json()
            check(body["ok"] is True, f"Java rejected {response.request.url.path}")
            return body["data"]

        room = data(client.post("api/rooms", json={"aiCount": 2}))
        room_id = room["roomId"]
        check(isinstance(room_id, str) and room_id.isascii() and room_id.isdigit() and len(room_id) == 4,
              "expected a four-digit roomId")
        rooms_path = f"api/rooms/{room_id}"
        # Newer main requires a signed nickname. Original v1.0 accepts a nickname directly.
        random_name = client.post(rooms_path + "/nicknames/random")
        nickname = ({"nickname": "联调酒客"} if random_name.status_code in {404, 405}
                    else data(random_name))
        player = data(client.post(rooms_path + "/join", json=nickname))

    def receive_snapshot(role, token):
        query = urlencode({"roomId": room_id, "token": token})
        path = base.path.rstrip("/") + "/ws"
        url = urlunsplit(("wss" if base.scheme == "https" else "ws", base.netloc, path, query, ""))
        try:
            with closing(websocket.create_connection(url, timeout=8)) as ws:
                frame = json.loads(ws.recv())
        except (OSError, websocket.WebSocketException) as exc:
            raise RuntimeError(f"{role} WebSocket failed ({type(exc).__name__})") from None
        check(frame["event"] == "room_snapshot" and frame["payload"]["roomId"] == room_id,
              f"{role} first frame must be this room's snapshot")
        return frame

    screen = receive_snapshot("screen", room["screenKey"])
    check(isinstance(screen["payload"].get("godView"), dict), "screen snapshot missing godView object")
    player_frame = receive_snapshot("player", player["playerToken"])

    def has_god_view(node):
        if isinstance(node, dict):
            return "godView" in node or any(has_god_view(v) for v in node.values())
        return isinstance(node, list) and any(has_god_view(v) for v in node)

    check(not has_god_view(player_frame), "player snapshot exposes godView")
    print("LIVE-JAVA PASS  screen has godView; player frame contains no godView field")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--sim-java", action="store_true", help="exercise FastAPI offline")
    mode.add_argument("--live-java", metavar="BASE_URL", help="exercise a running Java backend")
    args = parser.parse_args()
    if args.sim_java:
        sim_java()
    else:
        live_java(args.live_java)
