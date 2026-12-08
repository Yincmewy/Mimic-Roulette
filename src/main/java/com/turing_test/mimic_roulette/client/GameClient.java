package com.turing_test.mimic_roulette.client;

import com.turing_test.mimic_roulette.model.ClientIdentity;
import com.turing_test.mimic_roulette.protocol.ws.ServerMessage;
import org.springframework.web.socket.CloseStatus;

/**
 * 游戏客户端抽象：真人（WebSocket）与 AI Agent 统一接口，状态机不区分二者
 */
public interface GameClient {

    ClientIdentity identity();

    /** 投递一条服务端消息，实现不得阻塞调用方 */
    void deliver(ServerMessage<?> message);

    /** 主动断开（顶号、房间解散），AI 客户端无需实现 */
    default void close(CloseStatus status) {
    }
}
