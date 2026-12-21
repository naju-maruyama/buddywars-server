package com.example.buddywars.websocket;

import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.util.concurrent.*;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.web.socket.*;

/** 共通の認証確認・接続別の送信キュー。 */
class SocketPeer {
    static final long START = System.nanoTime();
    static long now() { return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - START); }

    static boolean authorized(WebSocketSession ws) {
        try {
            HttpSession http = (HttpSession) ws.getAttributes().get("http");
            if (http == null || !http.getId().equals(ws.getAttributes().get("sessionId"))) return false;
            Object context = http.getAttribute(HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY);
            return context instanceof SecurityContext sc && sc.getAuthentication() != null
                    && sc.getAuthentication().isAuthenticated() && ws.getPrincipal() != null
                    && ws.getPrincipal().getName().equals(sc.getAuthentication().getName());
        } catch (IllegalStateException invalidated) {
            return false;
        }
    }

    static void close(WebSocketSession ws, int code) {
        try { ws.close(new CloseStatus(code)); }
        catch (IOException | IllegalStateException ignored) { /* すでに切断済み */ }
    }

    final ProbeRoom.Seat seat;
    final WebSocketSession ws;
    final ThreadPoolExecutor writer = new ThreadPoolExecutor(0, 1, 15, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(32), task -> {
                Thread t = new Thread(task, "bw-ws-write");
                t.setDaemon(true);
                return t;
            });
    long pong = now(), ping = pong, window = pong, joinAfter;
    int commands;
    volatile boolean failed;

    SocketPeer(WebSocketSession ws, String name) {
        this.ws = ws;
        seat = new ProbeRoom.Seat(ws.getPrincipal().getName(), name);
    }

    void send(WebSocketMessage<?> message) {
        try {
            writer.execute(() -> {
                if (failed || !ws.isOpen()) return;
                try { ws.sendMessage(message); }
                catch (Exception e) { failed = true; }
            });
        } catch (RejectedExecutionException full) { failed = true; }
    }

    void stop(int code) {
        failed = true;
        writer.getQueue().clear();
        if (!writer.isShutdown()) {
            writer.execute(() -> close(ws, code));
            writer.shutdown();
        }
    }
}
