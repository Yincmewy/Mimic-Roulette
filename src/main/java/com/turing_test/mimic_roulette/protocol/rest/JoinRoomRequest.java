package com.turing_test.mimic_roulette.protocol.rest;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** 随机昵称接口签发的结果，由客户端原样提交入座。 */
public record JoinRoomRequest(@NotBlank String nickname, @NotBlank @Size(min = 43, max = 43) String nameProof) {
}
