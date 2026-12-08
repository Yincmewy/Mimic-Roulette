package com.turing_test.mimic_roulette.ws.router;

import com.turing_test.mimic_roulette.model.ClientIdentity;

/**
 * 单个事件的处理函数，校验失败抛 BizException
 */
@FunctionalInterface
public interface EventHandler<T> {

    void handle(ClientIdentity who, T payload);
}
