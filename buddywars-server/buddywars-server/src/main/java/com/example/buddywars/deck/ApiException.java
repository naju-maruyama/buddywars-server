package com.example.buddywars.deck;

import org.springframework.http.HttpStatus;

/** 画面に見せるメッセージ付きのエラー。ApiExceptionHandler が {"message": ...} のJSONにして返す。 */
public class ApiException extends RuntimeException {

    private final HttpStatus status;

    public ApiException(HttpStatus status, String message) {
        super(message);
        this.status = status;
    }

    public HttpStatus getStatus() {
        return status;
    }
}
