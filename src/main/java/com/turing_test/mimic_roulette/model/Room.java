package com.turing_test.mimic_roulette.model;

import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.enums.GameState;
import com.turing_test.mimic_roulette.protocol.ws.Audit;
import com.turing_test.mimic_roulette.protocol.ws.server.AiThoughtPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.ActionResultPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.ChatBroadcastPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.GameOverPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.GameOverPayload.Highlight;
import lombok.Getter;
import lombok.Setter;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.Map;
import java.util.HashMap;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicLong;

@Getter
@Setter
public class Room {

    public static final int TABLE_SIZE = 4;
    public static final int MAX_AI = 2;

    private final String roomId;
    private final String screenKey;
    private final long createdAt = System.currentTimeMillis();
    private final List<Seat> seats = new CopyOnWriteArrayList<>();
    // 建房时一次抽齐，切换人数和补位时沿用。开桌前不占真人座位。
    private final List<String> aiNicknames = new ArrayList<>(MAX_AI);
    @Getter(lombok.AccessLevel.NONE)
    private final AtomicLong seq = new AtomicLong();

    private int aiCount;
    private GameState state = GameState.LOBBY;
    private int round;
    private Integer currentTurnSeat;
    private boolean currentTurnExtra;
    /** 当前状态截止时间（epoch ms） */
    private Long deadline;
    private final DeadlineTimer phaseTimer = new DeadlineTimer();
    private final List<Cup> drinks = new ArrayList<>();
    private int roundTotal;
    private Integer peekSeat;
    private ActionResultPayload lastDrink;
    private int cupsConsumed;
    private Audit.Started audit;
    private String auditCaption;
    private final Map<Integer, Audit.Choice> auditVotes = new HashMap<>();
    private final List<Audit.Result> auditHistory = new ArrayList<>();
    private final Deque<AiThoughtPayload> commentary = new ArrayDeque<>();
    private final Deque<ChatBroadcastPayload> recentChats = new ArrayDeque<>();

    public record DecisionNote(int seatId, String innerThought, boolean isBluff, int dramaScore) {}
    public record HighlightCandidate(Highlight highlight, boolean isBluff, int dramaScore) {}

    private final List<HighlightCandidate> highlightCandidates = new ArrayList<>();
    private GameOverPayload gameOver;
    private DecisionNote pendingHighlight;
    private String turnChat;

    public void prepareHighlight(int seatId, String innerThought, boolean isBluff, int dramaScore) {
        pendingHighlight = new DecisionNote(seatId, innerThought, isBluff, dramaScore);
    }

    public void clearPendingHighlight() {
        pendingHighlight = null;
    }

    // The legacy narrator may finish after another turn. Update only its own settled action.
    public void narrateHighlight(int index, String line) {
        var candidate = highlightCandidates.get(index);
        var old = candidate.highlight();
        var narrated = new Highlight(old.seatId(), old.round(), old.publicChat(), line, old.truth());
        highlightCandidates.set(index, new HighlightCandidate(narrated, candidate.isBluff(), candidate.dramaScore()));
    }

    public Room(String roomId, String screenKey, int aiCount) {
        this.roomId = roomId;
        this.screenKey = screenKey;
        this.aiCount = aiCount;
    }

    public int humanSlots() {
        return TABLE_SIZE - aiCount;
    }

    public int humanJoined() {
        return (int) seats.stream().filter(seat -> seat.getCamp() == Camp.HUMAN).count();
    }

    public Optional<Seat> findByToken(String token) {
        return seats.stream().filter(seat -> seat.getToken().equals(token)).findFirst();
    }

    public Optional<Seat> findBySeatId(int seatId) {
        return seats.stream().filter(seat -> seat.getSeatId() == seatId).findFirst();
    }

    public long nextSeq() {
        return seq.incrementAndGet();
    }

    public long currentSeq() {
        return seq.get();
    }
}
