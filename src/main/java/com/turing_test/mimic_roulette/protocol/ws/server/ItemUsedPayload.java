package com.turing_test.mimic_roulette.protocol.ws.server;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.turing_test.mimic_roulette.protocol.enums.ItemType;

/**
 * 道具使用公告，不含窥视结果与调包位置
 *
 * @param targetSeat 仅 handcuff 携带
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ItemUsedPayload(int actorSeat, ItemType itemType, Integer targetSeat) {
}
