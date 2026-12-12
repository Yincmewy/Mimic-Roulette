package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.model.Cup;
import com.turing_test.mimic_roulette.agent.ModelGateway;
import com.turing_test.mimic_roulette.config.MimicProperties;
import com.turing_test.mimic_roulette.protocol.ws.Audit;
import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.model.Seat;
import com.turing_test.mimic_roulette.protocol.enums.ActionType;
import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.enums.DrinkResult;
import com.turing_test.mimic_roulette.protocol.enums.EndReason;
import com.turing_test.mimic_roulette.protocol.enums.GameState;
import com.turing_test.mimic_roulette.protocol.enums.ItemType;
import com.turing_test.mimic_roulette.protocol.ws.ServerEvent;
import com.turing_test.mimic_roulette.protocol.ws.server.AccuseResultPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.AccuseStartedPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.ActionResultPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.GameOverPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.RoundStartedPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.StateChangedPayload;
import com.turing_test.mimic_roulette.protocol.ws.server.TurnStartedPayload;
import lombok.RequiredArgsConstructor;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;

/** 状态切换、结算和超时共用房间锁。切换状态时替换上一阶段的定时器。 */
@Service
@RequiredArgsConstructor
public class RoundService {
    private final RoomBroadcaster broadcaster;
    private final RoomManager rooms;
    private final TaskScheduler scheduler;
    private final MimicProperties properties;
    private final ModelGateway models;

    void newRound(Room room, int firstCandidate, boolean extraTurn) {
        room.setRound(room.getRound() + 1);
        room.setLastDrink(null);
        room.setPeekSeat(null);
        room.setCurrentTurnSeat(null);
        List<Cup> drinks = room.getDrinks();
        drinks.clear();
        drinks.addAll(Collections.nCopies(4, new Cup(DrinkResult.SAFE, false)));
        drinks.addAll(Collections.nCopies(2, new Cup(DrinkResult.POISON, false)));
        Collections.shuffle(drinks);
        room.setRoundTotal(drinks.size());

        Map<Integer, Integer> dealt = new LinkedHashMap<>();
        for (Seat seat : room.getSeats()) {
            seat.getKnowledge().clear();
            if (seat.isAlive()) {
                int count = Math.min(Seat.MAX_ITEMS - seat.getItems().size(), ThreadLocalRandom.current().nextInt(1, 3));
                for (int i = 0; i < count; i++) {
                    drawItem(seat);
                }
                dealt.put(seat.getSeatId(), count);
            }
        }
        enter(room, GameState.ROUND_INTRO, 3000, () -> nextTurn(room, firstCandidate, extraTurn));
        broadcaster.broadcast(room, ServerEvent.ROUND_STARTED, new RoundStartedPayload(room.getRound(), drinks.size(), 4, 2, dealt));
        broadcaster.snapshotToAll(room);
    }

    private void nextTurn(Room room, int firstCandidate, boolean extraTurn) {
        List<Integer> skipped = new ArrayList<>();
        int id = firstCandidate;
        while (true) {
            Seat seat = room.getSeats().get(id);
            if (seat.isAlive()) {
                if (!seat.isHandcuffed()) {
                    startTurn(room, seat, 25_000, extraTurn && skipped.isEmpty(), skipped);
                    return;
                }
                seat.setHandcuffed(false);
                skipped.add(id);
            }
            id = (id + 1) % Room.TABLE_SIZE;
        }
    }

    private void startTurn(Room room, Seat actor, long duration, boolean extra, List<Integer> skipped) {
        if (!Integer.valueOf(actor.getSeatId()).equals(room.getPeekSeat())) {
            room.setPeekSeat(null);
        }
        if (room.getState() != GameState.ACCUSE_FREEZE || !Integer.valueOf(actor.getSeatId()).equals(room.getCurrentTurnSeat())) {
            room.setTurnChat(null);
        }
        room.setCurrentTurnSeat(actor.getSeatId());
        room.setCurrentTurnExtra(extra);
        enter(room, GameState.PLAYER_TURN, duration, () -> drink(room, actor, actor, true));
        broadcaster.snapshotToAll(room);
        broadcaster.broadcast(room, ServerEvent.TURN_STARTED,
                new TurnStartedPayload(actor.getSeatId(), room.getDeadline(), extra, skipped));
    }

