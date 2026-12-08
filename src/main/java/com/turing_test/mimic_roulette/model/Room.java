package com.turing_test.mimic_roulette.model;

import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.enums.GameState;
import lombok.Getter;
import lombok.Setter;

import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicLong;

@Getter
@Setter
public class Room {

    public static final int TABLE_SIZE = 4;

    private final String roomId;
    private final String screenKey;
    private final long createdAt = System.currentTimeMillis();
    private final List<Seat> seats = new CopyOnWriteArrayList<>();
    @Getter(lombok.AccessLevel.NONE)
    private final AtomicLong seq = new AtomicLong();

    private int aiCount;
    private GameState state = GameState.LOBBY;
    private int round;
    private Integer currentTurnSeat;
    /** 当前状态截止时间（epoch ms） */
    private Long deadline;
    // TODO 酒杯队列、当前杯加倍标记、最近聊天、AI 内心 OS 记录、单线程调度器与当前 ScheduledFuture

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
