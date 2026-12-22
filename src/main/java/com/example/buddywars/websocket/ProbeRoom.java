package com.example.buddywars.websocket;

import java.util.UUID;

/** Phase 1 の通信試験。時刻はサーバーの単調時計（ミリ秒）。戦績・カードは扱わない。 */
final class ProbeRoom {
    static final long CHOICE_MS = 30_000, GRACE_MS = 120_000;
    record Seat(String key, String name) {}
    record View(String code, String id, long revision, String seat, String partner,
                String phase, boolean mine, String actor, long choiceMs, long graceMs,
                int resolved, String result) {}

    private final String code;
    private final String id = UUID.randomUUID().toString();
    final Seat a;
    Seat b;
    private long revision = 1, choiceUntil, frozenChoice, aDue, bDue;
    private boolean aAttacks = true;
    private int resolved;
    private String result = "";

    ProbeRoom(String code, Seat creator) {
        this.code = code;
        a = creator;
    }

    String code() { return code; }
    boolean paused() { return aDue != 0 || bDue != 0; }
    boolean expired(long now) {
        return (aDue != 0 && now >= aDue) || (bDue != 0 && now >= bDue);
    }

    // 同じ時刻に両方が期限切れなら一方だけを敗者にしない。
    String expiredSeat(long now) {
        if (!expired(now) || aDue==bDue) return "";
        return bDue==0 || aDue!=0 && aDue<bDue ? "A" : "B";
    }

    boolean join(Seat player) {
        if (b != null || paused() || a.key().equals(player.key())) return false;
        b = player;
        revision++;
        return true;
    }

    void disconnect(String key, long now) {
        if (!paused() && choiceUntil != 0) {
            frozenChoice = Math.max(0, choiceUntil - now);
            choiceUntil = 0;
        }
        if (a.key().equals(key)) {
            if(aDue!=0)return;
            aDue = now + GRACE_MS;
        } else {
            if(bDue!=0)return;
            bDue = now + GRACE_MS;
        }
        revision++;
    }

    void resume(String key, long now) {
        if (a.key().equals(key)) aDue = 0;
        else bDue = 0;
        if (!paused() && frozenChoice > 0) {
            choiceUntil = now + frozenChoice;
            frozenChoice = 0;
        }
        revision++;
    }

    boolean tick(long now) {
        if (choiceUntil == 0 || now < choiceUntil) return false;
        finish("30秒経過のため対抗なし");
        return true;
    }

    private void finish(String message) {
        result = message;
        resolved++;
        choiceUntil = 0;
        aAttacks = !aAttacks;
        revision++;
    }

    private boolean actorIsA() {
        return choiceUntil == 0 ? aAttacks : !aAttacks;
    }

    boolean current(String match, long version) {
        return id.equals(match) && version == revision;
    }

    boolean play(String key, String action, String match, long version, long now) {
        tick(now);
        if (b == null || paused() || !current(match, version)
                || !(actorIsA() ? a : b).key().equals(key)) return false;
        if (choiceUntil == 0) {
            if ("ATTACK".equals(action)) {
                choiceUntil = now + CHOICE_MS;
                revision++;
            } else if ("DIRECT".equals(action)) {
                finish("対抗できないため確認をスキップ");
            } else return false;
        } else {
            if ("COUNTER".equals(action)) finish("対抗成立");
            else if ("PASS".equals(action)) finish("対抗を見送り");
            else return false;
        }
        return true;
    }

    View view(String key, long now) {
        boolean first = a.key().equals(key);
        Seat other = first ? b : a;
        long due = aDue == 0 ? bDue : bDue == 0 ? aDue : Math.min(aDue, bDue);
        String phase = paused() ? "PAUSED" : b == null ? "WAIT" : choiceUntil != 0 ? "CHOICE" : "READY";
        boolean active = b != null && !paused();
        return new View(code, id, revision, first ? "A" : "B", other == null ? "" : other.name(),
                phase, active && first == actorIsA(), active ? (actorIsA() ? "A" : "B") : "",
                paused() ? frozenChoice : Math.max(0, choiceUntil - now), Math.max(0, due - now),
                resolved, result);
    }
}
