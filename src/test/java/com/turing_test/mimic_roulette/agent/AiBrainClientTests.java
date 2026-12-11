package com.turing_test.mimic_roulette.agent;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.turing_test.mimic_roulette.config.AiBrainProperties;
import com.turing_test.mimic_roulette.protocol.enums.*;
import com.turing_test.mimic_roulette.protocol.ws.server.*;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

class AiBrainClientTests {
    private static final String DECISION = """
            {"action_type":"TOAST_OTHER","target_seat":1,"inner_thought":"poison","chat_lines":["drink"],
             "is_bluff":true,"drama_score":10,"emotion":"calm","is_fallback":true,"tts_url":null}
            """;
    private final JsonMapper reader = JsonMapper.builder().build();
    private final ExecutorService threads = Executors.newCachedThreadPool();
    private final List<JsonNode> received = new CopyOnWriteArrayList<>();
    private HttpServer server;
    private String base;

    @BeforeEach void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(threads);
        server.start();
        base = "http://127.0.0.1:" + server.getAddress().getPort();
    }

    @AfterEach void stop() {
        server.stop(0);
        threads.shutdownNow();
    }

    private AiBrainClient client(int millis) {
        return new AiBrainClient(new AiBrainProperties(true, base, true, millis));
    }

    private RoomSnapshot view(boolean currentPeek) {
        var seats = List.of(new RoomSnapshot.SeatView(0, "AI", 2, 3, true, true, 1, false, false, false, null),
                new RoomSnapshot.SeatView(1, "player", 2, 3, true, true, 0, false, false, false, Camp.HUMAN));
        var chats = List.of(new ChatBroadcastPayload(1, ChatPhrase.TRUST_YOU, null, "hello", 12L));
        var known = List.of(new RoomSnapshot.Knowledge(2, 0, DrinkResult.SAFE, ItemType.PEEK),
                new RoomSnapshot.Knowledge(2, 0, DrinkResult.POISON, ItemType.PEEK),
                new RoomSnapshot.Knowledge(2, -1, DrinkResult.SAFE, ItemType.PEEK));
        var options = currentPeek ? List.of(new RoomSnapshot.ChatOption(ChatPhrase.SAW_THE_CUP, "seen", null))
                : List.<RoomSnapshot.ChatOption>of();
        var you = new RoomSnapshot.YouView(0, List.of(ItemType.DOUBLE), 1, known, options, null);
        return new RoomSnapshot("1234", GameState.PLAYER_TURN, 123L, 2, 0,
                new RoomSnapshot.Drinks(6, 4, 2, 2, false), null, seats, chats,
                false, null, null, List.of(), you, null);
    }

    private static void reply(HttpExchange exchange, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(200, bytes.length);
        try (var out = exchange.getResponseBody()) { out.write(bytes); }
    }

    @Test void snakeCaseTurnAndDecisionOnlyUseTheCurrentPlayersKnowledge() throws Exception {
        server.createContext("/decide", exchange -> {
            received.add(reader.readTree(exchange.getRequestBody().readAllBytes()));
            reply(exchange, DECISION);
        });
        var brain = client(2000);
        var decision = brain.decide(view(true), "gambler", 1).get(3, TimeUnit.SECONDS);
        assertThat(decision.actionType()).isEqualTo("TOAST_OTHER");
        assertThat(decision.isBluff()).isTrue();
        assertThat(decision.dramaScore()).isEqualTo(10);
        assertThat(decision.targetSeat()).isEqualTo(1);
        var turn = received.get(0);
        assertThat(turn.path("is_demo_mode").booleanValue()).isTrue();
        assertThat(turn.path("items_used_this_turn").asInt()).isOne();
        assertThat(turn.path("my_knowledge").size()).isOne();
        assertThat(turn.at("/my_knowledge/0/cup_offset").asInt()).isZero();
        assertThat(turn.at("/my_knowledge/0/result").asString()).isEqualTo("poison");
        assertThat(turn.at("/my_items/0").asString()).isEqualTo("double");
        assertThat(turn.at("/seats/1/revealed").asString()).isEqualTo("human");
        assertThat(turn.at("/recent_chats/0/seat_id").asInt()).isOne();
        assertThat(turn.at("/recent_chats/0").size()).isEqualTo(3);
        assertThat(turn.has("god_view")).isFalse();

        brain.decide(view(false), "gambler", 2).get(3, TimeUnit.SECONDS);
        assertThat(received.get(1).get("my_knowledge").size()).isZero();
    }

    @Test void timedOutDecisionCompletesWithJavaFallbackSignal() throws Exception {
        var arrived = new CountDownLatch(1);
        server.createContext("/decide", exchange -> arrived.countDown());
        var decision = client(400).decide(view(true), "college_bro", 0);
        assertThat(decision.isDone()).isFalse();
        assertThat(arrived.await(2, TimeUnit.SECONDS)).isTrue();
        assertThat(decision.get(2, TimeUnit.SECONDS)).isNull();
    }

    @Test void resetIsDeliveredAfterThePendingHook() throws Exception {
        var arrived = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var calls = new CopyOnWriteArrayList<String>();
        server.createContext("/event_hook", exchange -> {
            received.add(reader.readTree(exchange.getRequestBody().readAllBytes()));
            arrived.countDown();
            try { release.await(2, TimeUnit.SECONDS); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            calls.add("hook");
            reply(exchange, "{\"ok\":true}");
        });
        server.createContext("/rooms/1234/reset", exchange -> {
            calls.add("reset");
            reply(exchange, "{\"ok\":true}");
        });
        var brain = client(2500);
        brain.eventHook("1234", 0, "item_used", new ItemUsedPayload(1, ItemType.HANDCUFF, 0));
        assertThat(arrived.await(2, TimeUnit.SECONDS)).isTrue();
        var reset = brain.reset("1234");
        assertThat(reset.isDone()).isFalse();
        release.countDown();
        reset.get(3, TimeUnit.SECONDS);
        assertThat(calls).containsExactly("hook", "reset");
        assertThat(received.get(0).at("/ai_seat_id").asInt()).isZero();
        assertThat(received.get(0).at("/payload/item_type").asString()).isEqualTo("handcuff");
    }
}
