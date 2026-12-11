package com.turing_test.mimic_roulette.agent;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.turing_test.mimic_roulette.config.AiBrainProperties;
import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.enums.ChatPhrase;
import com.turing_test.mimic_roulette.protocol.enums.ItemType;
import com.turing_test.mimic_roulette.protocol.ws.server.RoomSnapshot;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import tools.jackson.databind.PropertyNamingStrategies;
import tools.jackson.databind.json.JsonMapper;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Supplier;

@Component
@Slf4j
public class AiBrainClient {
    private final AiBrainProperties config;
    private final JsonMapper json = JsonMapper.builder()
            .propertyNamingStrategy(PropertyNamingStrategies.SNAKE_CASE).build();
    private final HttpClient http = HttpClient.newHttpClient();
    private final Map<String, CompletableFuture<Void>> pending = new HashMap<>();

    public AiBrainClient(AiBrainProperties config) { this.config = config; }

    public boolean enabled() { return config.enabled(); }

    record Seat(int seatId, String nickname, int hp, boolean alive, boolean handcuffed, Camp revealed) {}
    record Chat(int seatId, String content, long ts) {}
    record Turn(String roomId, int round, int aiSeatId, String personaId, int remaining, int safeLeft,
                int poisonLeft, boolean currentDoubled, List<ItemType> myItems,
                List<RoomSnapshot.Knowledge> myKnowledge, int accuseLeft, int itemsUsedThisTurn,
                List<Seat> seats, List<Chat> recentChats, boolean isDemoMode) {}
    record Hook(String roomId, int aiSeatId, String event, Object payload) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Decision(String actionType, ItemType item, Integer swapIndex, Integer targetSeat,
                           String innerThought, List<String> chatLines, boolean isBluff, int dramaScore) {
        public Decision {
            boolean useItem = "use_item".equals(actionType);
            boolean needsTarget = "accuse_ai".equals(actionType) || "TOAST_OTHER".equals(actionType) || item == ItemType.HANDCUFF;
            if (!List.of("use_item", "DRINK_SELF", "TOAST_OTHER", "accuse_ai").contains(actionType)
                    || useItem != (item != null) || needsTarget != (targetSeat != null)
                    || (item == ItemType.SWAP) != (swapIndex != null)
                    || innerThought == null || chatLines == null || dramaScore < 1 || dramaScore > 10) {
                throw new IllegalArgumentException("invalid AI decision");
            }
        }
    }

    private Turn turn(RoomSnapshot view, String persona, int used) {
        var you = view.you();
        var drinks = view.drinks();
        // Only the last peek of this cup survives. Swap revokes SAW_THE_CUP;
        // a later peek adds a fresh result after the obsolete one.
        List<RoomSnapshot.Knowledge> knowledge = List.of();
        if (you.chatOptions().stream().anyMatch(o -> o.phraseId() == ChatPhrase.SAW_THE_CUP)) {
            knowledge = you.knowledge().stream().filter(k -> k.round() == view.round() && k.cupOffset() == 0)
                    .reduce((older, newer) -> newer).stream().toList();
        }
        var seats = view.seats().stream().map(s -> new Seat(s.seatId(), s.nickname(), s.hp(),
                s.alive(), s.handcuffed(), s.revealed())).toList();
        var chats = view.recentChats().stream().map(c -> new Chat(c.seatId(), c.content(), c.ts())).toList();
        return new Turn(view.roomId(), view.round(), you.seatId(), persona, drinks.remaining(), drinks.safeLeft(),
                drinks.poisonLeft(), drinks.currentDoubled(), you.items(), knowledge, you.accuseLeft(), used,
                seats, chats, config.demoMode());
    }

    public CompletableFuture<Decision> decide(RoomSnapshot view, String persona, int used) {
        if (!enabled()) return CompletableFuture.completedFuture(null);
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(config.timeoutMs());
        return ordered(view.roomId(), () -> post("/decide", turn(view, persona, used), deadline)
                .thenApply(body -> json.readValue(body, Decision.class))).copy().orTimeout(config.timeoutMs(), TimeUnit.MILLISECONDS).exceptionally(error -> {
            log.warn("AI brain decide failed room={} cause={}", view.roomId(), cause(error));
            return null;
        });
    }

    public CompletableFuture<Void> eventHook(String roomId, int seat, String event, Object payload) {
        return notify(roomId, "/event_hook", new Hook(roomId, seat, event, payload));
    }

    public CompletableFuture<Void> reset(String roomId) {
        return notify(roomId, "/rooms/" + roomId + "/reset", null);
    }

    private CompletableFuture<Void> notify(String roomId, String path, Object body) {
        if (!enabled()) return CompletableFuture.completedFuture(null);
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(config.timeoutMs());
        return ordered(roomId, () -> post(path, body, deadline))
                .copy().orTimeout(config.timeoutMs(), TimeUnit.MILLISECONDS).handle((reply, error) -> {
                    if (error != null) log.warn("AI brain notification failed path={} cause={}", path, cause(error));
                    return null;
                });
    }

    private static String cause(Throwable error) {
        return (error.getCause() == null ? error : error.getCause()).getClass().getSimpleName();
    }

    // Per-room order makes the next decision observe prior hooks and keeps old
    // requests ahead of reset. All HTTP work runs outside the Java room lock.
    private synchronized <T> CompletableFuture<T> ordered(String roomId, Supplier<CompletableFuture<T>> send) {
        var previous = pending.getOrDefault(roomId, CompletableFuture.completedFuture(null));
        var result = previous.thenComposeAsync(ignored -> send.get());
        CompletableFuture<Void> tail = result.handle((reply, error) -> null);
        pending.put(roomId, tail);
        tail.thenRun(() -> {
            synchronized (this) { pending.remove(roomId, tail); }
        });
        return result;
    }

    private CompletableFuture<String> post(String path, Object body, long deadline) {
        long remaining = deadline - System.nanoTime();
        if (remaining <= 0) return CompletableFuture.failedFuture(new TimeoutException());
        var timeout = Duration.ofNanos(remaining);
        var request = HttpRequest.newBuilder(URI.create(config.baseUrl().replaceAll("/+$", "") + path))
                .timeout(timeout).header("Content-Type", "application/json")
                .POST(body == null ? HttpRequest.BodyPublishers.noBody()
                        : HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(body))).build();
        return http.sendAsync(request, HttpResponse.BodyHandlers.ofString())
                .orTimeout(timeout.toNanos(), TimeUnit.NANOSECONDS)
                .thenApply(response -> {
                    if (response.statusCode() != 200) throw new IllegalStateException("HTTP " + response.statusCode());
                    return response.body();
                });
    }
}
