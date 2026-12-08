package com.turing_test.mimic_roulette.protocol.enums;

import com.fasterxml.jackson.annotation.JsonProperty;

public enum ItemType {
    /** 窥视镜 */
    @JsonProperty("peek") PEEK,
    /** 暗手调包 */
    @JsonProperty("swap") SWAP,
    /** 烈酒加倍 */
    @JsonProperty("double") DOUBLE,
    /** 禁酒手铐 */
    @JsonProperty("handcuff") HANDCUFF
}