    void drink(Room room, Seat actor, Seat drinker, boolean timeout) {
        Cup cup = room.getDrinks().remove(0);
        DrinkResult result = cup.result();
        boolean doubled = cup.doubled();
        // 窥视镜只记录当前杯（offset 0），喝掉后所有现存窥视情报过期。
        room.getSeats().forEach(seat -> seat.getKnowledge().clear());
        int damage = result == DrinkResult.POISON ? (doubled ? 2 : 1) : 0;
        hurt(drinker, damage);
        boolean extra = drinker == actor && result == DrinkResult.SAFE;
        boolean drawn = extra && drawItem(actor);
        int next = extra ? actor.getSeatId() : (actor.getSeatId() + 1) % Room.TABLE_SIZE;
        room.setCupsConsumed(room.getCupsConsumed() + 1);
        enter(room, GameState.ACTION_RESOLVE, 3000, () -> {
            if (finishIfDecided(room, null)) {
                return;
            }
            if (room.getAiCount() == 2 && room.getCupsConsumed() % properties.auditEveryDrinks() == 0
                    && room.getAuditHistory().size() < properties.maxAudits()) {
                Map<Integer, Camp> publicCamps = new LinkedHashMap<>();
                for (Seat seat : room.getSeats()) {
                    if (seat.getRevealed() != null) publicCamps.put(seat.getSeatId(), seat.getRevealed());
                }
                var pairs = new WorldSolver(2, publicCamps, room.getAuditHistory()).auditPairs();
                if (!pairs.isEmpty()) {
                    openAudit(room, pairs, next, extra);
                    return;
                }
            }
            afterDrink(room, next, extra);
        });
        room.setPeekSeat(null);
        var outcome = new ActionResultPayload(actor.getSeatId(),
                actor == drinker ? ActionType.DRINK_SELF : ActionType.TOAST_OTHER, drinker.getSeatId(), result,
                doubled, damage, drinker.getHp(), !drinker.isAlive(), extra, drawn, timeout);
        room.setLastDrink(outcome);
        if (actor.getCamp() == Camp.AI) {
            var note = room.getPendingHighlight();
            if (note != null && note.seatId() != actor.getSeatId()) note = null;
            String fallback = timeout ? "时间到了，只能自饮。" : actor == drinker ? "赌这杯安全，争取连动。" : "让对面先试杯底。";
            String thought = note != null && !note.innerThought().isBlank() ? note.innerThought() : fallback;
            boolean bluff = note != null && note.isBluff();
            int score = note == null ? 5 : note.dramaScore();
            String chat = room.getTurnChat() == null ? describeDrink(outcome) : room.getTurnChat();
            var highlight = new GameOverPayload.Highlight(actor.getSeatId(), room.getRound(), chat, thought, result);
            room.getHighlightCandidates().add(new Room.HighlightCandidate(highlight, bluff, score));
        }
        broadcaster.broadcast(room, ServerEvent.ACTION_RESULT, outcome);
        broadcaster.snapshotToAll(room);
    }

    private void afterDrink(Room room, int next, boolean extra) {
        if (room.getDrinks().isEmpty()) newRound(room, next, extra);
        else nextTurn(room, next, extra);
    }

