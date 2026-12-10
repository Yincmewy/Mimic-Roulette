package com.turing_test.mimic_roulette.controller;

import com.turing_test.mimic_roulette.config.MimicProperties;
import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.protocol.enums.GameState;
import com.turing_test.mimic_roulette.protocol.rest.ApiResponse;
import com.turing_test.mimic_roulette.protocol.rest.CreateRoomRequest;
import com.turing_test.mimic_roulette.protocol.rest.CreateRoomResponse;
import com.turing_test.mimic_roulette.protocol.rest.JoinRoomRequest;
import com.turing_test.mimic_roulette.protocol.rest.JoinRoomResponse;
import com.turing_test.mimic_roulette.protocol.rest.RoomInfoResponse;
import com.turing_test.mimic_roulette.service.RoomManager;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 房间 REST 接口，见《接口协议》第 2 节
 */
@RestController
@RequestMapping("/api/rooms")
@RequiredArgsConstructor
public class RoomController {

    private final RoomManager roomManager;
    private final MimicProperties properties;

    /** 创建房间（大屏调用） */
    @PostMapping
    public ApiResponse<CreateRoomResponse> createRoom(@Valid @RequestBody CreateRoomRequest request) {
        Room room = roomManager.createRoom(request.aiCount());
        String joinUrl = properties.joinBaseUrl() + "/" + room.getRoomId();
        return ApiResponse.success(new CreateRoomResponse(room.getRoomId(), room.getScreenKey(), joinUrl));
    }

    /** 查询房间（扫码落地页调用） */
    @GetMapping("/{roomId}")
    public ApiResponse<RoomInfoResponse> getRoom(@PathVariable String roomId) {
        Room room = roomManager.getRoom(roomId);
        synchronized (room) {
            int slots = room.humanSlots();
            int joined = room.humanJoined();
            boolean joinable = room.getState() == GameState.LOBBY && joined < slots;
            return ApiResponse.success(new RoomInfoResponse(roomId, room.getState(), slots, joined, joinable));
        }
    }

    @PostMapping("/{roomId}/nicknames/random")
    public ApiResponse<JoinRoomRequest> randomNickname(@PathVariable String roomId) {
        return ApiResponse.success(roomManager.suggestNickname(roomId));
    }

    /** 入座 */
    @PostMapping("/{roomId}/join")
    public ApiResponse<JoinRoomResponse> join(@PathVariable String roomId, @Valid @RequestBody JoinRoomRequest request) {
        return ApiResponse.success(roomManager.join(roomId, request));
    }
}
