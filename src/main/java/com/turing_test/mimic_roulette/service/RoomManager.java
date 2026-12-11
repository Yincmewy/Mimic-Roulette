package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.agent.AiBrainClient;
import com.turing_test.mimic_roulette.client.ClientRegistry;
import com.turing_test.mimic_roulette.client.GameClient;
import com.turing_test.mimic_roulette.common.BizException;
import com.turing_test.mimic_roulette.common.ErrorCode;
import com.turing_test.mimic_roulette.common.Tokens;
import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.model.ClientRole;
import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.model.Seat;
import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.enums.GameState;
import com.turing_test.mimic_roulette.protocol.rest.JoinRoomRequest;
import com.turing_test.mimic_roulette.protocol.rest.JoinRoomResponse;
import com.turing_test.mimic_roulette.protocol.ws.ServerEvent;
import com.turing_test.mimic_roulette.protocol.ws.server.SeatPresencePayload;
import com.turing_test.mimic_roulette.ws.CloseCodes;
import lombok.RequiredArgsConstructor;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 房间生命周期：建房、入座、鉴权、销毁
 */
@Service
@RequiredArgsConstructor
public class RoomManager {

    private final RoomBroadcaster broadcaster;
    private final ClientRegistry clients;
    private final TaskScheduler scheduler;
    private final NicknameGenerator names;
    private final AiBrainClient aiBrain;

    private final Map<String, Room> rooms = new ConcurrentHashMap<>();

    public Room createRoom(int aiCount) {
        Room room;
        do {
            room = new Room(Tokens.roomId(), Tokens.screenKey(), aiCount);
        } while (rooms.putIfAbsent(room.getRoomId(), room) != null);
        return room;
    }

    public Room getRoom(String roomId) {
        Room room = rooms.get(roomId);
        if (room == null) {
            throw new BizException(ErrorCode.ROOM_NOT_FOUND);
        }
        return room;
    }

    public JoinRoomRequest suggestNickname(String roomId) {
        return names.suggest(getRoom(roomId));
    }

    public JoinRoomResponse join(String roomId, JoinRoomRequest request) {
        Room room = getRoom(roomId);
        String name = request.nickname();
        synchronized (room) {
            if (room.getState() != GameState.LOBBY) {
                throw new BizException(ErrorCode.GAME_ALREADY_STARTED);
            }
            if (room.humanJoined() >= room.humanSlots()) {
                throw new BizException(ErrorCode.ROOM_FULL);
            }
            names.verify(room, name, request.nameProof());
            int id = 0;
            while (room.findBySeatId(id).isPresent()) {
                id++;
            }
            Seat seat = new Seat(id, Tokens.playerToken(), name, Camp.HUMAN);
            room.getSeats().add(seat);
            expireIfOffline(room, seat);
            broadcaster.snapshotToAll(room);
            return new JoinRoomResponse(seat.getToken(), seat.getSeatId(), name);
        }
    }

    public Optional<GameClient> connect(GameClient client) {
        ClientIdentity who = client.identity();
        Room room = getRoom(who.roomId());
        synchronized (room) {
            if (rooms.get(who.roomId()) != room || authenticate(who.roomId(), who.token()).filter(who::equals).isEmpty()) {
                throw new BizException(ErrorCode.INVALID_TOKEN);
            }
            Optional<GameClient> previous = clients.register(client);
            if (who.isScreen()) {
                broadcaster.snapshotTo(room, who);
            } else {
                Seat seat = room.findByToken(who.token()).orElseThrow();
                boolean alreadyOnline = seat.isConnected();
                seat.getLobbyExpiry().cancel();
                seat.setConnected(true);
                if (!alreadyOnline && room.getState() == GameState.LOBBY) {
                    broadcaster.snapshotToAll(room);
                } else {
                    broadcaster.snapshotTo(room, who);
                }
                if (!alreadyOnline) {
                    presence(room, seat);
                }
            }
            return previous;
        }
    }

    public void disconnect(GameClient client) {
        ClientIdentity who = client.identity();
        Room room = rooms.get(who.roomId());
        if (room == null) {
            return;
        }
        synchronized (room) {
            if (!clients.unregister(client) || who.isScreen()) {
                return;
            }
            room.findByToken(who.token()).ifPresent(seat -> {
                seat.setConnected(false);
                presence(room, seat);
                if (room.getState() == GameState.LOBBY) {
                    broadcaster.snapshotToAll(room);
                    expireIfOffline(room, seat);
                }
            });
        }
    }

    private void presence(Room room, Seat seat) {
        broadcaster.broadcast(room, ServerEvent.SEAT_PRESENCE,
                new SeatPresencePayload(seat.getSeatId(), seat.isConnected()));
    }

    private void expireIfOffline(Room room, Seat seat) {
        seat.getLobbyExpiry().arm(scheduler, room, scheduler.getClock().instant().plusSeconds(30), () -> {
            if (room.getState() == GameState.LOBBY && !seat.isConnected() && room.getSeats().remove(seat)) {
                broadcaster.snapshotToAll(room);
            }
        });
    }

    void resetBrain(Room room) {
        aiBrain.reset(room.getRoomId());
    }

    public void dissolve(Room room) {
        List<GameClient> connected;
        synchronized (room) {
            if (rooms.get(room.getRoomId()) != room) {
                return;
            }
            connected = List.copyOf(clients.clientsOf(room.getRoomId()));
            clients.removeRoom(room.getRoomId());
            if (room.getState() != GameState.GAME_OVER) {
                resetBrain(room);
            }
            rooms.remove(room.getRoomId(), room);
        }
        connected.forEach(client -> client.close(CloseCodes.ROOM_CLOSED));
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
        synchronized (room) {
            if (rooms.get(roomId) != room) {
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
}