    private void openAudit(Room room, List<List<Integer>> pairs, int next, boolean extra) {
        room.setCurrentTurnSeat(null);
        enter(room, GameState.AUDIT_VOTE, 10_000, () -> {
            var opened = room.getAudit();
            List<String> votes = room.getSeats().stream().map(seat -> {
                var choice = room.getAuditVotes().get(seat.getSeatId());
                return choice != null ? choice.name() : seat.isAlive() ? "ABSTAIN" : "OUT";
            }).toList();
            var draws = auditDraws(pairs, votes, room.getSeats());
            var pair = draws.get(ThreadLocalRandom.current().nextInt(draws.size()));
            var result = new Audit.Result(opened.auditId(), opened.round(), opened.topic(), votes, pair, 1);
            room.getAuditHistory().add(result);
            room.setAudit(null);
            room.setAuditCaption(null);
            room.getAuditVotes().clear();
            broadcaster.broadcast(room, ServerEvent.AUDIT_RESULT, result);
            afterDrink(room, next, extra);
        });
        var opened = new Audit.Started(room.getAuditHistory().size() + 1, room.getRound(), room.getDeadline(), room.getLastDrink());
        String fallback = "这杯已经见底，各位怎么说？";
        room.setAudit(opened);
        room.setAuditCaption(fallback);
        broadcaster.snapshotToAll(room);
        broadcaster.broadcast(room, ServerEvent.AUDIT_STARTED, opened);
        models.narrate("为酒保写一句邀请投票的开场白。身份和投票均未知。", opened.topic(), fallback)
                .thenAccept(line -> {
                    synchronized (room) {
                        if (room.getAudit() == opened && !line.equals(fallback)) {
                            room.setAuditCaption(line);
                            broadcaster.broadcast(room, ServerEvent.AUDIT_CAPTION, new Audit.Caption(opened.auditId(), line));
                        }
                    }
                });
    }

    /** 每个入选的座位和它的每个异阵营搭档各组成一张签。 */
    static List<List<Integer>> auditDraws(List<List<Integer>> pairs, List<String> votes, List<Seat> seats) {
        int trust = Collections.frequency(votes, "TRUST");
        int doubt = Collections.frequency(votes, "DOUBT");
        var draws = new ArrayList<List<Integer>>();
        for (int anchor = 0; anchor < votes.size(); anchor++) {
            boolean eligible = switch (votes.get(anchor)) {
                case "TRUST" -> trust >= doubt;
                case "DOUBT" -> doubt >= trust;
                case "ABSTAIN" -> trust + doubt == 0;
                default -> false;
            };
            if (!eligible) continue;
            // 首查时每人有两个搭档，复查时只剩一个。两席都入选时保留两签。
            for (var pair : pairs) {
                if (pair.contains(anchor) && seats.get(pair.get(0)).getCamp() != seats.get(pair.get(1)).getCamp()) {
                    draws.add(pair);
                }
            }
        }
        return draws;
    }

    void accuse(Room room, Seat accuser, Seat target, long remaining) {
        accuser.setAccuseLeft(accuser.getAccuseLeft() - 1);
        enter(room, GameState.ACCUSE_FREEZE, 4000, () -> {
            boolean success = target.getCamp() == Camp.AI;
            target.setRevealed(target.getCamp());
            if (success) {
                hurt(target, target.getHp());
                accuser.setHp(Math.min(Seat.MAX_HP, accuser.getHp() + 1));
            } else {
                hurt(accuser, 2);
            }
            var outcome = new AccuseResultPayload(
                    accuser.getSeatId(), target.getSeatId(), success, target.getCamp(), accuser.getHp(),
                    !target.isAlive(), !accuser.isAlive());
            broadcaster.broadcast(room, ServerEvent.ACCUSE_RESULT, outcome);
            if (!finishIfDecided(room, outcome)) {
                Seat actor = room.getSeats().get(room.getCurrentTurnSeat());
                if (actor.isAlive()) {
                    startTurn(room, actor, Math.max(5000, remaining), room.isCurrentTurnExtra(), List.of());
                } else {
                    nextTurn(room, (actor.getSeatId() + 1) % Room.TABLE_SIZE, false);
                }
            }
        });
        broadcaster.broadcast(room, ServerEvent.ACCUSE_STARTED,
                new AccuseStartedPayload(accuser.getSeatId(), target.getSeatId(), room.getDeadline()));
        broadcaster.snapshotToAll(room);
    }

    private static String describeDrink(ActionResultPayload drink) {
        int actor = drink.actorSeat() + 1;
        return drink.action() == ActionType.DRINK_SELF ? actor + "号自饮" : actor + "号向" + (drink.drinkerSeat() + 1) + "号敬酒";
    }

