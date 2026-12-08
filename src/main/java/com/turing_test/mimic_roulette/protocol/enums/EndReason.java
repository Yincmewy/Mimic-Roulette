package com.turing_test.mimic_roulette.protocol.enums;

import com.fasterxml.jackson.annotation.JsonProperty;

public enum EndReason {
    @JsonProperty("all_ai_eliminated") ALL_AI_ELIMINATED,
    @JsonProperty("last_human_standing") LAST_HUMAN_STANDING,
    @JsonProperty("all_human_eliminated") ALL_HUMAN_ELIMINATED
}
