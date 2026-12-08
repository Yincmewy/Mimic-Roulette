package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.common.BizException;
import com.turing_test.mimic_roulette.common.ErrorCode;
import com.turing_test.mimic_roulette.common.Tokens;
import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.model.ClientRole;
import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.model.Seat;
import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.enums.GameState;
import org.springframework.stereotype.Service;

import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 房间生命周期：建房、入座、鉴权、销毁
 */
@Service
public class RoomManager {

    private final Map<String, Room> rooms = new ConcurrentHashMap<>();

    public Room createRoom(int aiCount) {
        Room room;
        do {
            room = new Room(Tokens.roomId(), Tokens.screenKey(), aiCount);
        } while (rooms.putIfAbsent(room.getRoomId(), room) != null);
        // TODO GAME_OVER 后 10 分钟自动销毁（同时清理 ClientRegistry 并以 4003 关闭连接）
        return room;
    }

    public Room getRoom(String roomId) {
        Room room = rooms.get(roomId);
        if (room == null) {
            throw new BizException(ErrorCode.ROOM_NOT_FOUND);
        }
        return room;
    }

    public Seat join(String roomId, String nickname) {
        Room room = getRoom(roomId);
        String name = nickname.strip();
        // TODO 状态机改为房间单线程执行器后，入座也投递到执行器中，去掉 synchronized
        synchronized (room) {
            if (room.getState() != GameState.LOBBY) {
                throw new BizException(ErrorCode.GAME_ALREADY_STARTED);
            }
            if (room.humanJoined() >= room.humanSlots()) {
                throw new BizException(ErrorCode.ROOM_FULL);
            }
            if (room.getSeats().stream().anyMatch(seat -> seat.getNickname().equals(name))) {
                throw new BizException(ErrorCode.NICKNAME_TAKEN);
            }
            Seat seat = new Seat(room.getSeats().size(), Tokens.playerToken(), name, Camp.HUMAN);
            room.getSeats().add(seat);
            // TODO 广播 room_snapshot 让大屏刷新入座列表
            return seat;
        }
    }

    /** WS 握手鉴权：screenKey 识别为大屏，playerToken 识别为玩家 */
    public Optional<ClientIdentity> authenticate(String roomId, String token) {
        if (roomId == null || token == null) {
            return Optional.empty();
        }
        Room room = rooms.get(roomId);
        if (room == null) {
            return Optional.empty();
        }
        if (room.getScreenKey().equals(token)) {
            return Optional.of(new ClientIdentity(roomId, ClientRole.SCREEN, token));
        }
        return room.findByToken(token)
                .filter(seat -> seat.getCamp() == Camp.HUMAN)
                .map(seat -> new ClientIdentity(roomId, ClientRole.PLAYER, token));
    }
}
