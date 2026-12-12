"""Offline regression tests. Run from the repository root with unittest discover -s ai_brain."""
import asyncio
import io
import json
import os
import threading
import unittest
import wave
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx

with patch("dotenv.load_dotenv"), patch.dict(os.environ, LLM_API_KEY="", DASHSCOPE_API_KEY=""):
    from ai_brain import llm_client, memory, tts_service
    from ai_brain.fallback import is_legal_action
    from ai_brain.main import app
    from ai_brain.pregen_presets import PRESETS
    from ai_brain.schemas import AgentInput, AgentOutput, TtsInput


class BrainTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)
        self.create = AsyncMock()
        self.enterContext(patch.object(llm_client, "_client", self.client))
        self.enterContext(patch.object(llm_client, "_completions", SimpleNamespace(create=self.create)))
        self.turn = AgentInput(
            room_id="1000", round=1, ai_seat_id=2, persona_id="college_bro",
            remaining=2, safe_left=1, poison_left=1, current_doubled=False,
            my_items=["swap", "handcuff"], my_knowledge=[], items_used_this_turn=0,
            accuse_left=0, recent_chats=[], is_demo_mode=False,
            seats=[dict(seat_id=i, nickname=str(i), hp=int(i != 1), alive=i != 1,
                        handcuffed=i == 0) for i in range(3)],
        )
        self.addCleanup(memory.clear_room, "1000")
        self.addCleanup(memory.clear_room, "1001")

    async def decision(self, content):
        self.create.return_value = SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])
        reply = await self.client.post("/decide", json=self.turn.model_dump())
        self.assertEqual(reply.status_code, 200)
        result = AgentOutput.model_validate(reply.json(), context={"remaining": self.turn.remaining})
        self.assertTrue(is_legal_action(self.turn, result))
        return result

    async def test_thinking_prefix_and_silent_peek(self):
        self.turn.my_items = ["peek"]
        content = '{"action_type":"use_item","item":"peek","inner_thought":"先看","chat_lines":[]}'
        result = await self.decision("<think>private\nreasoning</think>\n```json\n" + content + "\n```")
        self.assertFalse(result.is_fallback)
        self.assertEqual((result.item, result.inner_thought, result.chat_lines), ("peek", "先看", []))

    async def test_invalid_replies_always_return_a_legal_turn(self):
        bad = ['{"target_seat":' + "9" * 5000 + "}", "[" * 20000 + "]" * 20000, "broken"]
        for move in [
            dict(action_type="TOAST_OTHER", target_seat=1),  # dead
            dict(action_type="TOAST_OTHER", target_seat=2),  # self
            dict(action_type="use_item", item="handcuff", target_seat=0),
            dict(action_type="use_item", item="swap", swap_index=2),
            dict(action_type="use_item", item="double"),
            dict(action_type="accuse_ai", target_seat=0),
            dict(action_type="DRINK_SELF", chat_lines=[" 。 "]),
            dict(action_type="DRINK_SELF", inner_thought=" "),
        ]:
            bad.append(json.dumps({"inner_thought": "试试", "chat_lines": ["来喝"], **move}))
        for index, content in enumerate(bad):
            with self.subTest(index=index):
                result = await self.decision(content)
                self.assertTrue(result.is_fallback)
                self.assertEqual((result.action_type, result.target_seat), ("TOAST_OTHER", 0))
                self.assertTrue(result.inner_thought and result.chat_lines)

    async def test_slow_model_does_not_block_other_room_and_cancels_on_timeout(self):
        started = asyncio.Event()
        stopped = asyncio.Event()

        async def slow_model(**kwargs):
            started.set()
            try:
                await asyncio.Event().wait()
            finally:
                stopped.set()

        self.create.side_effect = slow_model
        with patch.object(llm_client, "_timeout", 0.2):
            request = asyncio.create_task(self.decision(""))
            await asyncio.wait_for(started.wait(), 1)
            response = await self.client.post("/rooms/1001/reset")
            self.assertTrue(response.json()["ok"])
            self.assertFalse(request.done())
            self.assertTrue((await request).is_fallback)
            self.assertTrue(stopped.is_set())
            self.create.assert_awaited_once()

    async def test_hatred_and_cooldown_are_scoped_and_expire(self):
        with patch.object(memory, "monotonic", return_value=100) as clock:
            for room in ("1000", "1001"):
                response = await self.client.post("/event_hook", json=dict(
                    room_id=room, ai_seat_id=2, event="item_used",
                    payload=dict(actor_seat=0, target_seat=2, item_type="handcuff")))
                self.assertTrue(response.json()["ok"])
                self.assertTrue(memory.claim_chat_reply(room, 2))
            self.assertEqual(memory.hatred_for("1000", 3), {})
            self.assertTrue(memory.claim_chat_reply("1000", 3))
            await self.client.post("/rooms/1000/reset")
            self.assertEqual(memory.hatred_for("1000", 2), {})
            self.assertTrue(memory.claim_chat_reply("1000", 2))
            self.assertEqual(memory.hatred_for("1001", 2), {0: 20})
            self.assertFalse(memory.claim_chat_reply("1001", 2))
            clock.return_value += memory.ROOM_IDLE_SECONDS
            memory.expire_rooms()
            self.assertNotIn(("1001", 2), memory._hatred)
            self.assertNotIn(("1001", 2), memory._last_reply)

    async def test_tts_timeout_does_not_leave_an_unbounded_queue(self):
        release = threading.Event()
        inputs = [TtsInput(text=f"sample {i}", role="dealer") for i in range(32)]
        with patch.dict(os.environ, DASHSCOPE_API_KEY="fixture"), patch.object(
            tts_service, "_render", side_effect=lambda *args: release.wait(2)
        ) as render:
            try:
                results = await asyncio.gather(*(
                    tts_service.synthesize_audio(data, timeout=0.05) for data in [inputs[0], *inputs]
                ))
                self.assertTrue(all(result.tts_url is None for result in results))
                self.assertLessEqual(len(tts_service._pending), tts_service.MAX_PENDING_SYNTHESIS)
            finally:
                release.set()
                await asyncio.gather(*list(tts_service._pending.values()))
            self.assertEqual(render.call_count, tts_service.MAX_PENDING_SYNTHESIS)
            self.assertEqual(len({args.args[0] for args in render.call_args_list}), render.call_count)

    async def test_all_presets_and_range(self):
        manifest = (await self.client.get("/tts/presets")).json()
        self.assertEqual(manifest["version"], "1.0")
        self.assertEqual(manifest["presets"].keys(), PRESETS.keys())
        for group, texts in PRESETS.items():
            clips = manifest["presets"][group]
            self.assertEqual(len(clips), len(texts))
            for number, (text, clip) in enumerate(zip(texts, clips), 1):
                name = f"{group}_{number:02d}"
                self.assertEqual((clip["id"], clip["text"], clip["glitch"]), (name, text, group == "ai_meltdown"))
                self.assertEqual(clip["url"], f"/static/audio/presets/{name}.wav")
                data = (await self.client.get(clip["url"])).content
                part = await self.client.get(clip["url"], headers={"Range": "bytes=0-43"})
                self.assertEqual(part.status_code, 206)
                self.assertIn(part.headers["content-type"], ("audio/wav", "audio/x-wav"))
                self.assertEqual(part.headers["content-range"], f"bytes 0-43/{len(data)}")
                self.assertEqual(part.content, data[:44])
                with wave.open(io.BytesIO(data), "rb") as audio:
                    self.assertEqual((audio.getframerate(), audio.getsampwidth(), audio.getnchannels()), (24000, 2, 1))
                    frames = audio.getnframes()
                    self.assertGreater(frames, 0)
                    self.assertEqual(len(audio.readframes(frames)), 2 * frames)
                    self.assertAlmostEqual(frames / 24000, clip["duration_sec"], places=6)
