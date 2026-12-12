package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.model.Cup;
import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.model.Seat;
import com.turing_test.mimic_roulette.protocol.enums.DrinkResult;
import com.turing_test.mimic_roulette.protocol.enums.GameState;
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
        Seat seat = room.findByToken(token).orElseThrow();
        List<Seat> visible = room.getState() == GameState.LOBBY ? List.of(seat) : room.getSeats();
        return base(room, visible, you(room, seat), null);
    }

    public RoomSnapshot forScreen(Room room) {
        return base(room, room.getSeats(), null, godView(room));
    }

    private RoomSnapshot base(Room room, List<Seat> visible, YouView you, GodView godView) {
        List<SeatView> seats = visible.stream().map(this::seatView).toList();
        return new RoomSnapshot(
                room.getRoomId(),
                room.getState(),
                room.getDeadline(),
                room.getRound(),
                room.getCurrentTurnSeat(),
                drinks(room),
                room.getState() == GameState.LOBBY ? new RoomSnapshot.Lobby(
                        room.humanJoined(), room.humanSlots(),
                        godView == null ? null : room.getAiNicknames().stream().limit(room.getAiCount()).toList()) : null,
                seats,
                List.copyOf(room.getRecentChats()),
                room.getAiCount() == 2 && room.getState() != GameState.LOBBY,
                room.getAudit(), room.getAuditCaption(), List.copyOf(room.getAuditHistory()),
                you,
                godView
        );
    }

    private Drinks drinks(Room room) {
        int remaining = room.getDrinks().size();
        int safe = (int) room.getDrinks().stream().filter(cup -> cup.result() == DrinkResult.SAFE).count();
        boolean doubled = remaining > 0 && room.getDrinks().get(0).doubled();
        return new Drinks(room.getRoundTotal(), remaining, safe, remaining - safe, doubled);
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
                false, // 保留旧版 isTyping 字段
                seat.getRevealed()
        );
    }

    private YouView you(Room room, Seat seat) {
        return new YouView(seat.getSeatId(), List.copyOf(seat.getItems()), seat.getAccuseLeft(),
                List.copyOf(seat.getKnowledge()), ChatPresets.available(room, seat), room.getAuditVotes().get(seat.getSeatId()));
    }

    private GodView godView(Room room) {
        return new GodView(
                room.getDrinks().stream().map(Cup::result).toList(),
                room.getSeats().stream().collect(Collectors.toMap(Seat::getSeatId, Seat::getCamp)),
                room.getSeats().stream().collect(Collectors.toMap(Seat::getSeatId, seat -> List.copyOf(seat.getItems()))),
                List.copyOf(room.getCommentary())
        );
    }
}
