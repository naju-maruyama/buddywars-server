package com.example.buddywars.websocket;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import com.example.buddywars.deck.ApiException;
import com.example.buddywars.deck.DeckService;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.*;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import static com.example.buddywars.websocket.SocketPeer.*;
import static com.example.buddywars.websocket.LobbyDirectory.Account;

/** ホーム・フレンド画面では通知のみ。操作できるオンライン画面はアカウントごとに1つ。 */
@Component
public class LobbySocket extends TextWebSocketHandler {
    private final Lobby lobby;
    private final Map<String,Link> links = new HashMap<>();
    private final Map<String,Link> active = new HashMap<>();
    private final Map<String,Long> nextAttempt = new HashMap<>();
    private final DeckService decks;
    private final LobbyDirectory directory;
    private final PasswordEncoder passwords;
    private final ObjectMapper json;
    private static final Set<String> LOOKUP = Set.of("INVITE","ACCEPT","JOIN","REFRESH","CREATE");
    private static final Set<String> OBSERVER = Set.of("INVITE","ACCEPT","DECLINE","REFRESH");

    public LobbySocket(LobbyDirectory directory, PasswordEncoder passwords, ObjectMapper json, DeckService decks, MatchWriter writer) {
        this.lobby = new Lobby(writer::submit);
        this.decks = decks;
        this.directory = directory;
        this.passwords = passwords;
        this.json = json;
    }

    private static final class Link extends SocketPeer {
        final String uid;
        final boolean player;
        Lobby.State last;
        long refresh;
        Link(WebSocketSession ws, Account p) {
            super(ws,p.card().name());
            uid = p.id();
            player = ws.getUri() != null && "play=1".equals(ws.getUri().getQuery());
        }
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession ws) {
        if (!authorized(ws)) { close(ws,4401); return; }
        ws.setTextMessageSizeLimit(1536);
        Account p = directory.load(ws.getPrincipal().getName());
        synchronized (this) {
            if (!authorized(ws) || !ws.isOpen()) { close(ws,4401); return; }
            long t = now();
            lobby.tick(t);
            var link = new Link(ws,p);
            links.put(ws.getId(),link);
            lobby.update(p);
            if (link.player) {
                Link old = active.put(p.id(),link);
                if (old != null) {
                    links.remove(old.ws.getId());
                    old.stop(4409);
                }
                lobby.resume(p.id(),t);
            }
            publish(t,null,0,"");
        }
    }

    private void drop(Link link, int code, long t) {
        if (!links.remove(link.ws.getId(),link)) return;
        link.stop(code);
        if (active.remove(link.uid,link)) lobby.pause(link.uid,t);
        if (links.values().stream().noneMatch(l -> l.uid.equals(link.uid))) lobby.connected.remove(link.uid);
    }

    @Override
    public synchronized void afterConnectionClosed(WebSocketSession ws, CloseStatus status) {
        var link = links.get(ws.getId());
        if (link != null) {
            long t = now();
            drop(link,1000,t);
            publish(t,null,0,"");
        }
    }

    @Override
    protected synchronized void handlePongMessage(WebSocketSession ws, PongMessage msg) {
        Link link = links.get(ws.getId());
        if (link != null) link.pong = now();
    }

    @Scheduled(fixedDelay=500)
    public synchronized void tick() {
        long t = now();
        boolean changed = lobby.tick(t);
        nextAttempt.values().removeIf(end -> t >= end);
        for (Link link : List.copyOf(links.values())) {
            if (!authorized(link.ws)) { drop(link,4401,t); changed = true; }
            else if (link.failed || !link.ws.isOpen() || t - link.pong > 25000) {
                drop(link,4410,t);
                changed = true;
            } else if (t - link.ping >= 8000) {
                link.ping = t;
                link.send(new PingMessage());
                link.send(new TextMessage("{\"heartbeat\":true}"));
            }
        }
        if (changed) publish(t,null,0,"");
    }

