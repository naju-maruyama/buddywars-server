package com.example.buddywars.websocket;

import com.example.buddywars.profile.ProfileService;
import static com.example.buddywars.websocket.SocketPeer.*;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.security.SecureRandom;
import java.util.*;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.*;
import org.springframework.web.socket.handler.TextWebSocketHandler;

/** 試験用の2人組をメモリで管理する。状態変更を直列化し、送信は接続ごとに別のキューで処理。 */
@Component
public class ProbeSocket extends TextWebSocketHandler {
    private final Map<String,SocketPeer> online = new HashMap<>();
    private final Map<String,ProbeRoom> membership = new HashMap<>();
    private final Map<String,ProbeRoom> rooms = new HashMap<>();
    private final SecureRandom random = new SecureRandom();
    private final ObjectMapper mapper;
    private final ProfileService profiles;

    public ProbeSocket(ObjectMapper mapper, ProfileService profiles) {
        this.mapper = mapper;
        this.profiles = profiles;
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession ws) {
        if (!authorized(ws)) { close(ws, 4401); return; }
        ws.setTextMessageSizeLimit(1024);
        String key = ws.getPrincipal().getName();
        String name = profiles.me(key).profile().playerName();
        synchronized (this) {
            if (!authorized(ws) || !ws.isOpen()) { close(ws, 4401); return; }
            long time = now();
            SocketPeer p = new SocketPeer(ws, name);
            SocketPeer old = online.put(key, p);
            if (old != null) old.stop(4409);
            ProbeRoom room = membership.get(key);
            if (room == null) state(p, time, "");
            else if (room.expired(time)) dissolve(room, "再接続期限が切れたため試験を終了しました。", time);
            else {
                room.tick(time);
                room.resume(key, time);
                broadcast(room, time);
            }
        }
    }

    private SocketPeer current(WebSocketSession ws) {
        if (ws.getPrincipal() == null) return null;
        SocketPeer p = online.get(ws.getPrincipal().getName());
        return p != null && p.ws.getId().equals(ws.getId()) ? p : null;
    }

    @Override
    protected synchronized void handlePongMessage(WebSocketSession ws, PongMessage message) {
        SocketPeer p = current(ws);
        if (p != null) p.pong = now();
    }

    @Override
    public synchronized void afterConnectionClosed(WebSocketSession ws, CloseStatus status) {
        SocketPeer p = current(ws);
        if (p != null) disconnect(p, 1000, now());
    }

    private void disconnect(SocketPeer p, int code, long time) {
        String key = p.seat.key();
        if (!online.remove(key, p)) return;
        p.stop(code);
        ProbeRoom room = membership.get(key);
        if (room != null) {
            room.tick(time);
            room.disconnect(key, time);
            broadcast(room, time);
        }
    }

    private record Snapshot(String name, ProbeRoom.View room, String notice) {}

    private void state(SocketPeer p, long time, String notice) {
        if (p == null || !authorized(p.ws)) return;
        ProbeRoom room = membership.get(p.seat.key());
        var view = room == null ? null : room.view(p.seat.key(), time);
        try {
            p.send(new TextMessage(mapper.writeValueAsString(new Snapshot(p.seat.name(), view, notice))));
        } catch (JsonProcessingException e) { p.failed = true; }
    }

    private void broadcast(ProbeRoom room, long time) {
        state(online.get(room.a.key()), time, "");
        if (room.b != null) state(online.get(room.b.key()), time, "");
    }

    private void dissolve(ProbeRoom room, String message, long time) {
        rooms.remove(room.code());
        membership.remove(room.a.key());
        if (room.b != null) membership.remove(room.b.key());
        state(online.get(room.a.key()), time, message);
        if (room.b != null) state(online.get(room.b.key()), time, message);
    }

    @Scheduled(fixedDelay = 500)
    public synchronized void checkConnections() {
        long time = now();
        for (SocketPeer p : List.copyOf(online.values())) {
            if (!authorized(p.ws)) disconnect(p, 4401, time);
            else if (p.failed || !p.ws.isOpen() || time - p.pong > 25_000) disconnect(p, 4410, time);
            else if (time - p.ping >= 8_000) {
                p.ping = time;
                p.send(new PingMessage());
                p.send(new TextMessage("{\"heartbeat\":true}"));
            }
        }
        for (ProbeRoom room : List.copyOf(rooms.values())) {
            if (room.expired(time)) dissolve(room, "再接続期限が切れたため試験を終了しました。", time);
            else if (room.tick(time)) broadcast(room, time);
        }
    }

    @Override
    protected synchronized void handleTextMessage(WebSocketSession ws, TextMessage message) {
        SocketPeer p = current(ws);
        if (p == null) return;
        long time = now();
        if (!authorized(ws)) { disconnect(p, 4401, time); return; }
        if (time - p.window >= 1000) { p.window = time; p.commands = 0; }
        if (++p.commands > 15) { disconnect(p, 4429, time); return; }

        com.fasterxml.jackson.databind.JsonNode cmd;
        try { cmd = mapper.readTree(message.getPayload()); }
        catch (JsonProcessingException bad) { state(p, time, "操作を読み取れません。"); return; }
        String op = cmd.path("op").asText("");
        String key = p.seat.key();
        ProbeRoom room = membership.get(key);
        if (room == null) {
            if ("CREATE".equals(op) && rooms.size() < 1000) {
                String code;
                do { code = String.format(Locale.ROOT, "%06d", random.nextInt(1_000_000)); }
                while (rooms.containsKey(code));
                room = new ProbeRoom(code, p.seat);
                rooms.put(code, room);
            } else if ("JOIN".equals(op) && time >= p.joinAfter) {
                p.joinAfter = time + 1000;
                room = rooms.get(cmd.path("code").asText(""));
                if (room == null || !room.join(p.seat)) {
                    state(p, time, "参加できません。6桁の番号と相手の接続状態を確認してください。");
                    return;
                }
            } else { state(p, time, "少し待ってからもう一度お試しください。"); return; }
            membership.put(key, room);
            broadcast(room, time);
            return;
        }

        if (room.expired(time)) { dissolve(room, "再接続期限が切れました。", time); return; }
        if (room.tick(time)) { broadcast(room, time); return; }
        String id = cmd.path("id").asText("");
        long rev = cmd.path("revision").asLong(-1);
        if ("LEAVE".equals(op) && room.current(id, rev)) {
            dissolve(room, "退出により通信テストを終了しました。", time);
        } else if (room.play(key, op, id, rev, time)) {
            broadcast(room, time);
        } else {
            state(p, time, "操作は反映されませんでした。最新の状態を表示しています。");
        }
    }
}
