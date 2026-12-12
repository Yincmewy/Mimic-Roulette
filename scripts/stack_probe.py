"""Local cross-process regression. Build bootJar and frontend/dist first, install websockets>=15."""
import asyncio
import json
import os
import shutil
import socket
import statistics
import sys
import tempfile
import time
from contextlib import AsyncExitStack, ExitStack
from pathlib import Path
from subprocess import DEVNULL, Popen, run

import httpx
from websockets.asyncio.client import connect

ROOT = Path(__file__).resolve().parents[1]
HOST = "127.0.0.1"
TIMEOUT_MS = 700
PRIVATE = {"godView", "drinksQueue", "camps", "seatItems", "aiThoughts", "innerThought",
           "inner_thought", "playerToken", "screenKey", "token", "truth", "highlights",
           "god_view", "ai_thought", "ai_thoughts", "drinks_queue", "result", "poison", "isPoison"}


def serve_brain(port, folder):
    """Inject one fault per selected room, outside the real application."""
    import uvicorn
    from fastapi.responses import Response
    sys.path.insert(0, str(ROOT))
    from ai_brain.main import app

    @app.middleware("http")
    async def faults(request, call_next):
        if request.url.path != "/decide":
            return await call_next(request)
        body = await request.json()
        room = body["room_id"]
        flag = folder / room
        if flag.exists():
            mode = flag.read_text()
            flag.unlink()
            if mode == "slow":
                await asyncio.sleep(2)
            elif mode == "500":
                return Response(status_code=500)
            elif mode == "json":
                return Response("{bad", media_type="application/json")
        result = await call_next(request)
        if result.status_code == 200 and not await request.is_disconnected():
            print("decision", room, body["ai_seat_id"], flush=True)
        return result

    uvicorn.run(app, host=HOST, port=port, log_level="error", access_log=False)


def free_port(preferred):
    with socket.socket() as s:
        try:
            s.bind((HOST, preferred))
        except OSError:
            s.bind((HOST, 0))
        return s.getsockname()[1]


def stop(proc):
    if proc.poll() is None:
        if os.name == "nt":
            # Virtual environment launchers can own a second python.exe.
            run(["taskkill.exe", "/PID", str(proc.pid), "/T", "/F"], stdout=DEVNULL, check=True)
        else:
            proc.kill()
        proc.wait(timeout=10)


async def ready(client, path, process):
    for _ in range(160):
        if process.poll() is not None:
            raise RuntimeError("test process exited before readiness")
        try:
            if (await client.get(path, timeout=1)).status_code == 200:
                return
        except httpx.TransportError:
            pass
        await asyncio.sleep(.25)
    raise TimeoutError("test process did not become ready")


def scan_player(node):
    if isinstance(node, dict):
        assert PRIVATE.isdisjoint(node), f"private fields in player frame: {PRIVATE.intersection(node)}"
        for value in node.values():
            scan_player(value)
    elif isinstance(node, list):
        for value in node:
            scan_player(value)


async def send(ws, event, **payload):
    await ws.send(json.dumps({"event": event, "payload": payload}))