    private static List<GameOverPayload.Highlight> highlights(Room room, AccuseResultPayload accusation) {
        if (!room.getHighlightCandidates().isEmpty()) {
            return room.getHighlightCandidates().stream()
                    .sorted(Comparator.comparing(Room.HighlightCandidate::isBluff)
                            .thenComparingInt(Room.HighlightCandidate::dramaScore).reversed())
                    .limit(3).map(Room.HighlightCandidate::highlight).toList();
        }
        // A real reveal or a human's last drink can end the game before any AI acts.
        if (accusation != null) {
            int ai = accusation.success() ? accusation.targetSeat() : accusation.accuserSeat();
            String action = (accusation.accuserSeat() + 1) + "号指认" + (accusation.targetSeat() + 1) + "号"
                    + (accusation.success() ? "成功" : "失败");
            return List.of(new GameOverPayload.Highlight(ai, room.getRound(), action,
                    "这一局止于指认，桌上这杯还没喝。", room.getDrinks().get(0).result()));
        }
        var last = room.getLastDrink();
        Seat drinker = room.getSeats().get(last.drinkerSeat());
        int ai = drinker.getCamp() == Camp.AI ? drinker.getSeatId() : room.getSeats().stream()
                .filter(s -> s.getCamp() == Camp.AI).findFirst().orElseThrow().getSeatId();
        return List.of(new GameOverPayload.Highlight(ai, room.getRound(), describeDrink(last),
                "我还没出手，最后一杯已经定了胜负。", last.drinkResult()));
    }

    private boolean finishIfDecided(Room room, AccuseResultPayload accusation) {
        List<Seat> alive = room.getSeats().stream().filter(Seat::isAlive).toList();
        boolean humansRemain = alive.stream().anyMatch(seat -> seat.getCamp() == Camp.HUMAN);
        boolean agentsRemain = alive.stream().anyMatch(seat -> seat.getCamp() == Camp.AI);
        if (humansRemain && agentsRemain) {
            return false;
        }
        Camp winner = humansRemain ? Camp.HUMAN : Camp.AI;
        EndReason reason = !humansRemain ? EndReason.ALL_HUMAN_ELIMINATED
                : alive.size() == 1 ? EndReason.LAST_HUMAN_STANDING : EndReason.ALL_AI_ELIMINATED;
        room.setCurrentTurnSeat(null);
        room.setState(GameState.GAME_OVER);
        room.setDeadline(null);
        room.getSeats().forEach(seat -> seat.setRevealed(seat.getCamp()));
        List<GameOverPayload.FinalSeat> seats = room.getSeats().stream().map(seat -> new GameOverPayload.FinalSeat(
                seat.getSeatId(), seat.getNickname(), seat.getCamp(), seat.isAlive(), seat.getHp())).toList();
        stateChanged(room);
        room.setGameOver(new GameOverPayload(winner, reason, seats, highlights(room, accusation)));
        broadcaster.broadcast(room, ServerEvent.GAME_OVER, room.getGameOver());
        rooms.resetBrain(room);
        broadcaster.snapshotToAll(room);
        scheduler.schedule(() -> rooms.dissolve(room), scheduler.getClock().instant().plusSeconds(600));
        return true;
    }

    private void enter(Room room, GameState state, long duration, Runnable onTimeout) {
        Instant deadline = scheduler.getClock().instant().plusMillis(duration);
        room.setState(state);
        room.setDeadline(deadline.toEpochMilli());
        room.getPhaseTimer().arm(scheduler, room, deadline, onTimeout);
        stateChanged(room);
    }

    private void stateChanged(Room room) {
        broadcaster.broadcast(room, ServerEvent.STATE_CHANGED,
                new StateChangedPayload(room.getState(), room.getDeadline(), room.getCurrentTurnSeat()));
    }

    private static boolean drawItem(Seat seat) {
        if (seat.getItems().size() >= Seat.MAX_ITEMS) {
            return false;
        }
        ItemType[] types = ItemType.values();
        seat.getItems().add(types[ThreadLocalRandom.current().nextInt(types.length)]);
        return true;
    }

    private static void hurt(Seat seat, int damage) {
        seat.setHp(Math.max(0, seat.getHp() - damage));
        seat.setAlive(seat.getHp() > 0);
    }
}
