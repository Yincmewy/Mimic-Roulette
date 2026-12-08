package com.turing_test.mimic_roulette.protocol.enums;

import com.fasterxml.jackson.annotation.JsonProperty;

public enum Camp {
    @JsonProperty("human") HUMAN,
    @JsonProperty("ai") AI
}