    record Packet(Lobby.State state, long ack, String error, String notice) {}

    private void push(Link link, long t, long ack, String error) {
        if (!authorized(link.ws)) return;
        var state = lobby.snapshot(link.uid,t,link.player);
        String notice = lobby.notices.getOrDefault(link.uid,"");
        if (ack == 0 && error.isEmpty() && notice.isEmpty() && state.equals(link.last)) return;
        link.last = state;
        try {
            link.send(new TextMessage(json.writeValueAsString(new Packet(state,ack,error,notice))));
        } catch (JsonProcessingException e) { link.failed = true; }
    }

    private void publish(long t, Link caller, long ack, String error) {
        for (Link link : links.values()) push(link,t,link == caller ? ack : 0,link == caller ? error : "");
        lobby.notices.clear();
    }

    // 対象はサーバーが直前の盤面で提示した候補番号。価格・サイズ・カードIDは受け取らない。
    private static MainPhase.Choice placement(JsonNode cmd) {
        if (!cmd.path("handIndex").isInt() || !cmd.path("targetIndex").isInt()
                || !cmd.path("replace").isBoolean() || !cmd.path("soulIndex").isInt()) return null;
        List<Integer> discard = indices(cmd.path("discard"));
        if (discard == null) return null;
        return new MainPhase.Choice(cmd.get("targetIndex").intValue(),cmd.get("replace").booleanValue(),
                cmd.get("soulIndex").intValue(),discard);
    }

    private static SpellPhase.Choice spell(JsonNode cmd) {
        if (!cmd.path("targetIndex").isInt()) return null;
        List<Integer> discard = indices(cmd.path("discard")), recover = indices(cmd.path("recover"));
        if (discard==null || recover==null) return null;
        return new SpellPhase.Choice(cmd.get("targetIndex").intValue(),discard,recover);
    }

    private static List<Integer> indices(JsonNode values) {
        if (!values.isArray() || values.size()>10) return null;
        List<Integer> discard = new ArrayList<>();
        for (JsonNode n : values) {
            if (!n.isInt()) return null;
            discard.add(n.intValue());
        }
        return List.copyOf(discard);
    }

    private static List<String> attackers(JsonNode values) {
        if (!values.isArray() || values.size()>Combat.ZONES.size()) return List.of();
        List<String> slots = new ArrayList<>();
        for (JsonNode n : values) {
            if (!n.isTextual() || !Combat.ZONES.contains(n.textValue())) return List.of();
            slots.add(n.textValue());
        }
        return List.copyOf(slots);
    }

