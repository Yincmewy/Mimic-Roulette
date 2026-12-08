package com.turing_test.mimic_roulette;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

@SpringBootApplication
@ConfigurationPropertiesScan
public class MimicRouletteApplication {

    public static void main(String[] args) {
        SpringApplication.run(MimicRouletteApplication.class, args);
    }

}