async def play(client, java, folder, *, barrier=None, reconnect=False, fault=None, restart=None):
    async def post(path, body=None):
        reply = (await client.post(java + "/api/rooms" + path, json=body)).raise_for_status().json()
        assert reply["ok"]
        return reply["data"]

    created = await post("", {"aiCount": 2})
    room = created["roomId"]
    players = {}
    for _ in range(2):
        name = await post(f"/{room}/nicknames/random")
        player = await post(f"/{room}/join", name)
        players[player["nickname"]] = player["playerToken"]

    tokens = [created["screenKey"], *players.values()]
    broadcasts = {}
    received = []
    results = {}
    frames = actions = thoughts = 0
    sockets = {}
    tasks = {}
    disconnected = []
    over = None
    revealed = set()

    def inspect(raw, player):
        nonlocal frames
        frame = json.loads(raw)
        event = frame["event"]
        payload = frame.get("payload", {})
        assert event != "error", f"room {room}: server rejected command {payload.get('code')}"
        if event == "room_snapshot":
            assert payload["roomId"] == room
            if player:
                assert "you" in payload
                me = next(s for s in payload["seats"] if s["seatId"] == payload["you"]["seatId"])
                assert me["nickname"] == player
                assert not payload["you"]["knowledge"]  # Probe humans never use peek.
                assert set(payload["drinks"]) == {"total", "remaining", "poisonLeft", "safeLeft", "currentDoubled"}
            else:
                assert "godView" in payload and "you" not in payload
        if player:
            frames += 1
            assert not any(token in raw for token in tokens)
            assert event not in ("ai_thought", "peek_result")
            if event in ("room_snapshot", "state_changed") and payload["state"] == "GAME_OVER":
                revealed.add(player)
            if event == "game_over":
                assert player in revealed, "premature reveal"
            elif event == "round_started":
                # Only the aggregate cup count is public, never the order.
                counts = payload.copy()
                poison = counts.pop("poison")
                assert type(poison) is int and 0 <= poison <= counts["total"]
                assert counts["safe"] + poison == counts["total"]
                scan_player({**frame, "payload": counts})
            else:
                scan_player(frame)
        if "seq" in frame and event != "room_snapshot":
            if player:
                received.append(frame)
            else:
                broadcasts[frame["seq"]] = frame
        return event, payload

    async def heartbeat():
        while True:
            await asyncio.sleep(10)
            for ws in list(sockets.values()):
                if ws.close_code is None:
                    await send(ws, "ping")

    async def listen(name, ws):
        async for raw in ws:
            event, payload = inspect(raw, name)
            if event == "game_over":
                results[name] = payload

    async with AsyncExitStack() as group:
        async def open_socket(name, token):
            address = java.replace("http:", "ws:") + f"/ws?roomId={room}&token={token}"
            ws = await group.enter_async_context(connect(address, proxy=None, close_timeout=2))
            event, view = inspect(await ws.recv(), name)
            assert event == "room_snapshot"
            sockets[name] = ws
            if name:
                tasks[name] = asyncio.create_task(listen(name, ws))
            return view

        async def interrupt(name, seconds, expected):
            await sockets.pop(name).close()
            await tasks.pop(name)
            await asyncio.sleep(seconds)
            view = await open_socket(name, players[name])
            assert view["state"] == expected["state"] and view["deadline"] == expected["deadline"]
            assert view.get("currentTurnSeat") == expected.get("currentTurnSeat")
            seat = next(s for s in expected["seats"] if s["nickname"] == name)
            assert view["you"]["seatId"] == seat["seatId"]
            assert view["seats"][seat["seatId"]]["alive"] == seat["alive"]
            disconnected.append(seconds)

        await open_socket(None, tokens[0])
        for name, token in players.items():
            await open_socket(name, token)
        beat = asyncio.create_task(heartbeat())
        try:
            if barrier:
                await barrier.wait()
            start = time.perf_counter()
            if fault and not restart:
                (folder / room).write_text(fault)
            await send(sockets[None], "host_start")
            turn_start = fallback_ms = None
            offline_at_end = None
            recovered = False
            view = None
            while True:
                raw = await asyncio.wait_for(sockets[None].recv(), 32)
                event, payload = inspect(raw, None)
                if event == "room_snapshot":
                    view = payload
                    if reconnect and disconnected == [12] and view["state"] == "ACTION_RESOLVE":
                        await interrupt(next(iter(players)), 2, view)
                    if reconnect and view["state"] == "ACTION_RESOLVE":
                        survivors = {s["nickname"] in players for s in view["seats"] if s["alive"]}
                        if len(survivors) == 1:
                            offline_at_end = next(iter(players))
                            await sockets.pop(offline_at_end).close()
                            await tasks.pop(offline_at_end)
                elif event == "turn_started":
                    seat = view["seats"][payload["seatId"]]
                    name = seat["nickname"]
                    turn_start = time.perf_counter()
                    if name in players:
                        if reconnect and not disconnected:
                            await interrupt(name, 12, view)
                        target = next(s["seatId"] for s in view["seats"]
                                      if s["alive"] and s["nickname"] not in players)
                        await send(sockets[name], "player_action", action="TOAST_OTHER", targetSeat=target)
                elif event == "ai_thought":
                    thoughts += 1
                    if fault and fallback_ms is not None and payload["text"] not in ("这杯我先尝尝。", "这杯算我请的。"):
                        recovered = True
                elif event == "action_result":
                    actions += 1
                    assert not payload["timeout"], "stalled turn forced to drink"
                    if fault and view["seats"][payload["actorSeat"]]["nickname"] not in players:
                        if fallback_ms is None:
                            fallback_ms = round((time.perf_counter() - turn_start) * 1000, 1)
                            assert fallback_ms < TIMEOUT_MS + 900, (fault, fallback_ms)
                            if fault == "slow":
                                assert fallback_ms >= TIMEOUT_MS - 60
                            if restart:
                                await restart()
                        else:
                            # Item thoughts may precede settlement. Drinking thoughts follow it.
                            while not recovered:
                                event, note = inspect(await asyncio.wait_for(sockets[None].recv(), 2), None)
                                if event == "ai_thought":
                                    assert note["text"] not in ("这杯我先尝尝。", "这杯算我请的。")
                                    recovered = True
                            assert not (folder / room).exists()
                            assert f"decision {room} " in (folder / "brain").read_text()
                            print(f"fault={fault} room={room} turn-to-fallback={fallback_ms}ms next-AI-turn=Python", flush=True)
                            return room, fallback_ms
                elif event == "game_over":
                    over = payload
                    assert 1 <= len(over["highlights"]) <= 3
                    assert all(set(h) == {"seatId","round","publicChat","innerThought","truth"} for h in over["highlights"])
                    if fault:
                        raise AssertionError(f"{fault} game ended before recovery")
                    break
            for _ in range(50):
                if len(results) == (1 if offline_at_end else 2):
                    break
                await asyncio.sleep(.02)
            assert all(results.get(name) == over for name in players if name != offline_at_end)
            # The screen reader stops at game_over. A later reconnect creates new presence frames.
            assert all(broadcasts.get(f["seq"]) == f for f in received)
            if reconnect:
                assert disconnected == [12, 2]
                assert offline_at_end is not None
                name = offline_at_end
                await asyncio.sleep(2)
                final = await open_socket(name, players[name])
                assert final["state"] == "GAME_OVER"
                for _ in range(50):
                    if name in results:
                        break
                    await asyncio.sleep(.02)
                assert results.get(name) == over
                print("PASS: reconnect across final settlement recovered identical highlights", flush=True)
            seconds = round(time.perf_counter() - start, 2)
            print(f"room={room} time={seconds}s drinks={actions} AI-thoughts={thoughts} players={frames} frames reconnect={disconnected}", flush=True)
            return room, seconds, actions, thoughts, frames
        finally:
            beat.cancel()
            await asyncio.gather(beat, return_exceptions=True)
            await asyncio.gather(*(ws.close() for ws in sockets.values()))
            await asyncio.gather(*tasks.values())


