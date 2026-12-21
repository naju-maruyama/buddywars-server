package com.example.buddywars.websocket;

import com.example.buddywars.deck.DeckService.BattleDeck;
import java.security.SecureRandom;
import java.util.*;

/** 盤面はサーバーだけで保持する。WebSocketには閲覧者用のViewのみを渡す。 */
final class Opening {
    record Piece(String id, boolean secret) {}
    record Field(String world, Piece buddy, int life, int gauge, int handCount, int deckCount,
                 int size, Map<String,MainPhase.PublicMonster> monsters, Piece item, List<Piece> drop) {}
    enum Phase {
        START("スタート"), MAIN("メイン"), ATTACK("アタック"), FINAL("ファイナル"), END("エンド");
        final String label;
        Phase(String label) { this.label = label; }
    }
    record View(String first, Field self, Field opponent, List<Piece> hand,
                String active, int turn, Phase phase, boolean charged, boolean canCharge,
                String winner, List<String> log, Map<Integer,MainPhase.Plan> plays, Combat.View combat) {}

    static final class Side {
        final String world;
        Piece buddy, item;
        final Map<String,MainPhase.Monster> monsters = new HashMap<>();
        final List<Piece> drop = new ArrayList<>();
        final Map<String,Integer> strikes = new HashMap<>();
        final Set<String> rested = new LinkedHashSet<>();
        int life = 10;
        final List<Piece> hand;
        final Deque<Piece> pile;
        int gauge = 2;
        Side(String world, Piece buddy, List<Piece> shuffled) {
            this.world = world;
            this.buddy = buddy;
            hand = new ArrayList<>(shuffled.subList(0,6));
            pile = new ArrayDeque<>(shuffled.subList(6,shuffled.size()));
        }
        Field field(MainPhase rules) {
            return new Field(world,buddy,life,gauge,hand.size(),pile.size(),rules.total(this),
                    rules.publicField(this),item,List.copyOf(drop));
        }
    }
    private final Side a, b;
    private final MainPhase rules;
    private final Combat combat;
    private final String first;
    private final Deque<String> history = new ArrayDeque<>();
    private String active, winner;
    private int turn = 1;
    private Phase phase = Phase.START;
    private boolean charged;
    // 接続の版番号とは別に、対戦開始と各操作の成功時だけ進める。
    private long version = 1;

    Opening(BattleDeck host, BattleDeck guest, SecureRandom random, MainPhase rules) {
        this.rules = rules;
        combat = new Combat(rules,this::log);
        first = random.nextBoolean() ? "A" : "B";
        a = deal(host, random);
        b = deal(guest, random);
        active = first;
        log("対戦開始・初期手札6枚");
    }

    private static Side deal(BattleDeck deck, SecureRandom random) {
        List<Piece> cards = new ArrayList<>(50);
        Piece buddy = null;
        for (var entry : deck.cards()) {
            for (int i = 0; i < entry.count(); i++) {
                Piece card = new Piece(entry.id(), i < entry.secretCount());
                // 1枚目がSEC優先。バディは山札から取り出し、ゲージは数値のみ。
                if (i == 0 && deck.buddy().equals(entry.id())) buddy = card;
                else cards.add(card);
            }
        }
        if (buddy == null || cards.size() != 49) throw new IllegalArgumentException("Invalid deck");
        Collections.shuffle(cards, random);
        return new Side(deck.world(),buddy,cards);
    }

    long version() { return version; }
    String phaseName() { return winner == null ? phase.name() : "FINISHED"; }
    private Side player() { return "A".equals(active) ? a : b; }
    private boolean canCharge() {
        return winner == null && phase == Phase.START && !charged
                && !(turn == 1 && active.equals(first)) && !player().hand.isEmpty();
    }
    private void log(String message) {
        if (history.size() == 20) history.removeFirst();
        history.addLast((active.equals(first) ? "先攻" : "後攻") + turn + "T　" + message);
    }

