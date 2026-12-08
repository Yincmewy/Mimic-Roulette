package com.turing_test.mimic_roulette.protocol.rest;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.turing_test.mimic_roulette.common.ErrorCode;

/**
 * REST 统一响应外层
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ApiResponse<T>(boolean ok, T data, ErrorBody error) {

    public record ErrorBody(String code, String message) {
    }

    public static <T> ApiResponse<T> success(T data) {
        return new ApiResponse<>(true, data, null);
    }

    public static <T> ApiResponse<T> fail(ErrorCode code, String message) {
        return new ApiResponse<>(false, null, new ErrorBody(code.name(), message));
    }
}
