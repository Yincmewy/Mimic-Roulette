package com.turing_test.mimic_roulette.common;

import lombok.Getter;

/**
 * 业务异常，REST 由 GlobalExceptionHandler 转换，WS 由 GameWebSocketHandler 转换为 error 事件
 */
@Getter
public class BizException extends RuntimeException {

    private final ErrorCode code;

    public BizException(ErrorCode code) {
        this(code, code.getMessage());
    }

    public BizException(ErrorCode code, String message) {
        super(message);
        this.code = code;
    }
}