    @Override
    protected void handleTextMessage(WebSocketSession ws, TextMessage message) {
        JsonNode cmd;
        try { cmd = json.readTree(message.getPayload()); }
        catch (JsonProcessingException bad) { close(ws,4400); return; }
        if (cmd == null || !cmd.isObject()) { close(ws,4400); return; }
        String op = cmd.path("op").asText("");
        long ack = cmd.path("seq").asLong(0);
        int phrase = cmd.path("phrase").isInt() ? cmd.path("phrase").intValue() : -1;
        int handIndex = cmd.path("handIndex").isInt() ? cmd.path("handIndex").intValue() : -1;
        if ("ACTIVATE_SET".equals(op) || "RESOLVE_SOUL".equals(op)) {
            JsonNode index=cmd.path("ACTIVATE_SET".equals(op)?"setIndex":"soulIndex");
            handIndex=index.isInt()?index.intValue():-2;
        }
        if("ANSWER".equals(op))handIndex=cmd.path("option").isInt()?cmd.get("option").intValue():-2;
        var rev = cmd.path("rev");
        Boolean tax=cmd.path("payTax").isBoolean() ? cmd.get("payTax").booleanValue() : null;
        Lobby.Action action = new Lobby.Action(
                op, cmd.path("id").asText(""),
                rev.isIntegralNumber() && rev.canConvertToLong() ? rev.longValue() : -1,
                cmd.path("target").asText(""), cmd.path("invitation").asText(""),
                phrase, handIndex, placement(cmd), attackers(cmd.path("attackers")), spell(cmd), tax);
        JsonNode deckValue=cmd.path("deckId");
        long deckId=deckValue.isIntegralNumber() && deckValue.canConvertToLong() ? deckValue.longValue() : 0;
        Link link;
        Lobby.Room candidate = null;
        String secret = cmd.path("password").asText("");
        synchronized (this) {
            link = links.get(ws.getId());
            if (link == null) return;
            long t = now();
            if (!authorized(ws)) { drop(link,4401,t); publish(t,null,0,""); return; }
            if (t - link.window >= 1000) { link.window = t; link.commands = 0; }
            if (++link.commands > 15 || ack <= 0) { drop(link,4429,t); publish(t,null,0,""); return; }
            if (!link.player && (!OBSERVER.contains(op) || (!"REFRESH".equals(op) && lobby.members.containsKey(link.uid)))) {
                push(link,t,ack,"オンライン対戦画面を開いてください。"); return;
            }
            if (secret.length() > 16 || !secret.matches("[a-zA-Z0-9]*")) {
                push(link,t,ack,"パスワードは半角英数字16文字以内です。"); return;
            }
            if (Set.of("JOIN","CREATE").contains(op)) {
                if (t < nextAttempt.getOrDefault(link.uid,0L)) {
                    push(link,t,ack,"1秒待ってから再度お試しください。"); return;
                }
                nextAttempt.put(link.uid,t+1000);
            }
            if ("REFRESH".equals(op)) {
                if (link.refresh > t) { push(link,t,ack,""); return; }
                link.refresh = t+1500;
            }
            if ("READY".equals(op)) {
                Lobby.Room room = lobby.members.get(link.uid);
                if (deckId <= 0 || room == null || room.guest == null || room.playing()
                        || room.match.paused() || room.decks.containsKey(link.uid)
                        || !room.match.current(action.id(),action.rev())) {
                    push(link,t,ack,"入室後にマイデッキを選択し、準備完了を押してください。"); return;
                }
            }
            if ("JOIN".equals(op)) {
                candidate = lobby.codes.get(cmd.path("code").asText(""));
                if (candidate != null && !candidate.open()) candidate = null;
            }
        }

        // DBアクセスとハッシュ照合はロック外。照合中の退出・入れ替わりは act で再確認する。
        String hash = "";
        Account fresh = null;
        DeckService.BattleDeck deck = null;
        try {
            if ("CREATE".equals(op) && !secret.isEmpty()) hash = passwords.encode(secret);
            if (candidate != null && !candidate.hash.isEmpty() && !passwords.matches(secret,candidate.hash))
                candidate = null;
            if ("READY".equals(op)) deck = decks.forBattle(link.seat.key(),deckId);
            if (LOOKUP.contains(op)) fresh = directory.load(link.seat.key());
        } catch (RuntimeException failure) {
            synchronized (this) {
                if (links.get(ws.getId()) == link) push(link,now(),ack,
                        failure instanceof ApiException ex ? ex.getMessage() : "情報を取得できません。もう一度お試しください。");
            }
            return;
        }

        synchronized (this) {
            if (links.get(ws.getId()) != link) return;
            long t = now();
            if (!authorized(ws) || (fresh != null && !link.uid.equals(fresh.id()))) {
                drop(link,4401,t); publish(t,null,0,""); return;
            }
            lobby.tick(t);
            if (fresh != null) lobby.update(fresh);
            boolean before = lobby.members.containsKey(link.uid);
            String error = lobby.act(lobby.connected.get(link.uid),action,candidate,hash,t,deck);
            if (!before && !active.containsKey(link.uid) && lobby.members.containsKey(link.uid)) lobby.pause(link.uid,t);
            publish(t,link,ack,error);
        }
    }
}