    // ドローはターン交代とチャージにのみ付随する。引いたカード名は共有ログに含めない。
    private void draw() {
        Side side = player();
        side.hand.add(side.pile.removeFirst());
        checkDeck();
    }

    private void checkDeck() {
        if (player().pile.isEmpty()) {
            winner = "A".equals(active) ? "B" : "A";
            log("山札が0枚になり対戦終了");
        }
    }

    boolean tick(long now) {
        if (!combat.expire(player(),now)) return false;
        version++;
        return true;
    }
    void pause(long now) { tick(now); combat.pause(now); }
    void resume(long now) { combat.resume(now); }

    private boolean firstTurn() { return turn==1 && active.equals(first); }
    String fight(boolean host, String op, List<String> sources, String target, long now) {
        if (winner!=null || phase!=Phase.ATTACK) return "アタックフェイズに操作してください。";
        boolean mine = host == "A".equals(active);
        if (combat.waiting()) {
            if (mine || !"RETALIATE".equals(op) || !combat.reply(player(),target))
                return "防御側が反撃対象を選択中です。";
        } else {
            if (!mine || !"ATTACK".equals(op)) return "今は攻撃できません。";
            Side defender = host ? b : a;
            String error = combat.attack(player(),defender,firstTurn(),sources,target,now);
            if (!error.isEmpty()) return error;
            if (defender.life==0) {
                winner = active;
                log("相手のライフが0になり対戦終了");
            }
        }
        version++;
        return "";
    }

    String play(boolean host, String op, int handIndex, MainPhase.Choice choice) {
        if (combat.waiting()) return "防御側が反撃対象を選択中です。";
        if (winner != null) return "対戦は終了しています。";
        if (host != "A".equals(active)) return "相手のターンです。";
        switch (op) {
            case "NEXT_PHASE" -> {
                if (phase == Phase.END) return "ターンを交代してください。";
                phase = Phase.values()[phase.ordinal()+1];
                log(phase.label + "フェイズ");
            }
            case "SKIP_TO_END" -> {
                if (phase == Phase.END || phase == Phase.FINAL) return "通常のフェイズ進行を使用してください。";
                phase = Phase.END;
                log("エンドフェイズへスキップ");
            }
            case "END_TURN" -> {
                if (phase != Phase.END) return "エンドフェイズで交代してください。";
                active = "A".equals(active) ? "B" : "A";
                if (active.equals(first)) turn++;
                combat.startTurn(player());
                charged = false;
                phase = Phase.START;
                log("ターン開始・1枚ドロー");
                draw();
            }
            case "CALL", "CALL_BUDDY", "EQUIP" -> {
                if (phase != Phase.MAIN) return "自分のメインフェイズに操作してください。";
                String error = rules.place(player(),op,handIndex,choice,this::log);
                if (!error.isEmpty()) return error;
                checkDeck();
            }
            case "CHARGE_DRAW" -> {
                if (!canCharge()) return "現在はチャージ＆ドローできません。";
                Side side = player();
                if (handIndex < 0 || handIndex >= side.hand.size()) return "手札を選び直してください。";
                side.hand.remove(handIndex);
                side.gauge++;
                charged = true;
                log("チャージ＆ドロー・ゲージ＋1");
                draw();
            }
            default -> { return "現在その操作はできません。"; }
        }
        version++;
        return "";
    }

    View view(boolean host) { return view(host,0); }
    View view(boolean host, long now) {
        Side self = host ? a : b;
        boolean main = winner == null && self == player() && phase == Phase.MAIN;
        return new View(first,self.field(rules),(host ? b : a).field(rules),List.copyOf(self.hand),
                active,turn,phase,charged,host == "A".equals(active) && canCharge(),winner,List.copyOf(history),
                main ? rules.plans(self) : Map.of(),
                combat.view(self,host ? b : a,winner==null && self==player() && phase==Phase.ATTACK,firstTurn(),now));
    }
}
