package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.agent.AgentManager;
import com.turing_test.mimic_roulette.common.BizException;
import com.turing_test.mimic_roulette.common.ErrorCode;
import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.model.Cup;
import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.model.Seat;
import com.turing_test.mimic_roulette.protocol.enums.ActionType;
import com.turing_test.mimic_roulette.protocol.enums.DrinkResult;
import com.turing_test.mimic_roulette.protocol.enums.GameState;
import com.turing_test.mimic_roulette.protocol.enums.ItemType;
import com.turing_test.mimic_roulette.protocol.ws.ServerEvent;
import com.turing_test.mimic_roulette.protocol.ws.Audit;
import com.turing_test.mimic_roulette.protocol.ws.client.AccuseAiPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.ChatMessagePayload;
import com.turing_test.mimic_roulette.protocol.ws.client.EmptyPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.HostConfigPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.HostStartPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.PlayerActionPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.TypingPayload;
import com.turing_test.mimic_roulette.protocol.ws.client.UseItemPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.ChatBroadcastPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.ItemUsedPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.PeekResultPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.RoomSnapshot;
import lombok.RequiredArgsConstructor;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.stereotype.Service;

import java.util.Collections;

/** 在房间锁内校验命令。返回的操作在同一把锁内、发送 ack 后执行。 */
@Service
@RequiredArgsConstructor
public class GameService {
    private final RoomBroadcaster broadcaster;
    private final AgentManager agents;
    private final RoundService rounds;
    private final TaskScheduler scheduler;

    public Runnable hostConfig(Room room, ClientIdentity who, HostConfigPayload payload) {
        requireState(room, GameState.LOBBY);
        if (room.humanJoined() + payload.aiCount() > Room.TABLE_SIZE) {
            throw new BizException(ErrorCode.INVALID_CONFIG);
        }
        return () -> {
            room.setAiCount(payload.aiCount());
            broadcaster.snapshotToAll(room);
        };
    }

    public Runnable hostStart(Room room, ClientIdentity who, HostStartPayload payload) {
        requireState(room, GameState.LOBBY);
        int needed = Room.TABLE_SIZE - room.humanJoined();
        if (needed < 1 || needed > Room.MAX_AI || (needed != room.getAiCount() && !payload.fillWithAi())) {
            throw new BizException(ErrorCode.INVALID_CONFIG);
        }
        return () -> {
            room.getRecentChats().clear();
            for (Seat seat : room.getSeats()) {
                seat.getLobbyExpiry().cancel();
                seat.setLastChatAt(0);
            }
            room.setAiCount(needed);
            for (int i = 0; i < needed; i++) {
                agents.spawn(room);
            }
            Collections.shuffle(room.getSeats());
            for (int id = 0; id < room.getSeats().size(); id++) {
                room.getSeats().get(id).setSeatId(id);
            }
            rounds.newRound(room, 0, false);
        };
    }

    public Runnable playerAction(Room room, ClientIdentity who, PlayerActionPayload payload) {
        Seat actor = currentActor(room, who);
        if (payload.action() == ActionType.DRINK_SELF && payload.targetSeat() != null) {
            throw new BizException(ErrorCode.INVALID_TARGET);
        }
        Seat recipient = payload.action() == ActionType.DRINK_SELF ? actor : target(room, actor, payload.targetSeat());
        return () -> rounds.drink(room, actor, recipient, false);
    }

    public Runnable useItem(Room room, ClientIdentity who, UseItemPayload payload) {
        Seat actor = currentActor(room, who);
        ItemType item = payload.itemType();
        if (!actor.getItems().contains(item)) {
            throw new BizException(ErrorCode.ITEM_NOT_OWNED);
        }
        Runnable apply = switch (item) {
            case PEEK -> () -> {
                room.setPeekSeat(actor.getSeatId());
                DrinkResult result = room.getDrinks().get(0).result();
                actor.getKnowledge().add(new RoomSnapshot.Knowledge(room.getRound(), 0, result, ItemType.PEEK));
                broadcaster.toSeat(room, actor, ServerEvent.PEEK_RESULT, new PeekResultPayload(0, result));
            };
            case SWAP -> {
                Integer index = payload.swapIndex();
                if (index == null || index < 1 || index >= room.getDrinks().size()) {
                    throw new BizException(ErrorCode.INVALID_TARGET);
                }
                yield () -> {
                    Collections.swap(room.getDrinks(), 0, index);
                    room.setPeekSeat(null);
                };
            }
            case DOUBLE -> {
                Cup current = room.getDrinks().get(0);
                if (current.doubled()) {
                    throw new BizException(ErrorCode.ALREADY_DOUBLED);
                }
                yield () -> room.getDrinks().set(0, new Cup(current.result(), true));
            }
            case HANDCUFF -> {
                Seat seat = target(room, actor, payload.targetSeat());
                if (seat.isHandcuffed()) {
                    throw new BizException(ErrorCode.INVALID_TARGET);
                }
                yield () -> seat.setHandcuffed(true);
            }
        };
        return () -> {
            actor.getItems().remove(item);
            apply.run();
            Integer visibleTarget = item == ItemType.HANDCUFF ? payload.targetSeat() : null;
            broadcaster.broadcast(room, ServerEvent.ITEM_USED, new ItemUsedPayload(actor.getSeatId(), item, visibleTarget));
            broadcaster.snapshotToAll(room);
        };
    }

