package com.turing_test.mimic_roulette.service;

import com.turing_test.mimic_roulette.common.BizException;
import com.turing_test.mimic_roulette.common.ErrorCode;
import com.turing_test.mimic_roulette.model.Room;
import com.turing_test.mimic_roulette.protocol.rest.JoinRoomRequest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

import javax.crypto.KeyGenerator;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.List;
import java.util.concurrent.ThreadLocalRandom;

@Component
public class NicknameGenerator {
    private static final String HMAC = "HmacSHA256";
    private final Words words;
    private final SecretKey key;

    private record Words(List<String> adjectiveList, List<String> nounList, List<String> verbList) {}

    public NicknameGenerator(JsonMapper json) throws IOException, GeneralSecurityException {
        try (InputStream data = new ClassPathResource("static/assets/nickname-words.json").getInputStream()) {
            words = json.readValue(data, Words.class);
        }
        key = KeyGenerator.getInstance(HMAC).generateKey();
    }

    public String draw(Room room) {
        String name;
        do {
            name = pick(words.adjectiveList()) + pick(words.nounList()) + pick(words.verbList());
        } while (isTaken(room, name));
        return name;
    }

    public JoinRoomRequest suggest(Room room) {
        String name = draw(room);
        return new JoinRoomRequest(name, proofFor(room, name));
    }

    public void verify(Room room, String name, String proof) {
        if (name == null || proof == null || !MessageDigest.isEqual(
                proofFor(room, name).getBytes(StandardCharsets.UTF_8), proof.getBytes(StandardCharsets.UTF_8))) {
            throw new BizException(ErrorCode.BAD_REQUEST, "请选择本房间生成的随机昵称");
        }
        if (isTaken(room, name)) {
            throw new BizException(ErrorCode.NICKNAME_TAKEN, "这个昵称已入座，请再生成一个");
        }
    }

    private String proofFor(Room room, String name) {
        try {
            Mac mac = Mac.getInstance(HMAC);
            mac.init(key);
            // 同一个四位房间号可重复使用，screenKey 在每次建房时重新生成。
            mac.update(room.getScreenKey().getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(mac.doFinal(name.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String pick(List<String> words) {
        return words.get(ThreadLocalRandom.current().nextInt(words.size()));
    }

    private static boolean isTaken(Room room, String name) {
        return room.getAiNicknames().contains(name)
                || room.getSeats().stream().anyMatch(seat -> seat.getNickname().equals(name));
    }
}
