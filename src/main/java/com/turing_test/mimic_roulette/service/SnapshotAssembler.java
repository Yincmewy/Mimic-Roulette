package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.model.Seat;
import com.turing_test.mimic_roulette.protocol.ws.server.RoomSnapshot;
import com.turing_test.mimic_roulette.protocol.ws.server.RoomSnapshot.Drinks;
import com.turing_test.mimic_roulette.protocol.ws.server.RoomSnapshot.GodView;
import com.turing_test.mimic_roulette.protocol.ws.server.RoomSnapshot.SeatView;
import com.turing_test.mimic_roulette.protocol.ws.server.RoomSnapshot.YouView;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.stream.Collectors;

/**
 * 按视角组装快照。玩家视角与大屏视角分开构造，禁止先组装全量再删字段
 */
@Component
public class SnapshotAssembler {

    public RoomSnapshot forPlayer(Room room, String token) {
        YouView you = room.findByToken(token).map(this::you).orElse(null);
        return base(room, you, null);
    }

    public RoomSnapshot forScreen(Room room) {
        return base(room, null, godView(room));
    }

    private RoomSnapshot base(Room room, YouView you, GodView godView) {
        List<SeatView> seats = room.getSeats().stream().map(this::seatView).toList();
        return new RoomSnapshot(
                room.getRoomId(),
                room.getState(),
                room.getDeadline(),
                room.getRound(),
                room.getCurrentTurnSeat(),
                drinks(room),
                seats,
                List.of(), // TODO 最近聊天
                you,
                godView
        );
    }

    private Drinks drinks(Room room) {
        // TODO 由酒杯队列计算
        return new Drinks(0, 0, 0, 0, false);
    }

    private SeatView seatView(Seat seat) {
        return new SeatView(
                seat.getSeatId(),
                seat.getNickname(),
                seat.getHp(),
                Seat.MAX_HP,
                seat.isAlive(),
                seat.isConnected(),
                seat.getItems().size(),
                seat.isHandcuffed(),
                seat.getAccuseLeft() == 0,
                seat.isTyping(),
                null // TODO 被揭面后公开身份
        );
    }

    private YouView you(Seat seat) {
        // TODO 窥视情报 knowledge
        return new YouView(seat.getSeatId(), List.copyOf(seat.getItems()), seat.getAccuseLeft(), List.of());
    }

    private GodView godView(Room room) {
        return new GodView(
                List.of(), // TODO 酒杯队列透视
                room.getSeats().stream().collect(Collectors.toMap(Seat::getSeatId, Seat::getCamp)),
                room.getSeats().stream().collect(Collectors.toMap(Seat::getSeatId, seat -> List.copyOf(seat.getItems()))),
                List.of() // TODO AI 内心 OS
        );
    }
}
