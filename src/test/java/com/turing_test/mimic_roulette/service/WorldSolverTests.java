package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.model.Seat;
import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.ws.Audit;
import org.junit.jupiter.api.Test;

import java.util.*;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;

class WorldSolverTests {
    private static final List<Integer> WORLDS = IntStream.range(0, 16)
            .filter(mask -> Integer.bitCount(mask) == 2).boxed().toList();
    private static final List<List<String>> VOTES = IntStream.range(0, 81).mapToObj(pattern -> {
        List<String> votes = new ArrayList<>();
        for (int i = 0; i < 4; i++, pattern /= 3) {
            votes.add(List.of("TRUST", "DOUBT", "ABSTAIN").get(pattern % 3));
        }
        return votes;
    }).toList();

    private static List<Seat> seats(int world) {
        return IntStream.range(0, 4).mapToObj(id ->
                new Seat(id, "", "", (world & (1 << id)) == 0 ? Camp.HUMAN : Camp.AI)).toList();
    }

    private static Audit.Result clue(int id, List<Integer> pair) {
        return new Audit.Result(id, 1, null, List.of(), pair, 1);
    }

    @Test
    void firstDrawIsEquallyLikelyInAllFourCompatibleWorldsForEveryVotePattern() {
        var pairs = new WorldSolver(2, Map.of(), List.of()).auditPairs();
        assertThat(pairs).hasSize(6);
        for (var votes : VOTES) {
            Map<List<Integer>, List<Double>> probabilities = new HashMap<>();
            for (int world : WORLDS) {
                var seats = seats(world);
                var draws = RoundService.auditDraws(pairs, votes, seats);
                assertThat(draws).isNotEmpty();
                for (var pair : new HashSet<>(draws)) {
                    assertThat(seats.get(pair.get(0)).getCamp()).isNotEqualTo(seats.get(pair.get(1)).getCamp());
                    double probability = (double) Collections.frequency(draws, pair) / draws.size();
                    probabilities.computeIfAbsent(pair, key -> new ArrayList<>()).add(probability);
                }
            }
            for (var chances : probabilities.values()) {
                assertThat(chances).hasSize(4).containsOnly(chances.get(0));
            }
        }
    }

    @Test
    void firstClueIdentifiesOneOpponentPerSeatAndEverySecondDrawCompletesThePuzzle() {
        var pairs = new WorldSolver(2, Map.of(), List.of()).auditPairs();
        for (int world : WORLDS) {
            var seats = seats(world);
            for (var pair : pairs) {
                if (seats.get(pair.get(0)).getCamp() == seats.get(pair.get(1)).getCamp()) continue;
                var first = clue(1, pair);
                var solver = new WorldSolver(2, Map.of(), List.of(first));
                assertThat(solver.solvedForEveryone()).isFalse();
                for (var seat : seats) {
                    var view = solver.perspective(seat.getSeatId(), seat.getCamp());
                    assertThat(view.confirmedAi()).hasSize(1);
                    assertThat(view.confirmedHuman()).hasSize(1);
                    var opponents = seat.getCamp() == Camp.AI ? view.confirmedHuman() : view.confirmedAi();
                    assertThat(view.exposedTo()).isEqualTo(opponents);
                    assertThat(seats.get(opponents.get(0)).getCamp()).isNotEqualTo(seat.getCamp());
                }
                var candidates = solver.auditPairs();
                for (var votes : VOTES) {
                    var draws = RoundService.auditDraws(candidates, votes, seats);
                    assertThat(draws).isNotEmpty();
                    for (var other : new HashSet<>(draws)) {
                        assertThat(other).filteredOn(pair::contains).hasSize(1);
                        assertThat(seats.get(other.get(0)).getCamp()).isNotEqualTo(seats.get(other.get(1)).getCamp());
                        var end = new WorldSolver(2, Map.of(), List.of(first, clue(2, other)));
                        assertThat(end.solvedForEveryone()).isTrue();
                        assertThat(end.auditPairs()).isEmpty();
                    }
                }
            }
        }
    }

    @Test
    void publicRevealsCannotTurnAnAuditIntoTheLastPublicAnswer() {
        var revealed = Map.of(0, Camp.HUMAN);
        var solver = new WorldSolver(2, revealed, List.of());
        var draws = RoundService.auditDraws(solver.auditPairs(), List.of("OUT", "ABSTAIN", "ABSTAIN", "ABSTAIN"), seats(12));
        assertThat(draws).hasSize(6);
        for (var pair : draws) {
            var after = new WorldSolver(2, revealed, List.of(clue(1, pair)));
            assertThat(after.solvedForEveryone()).isFalse();
            assertThat(after.auditPairs()).isEmpty();
        }
        assertThat(new WorldSolver(2, Map.of(0, Camp.HUMAN, 2, Camp.AI), List.of()).auditPairs()).isEmpty();
    }
}