async def main():
    jar, = [f for f in (ROOT / "build/libs").glob("*.jar") if not f.name.endswith("-plain.jar")]
    brain_port, java_port, ui_port = free_port(8001), free_port(8080), free_port(4173)
    java = f"http://{HOST}:{java_port}"
    brain = f"http://{HOST}:{brain_port}"
    env = {k: v for k, v in os.environ.items() if not k.startswith(("MIMIC_", "SPRING_", "SERVER_", "LLM_", "AI_BRAIN_"))}
    env.update(LLM_API_KEY="", DASHSCOPE_API_KEY="", SILICONFLOW_API_KEY="", BAILIAN_BASE_URL="",
               PYTHONDONTWRITEBYTECODE="1", PYTHON_DOTENV_DISABLED="1", CLASSPATH="", AI_BRAIN_ENABLED="true",
               AI_BRAIN_DEMO_MODE="true", AI_BRAIN_TIMEOUT_MS=str(TIMEOUT_MS), AI_BRAIN_BASE_URL=brain)
    with tempfile.TemporaryDirectory(prefix="mimic-stack-") as tmp, ExitStack() as stack:
        folder = Path(tmp)
        copied = shutil.copy(jar, folder)
        def launch(name, *cmd, cwd=ROOT):
            output = stack.enter_context((folder / name).open("ab"))
            proc = Popen(cmd, cwd=cwd, env=env, stdout=output, stderr=output, stdin=DEVNULL)
            stack.callback(stop, proc)
            return proc

        async with httpx.AsyncClient(trust_env=False, timeout=8) as client:
            async def launch_brain():
                proc = launch("brain", sys.executable, str(Path(__file__).resolve()), "serve", str(brain_port), tmp)
                await ready(client, brain + "/health", proc)
                return proc

            proc = await launch_brain()
            jvm = launch("java", "java", "-jar", copied, "--server.address=" + HOST, f"--server.port={java_port}")
            vite = launch("vite", "node", "node_modules/vite/bin/vite.js", "preview", "--host", HOST,
                          "--strictPort", "--port", str(ui_port), cwd=ROOT / "frontend")
            await ready(client, java, jvm)
            await ready(client, f"http://{HOST}:{ui_port}/", vite)
            print(f"ready: brain={brain_port}, java={java_port}, preview={ui_port}", flush=True)
            latencies = []

            async def monitor():
                while True:
                    begin = time.perf_counter()
                    (await client.get(brain + "/health")).raise_for_status()
                    latencies.append(1000 * (time.perf_counter() - begin))
                    await asyncio.sleep(.25)

            barrier = asyncio.Barrier(8)
            started = time.perf_counter()
            health = asyncio.create_task(monitor())
            try:
                async with asyncio.timeout(320):
                    games = await asyncio.gather(*(play(client, java, folder, barrier=barrier, reconnect=i == 0)
                                                   for i in range(8)))
            finally:
                health.cancel()
                try:
                    await health
                except asyncio.CancelledError:
                    pass
            assert len({g[0] for g in games}) == 8
            assert b"AI brain decide failed" not in (folder / "java").read_bytes()
            print(f"8 games PASS in {time.perf_counter()-started:.2f}s, {sum(g[2] for g in games)} drinks, "
                  f"{sum(g[4] for g in games)} player frames. /health n={len(latencies)} "
                  f"avg={statistics.mean(latencies):.2f}ms p95={statistics.quantiles(latencies,n=100)[94]:.2f}ms", flush=True)
            await asyncio.gather(*(play(client, java, folder, fault=f) for f in ("slow", "500", "json")))
            stop(proc)
            await play(client, java, folder, fault="offline", restart=launch_brain)
            logs = (folder / "java").read_bytes()
            assert logs.count(b"AI brain decide failed") >= 4
            assert b" ERROR " not in logs and b"Exception in thread" not in logs
            assert b"Traceback" not in (folder / "brain").read_bytes()
            print("PASS: no unhandled service exceptions, Java fallbacks and recovery observed")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "serve":
        serve_brain(int(sys.argv[2]), Path(sys.argv[3]))
    else:
        asyncio.run(main())
