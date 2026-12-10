package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.protocol.enums.Camp;
import com.turing_test.mimic_roulette.protocol.ws.Audit;
import org.junit.jupiter.api.Test;

import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;

class WorldSolverTests {
    private static Audit.Result clue(List<Integer> pair, int world) {
        int mask = (1 << pair.get(0)) | (1 << pair.get(1));
        return new Audit.Result(1, 1, null, List.of(), pair, Integer.bitCount(world & mask));
    }

    @Test
    void everyLineupAndFirstPairCanBeSolvedAfterRepeatedOrMissingVotes() {
        for (int world = 0; world < 16; world++) {
            if (Integer.bitCount(world) != 2) continue;
            for (int a = 0; a < 4; a++) for (int b = a+1; b < 4; b++) {
                var first = clue(List.of(a,b), world);
                var solver = new WorldSolver(2, Map.of(), List.of(first));
                if (first.aiCount() != 1) {
                    assertThat(solver.solvedForEveryone()).isTrue();
                    continue;
                }
                Camp role = (world & (1<<a)) != 0 ? Camp.AI : Camp.HUMAN;
                var view = solver.perspective(a, role);
                assertThat(view.exposedTo()).containsExactly(b);
                assertThat(role == Camp.AI ? view.confirmedHuman() : view.confirmedAi()).containsExactly(b);
                for (int pattern = 0; pattern < 81; pattern++) {
                    List<String> votes = new ArrayList<>();
                    int bits = pattern;
                    for (int i = 0; i < 4; i++, bits /= 3) votes.add(List.of("TRUST","DOUBT","ABSTAIN").get(bits % 3));
                    var second = clue(solver.selectPair(votes), world);
                    assertThat(new WorldSolver(2, Map.of(), List.of(first, second)).solvedForEveryone()).isTrue();
                }
            }
        }
    }
}
