package com.turing_test.mimic_roulette.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("mimic.models")
public record ModelProperties(Provider decision, Provider narrator) {
    public record Provider(String baseUrl, String model, String apiKey) {
        public boolean configured() {
            return baseUrl != null && !baseUrl.isBlank() && apiKey != null && !apiKey.isBlank();
        }
        @Override public String toString() { return model; }
    }
}
