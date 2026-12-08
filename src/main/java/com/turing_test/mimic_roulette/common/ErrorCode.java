package com.turing_test.mimic_roulette.common;

import lombok.Getter;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;

/**
 * 错误码，见《接口协议》第 8 节。httpStatus 仅对 REST 生效，WS 只使用 name()
 */
@Getter
@RequiredArgsConstructor
public enum ErrorCode {

    BAD_REQUEST(HttpStatus.BAD_REQUEST, "请求参数错误"),
    ROOM_NOT_FOUND(HttpStatus.NOT_FOUND, "房间不存在"),
    ROOM_FULL(HttpStatus.CONFLICT, "房间已满"),
    GAME_ALREADY_STARTED(HttpStatus.CONFLICT, "游戏已开始"),
    NICKNAME_TAKEN(HttpStatus.CONFLICT, "昵称已被占用"),
    INVALID_TOKEN(HttpStatus.UNAUTHORIZED, "身份无效"),
    FORBIDDEN(HttpStatus.FORBIDDEN, "无权操作"),
    INVALID_STATE(HttpStatus.CONFLICT, "当前阶段不允许该操作"),
    NOT_YOUR_TURN(HttpStatus.CONFLICT, "还没轮到你"),
    ITEM_NOT_OWNED(HttpStatus.CONFLICT, "没有该道具"),
    INVALID_TARGET(HttpStatus.BAD_REQUEST, "目标非法"),
    ALREADY_DOUBLED(HttpStatus.CONFLICT, "这杯已经加倍了"),
    ACCUSE_USED(HttpStatus.CONFLICT, "拍桌机会已用完"),
    ACCUSE_BUSY(HttpStatus.CONFLICT, "已有人在拍桌"),
    RATE_LIMITED(HttpStatus.TOO_MANY_REQUESTS, "说话太快了"),
    INVALID_CONFIG(HttpStatus.BAD_REQUEST, "房间配置非法"),
    INTERNAL_ERROR(HttpStatus.INTERNAL_SERVER_ERROR, "服务器开小差了");

    private final HttpStatus status;
    private final String message;
}