    public Runnable accuseAi(Room room, ClientIdentity who, AccuseAiPayload payload) {
        if (room.getState() == GameState.ACCUSE_FREEZE) {
            throw new BizException(ErrorCode.ACCUSE_BUSY);
        }
        long remaining = remainingTurnTime(room);
        Seat accuser = livingPlayer(room, who);
        if (accuser.getAccuseLeft() == 0) {
            throw new BizException(ErrorCode.ACCUSE_USED);
        }
        Seat accused = target(room, accuser, payload.targetSeat());
        return () -> rounds.accuse(room, accuser, accused, remaining);
    }

    public Runnable auditVote(Room room, ClientIdentity who, Audit.Vote vote) {
        requireState(room, GameState.AUDIT_VOTE);
        if (room.getAudit().auditId() != vote.auditId() || scheduler.getClock().millis() >= room.getDeadline())
            throw new BizException(ErrorCode.INVALID_STATE);
        Seat seat = livingPlayer(room, who);
        var previous = room.getAuditVotes().get(seat.getSeatId());
        if (previous != null && previous != vote.choice()) throw new BizException(ErrorCode.INVALID_STATE, "已锁票");
        return () -> room.getAuditVotes().putIfAbsent(seat.getSeatId(), vote.choice());
    }

    public Runnable chat(Room room, ClientIdentity who, ChatMessagePayload payload) {
        Seat seat = livingPlayer(room, who);
        if (room.getState() == GameState.GAME_OVER) {
            throw new BizException(ErrorCode.INVALID_STATE);
        }
        var option = ChatPresets.available(room, seat).stream()
                .filter(choice -> choice.phraseId().name().equals(payload.phraseId()))
                .findFirst().orElseThrow(() -> new BizException(ErrorCode.BAD_REQUEST, "当前没有这句预设发言"));
        Integer targetId = payload.targetSeat();
        if (option.targetSeat() != null && !option.targetSeat().equals(targetId)) {
            throw new BizException(ErrorCode.INVALID_TARGET);
        }
        if (targetId != null) {
            if (room.getState() == GameState.LOBBY) {
                throw new BizException(ErrorCode.INVALID_TARGET);
            }
            target(room, seat, targetId);
        }
        long now = scheduler.getClock().millis();
        if (now - seat.getLastChatAt() < 1500) {
            throw new BizException(ErrorCode.RATE_LIMITED);
        }
        return () -> {
            seat.setLastChatAt(now);
            if (room.getRecentChats().size() >= 50) {
                room.getRecentChats().removeFirst();
            }
            var chat = new ChatBroadcastPayload(seat.getSeatId(), option.phraseId(), targetId, option.content(), now);
            room.getRecentChats().addLast(chat);
            if (room.getState() == GameState.PLAYER_TURN && room.getCurrentTurnSeat() == seat.getSeatId()) {
                room.setTurnChat(chat.content());
            }
            broadcaster.broadcast(room, ServerEvent.CHAT_BROADCAST, chat);
        };
    }

    public Runnable typing(Room room, ClientIdentity who, TypingPayload payload) {
        livingPlayer(room, who);
        // 兼容旧客户端。选短句没有输入状态可广播。
        return () -> {};
    }

    public Runnable sync(Room room, ClientIdentity who, EmptyPayload payload) {
        return () -> broadcaster.snapshotTo(room, who);
    }

    private long remainingTurnTime(Room room) {
        requireState(room, GameState.PLAYER_TURN);
        long remaining = room.getDeadline() - scheduler.getClock().millis();
        if (remaining <= 0) {
            throw new BizException(ErrorCode.INVALID_STATE, "本回合已超时");
        }
        return remaining;
    }

    private Seat currentActor(Room room, ClientIdentity who) {
        remainingTurnTime(room);
        Seat actor = livingPlayer(room, who);
        if (actor.getSeatId() != room.getCurrentTurnSeat()) {
            throw new BizException(ErrorCode.NOT_YOUR_TURN);
        }
        return actor;
    }

    private static Seat livingPlayer(Room room, ClientIdentity who) {
        Seat seat = room.findByToken(who.token()).orElseThrow(() -> new BizException(ErrorCode.INVALID_TOKEN));
        if (!seat.isAlive()) {
            throw new BizException(ErrorCode.FORBIDDEN);
        }
        return seat;
    }

    private static Seat target(Room room, Seat actor, Integer id) {
        if (id == null) {
            throw new BizException(ErrorCode.INVALID_TARGET);
        }
        return room.findBySeatId(id).filter(seat -> seat != actor && seat.isAlive())
                .orElseThrow(() -> new BizException(ErrorCode.INVALID_TARGET));
    }

    private static void requireState(Room room, GameState state) {
        if (room.getState() != state) {
            throw new BizException(ErrorCode.INVALID_STATE);
        }
    }
}
