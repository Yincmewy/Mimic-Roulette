package com.turing_test.mimic_roulette.client;

import com.turing_test.mimic_roulette.model.ClientIdentity;
import org.springframework.stereotype.Component;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 在线客户端登记表：roomId -> token -> client
 */
@Component
public class ClientRegistry {

    private final Map<String, Map<String, GameClient>> clients = new ConcurrentHashMap<>();

    /** 登记客户端，返回被顶替的旧连接 */
    public Optional<GameClient> register(GameClient client) {
        ClientIdentity identity = client.identity();
        return Optional.ofNullable(clients
                .computeIfAbsent(identity.roomId(), key -> new ConcurrentHashMap<>())
                .put(identity.token(), client));
    }

    /** 注销客户端；仅当登记的仍是该实例时才移除，避免误删顶号后的新连接 */
    public boolean unregister(GameClient client) {
        ClientIdentity identity = client.identity();
        Map<String, GameClient> room = clients.get(identity.roomId());
        return room != null && room.remove(identity.token(), client);
    }

    public Collection<GameClient> clientsOf(String roomId) {
        Map<String, GameClient> room = clients.get(roomId);
        return room == null ? List.of() : room.values();
    }

    public Optional<GameClient> find(String roomId, String token) {
        return Optional.ofNullable(clients.getOrDefault(roomId, Map.of()).get(token));
    }

    public void removeRoom(String roomId) {
        clients.remove(roomId);
    }
}
