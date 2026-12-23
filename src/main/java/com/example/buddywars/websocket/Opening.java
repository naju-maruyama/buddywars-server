package com.example.buddywars.websocket;

import com.example.buddywars.deck.DeckService.BattleDeck;
import java.security.SecureRandom;
import java.util.*;

/** 盤面はサーバーだけで保持する。WebSocketには閲覧者用のViewのみを渡す。 */
final class Opening {
    record Piece(String id, boolean secret) {}
    record Field(String world, Piece buddy, int life, int gauge, int handCount, int deckCount,
                 int size, Map<String,MainPhase.PublicMonster> monsters, Piece item, List<Piece> drop, Set<String> cannotAttack,
                 List<SpecialCards.Visible> sets, int revealing, SpecialCards.Finish finish, Mod itemMod, boolean buddyUsed) {}
    enum Phase {
        START("スタート"), MAIN("メイン"), ATTACK("アタック"), FINAL("ファイナル"), END("エンド");
        final String label;
        Phase(String label) { this.label = label; }
    }
    record View(String first, Field self, Field opponent, List<Piece> hand,
                String active, int turn, Phase phase, boolean charged, boolean canCharge,
                String winner, List<String> log, Map<Integer,MainPhase.Plan> plays, Map<Integer,SpellPhase.Plan> spells, Combat.View combat,
                Map<Integer,SpecialCards.Plan> specials, Map<Integer,SpecialCards.Activation> activations,
                List<SpecialCards.SoulOption> soulOptions, boolean chessWin, Decisions.View decision, List<String> activeSlots, Decisions.DuelResult duelResult) {}

    record Mod(int power,int defense,boolean retaliation) {
        Mod plus(Mod m) { return new Mod(power+m.power,defense+m.defense,retaliation || m.retaliation); }
    }
    static final class Side {
        final Map<Piece,Mod> turnMods=new IdentityHashMap<>(), battleMods=new IdentityHashMap<>();
        final Set<Piece> returns=Collections.newSetFromMap(new IdentityHashMap<>());
        final Set<Piece> expires=Collections.newSetFromMap(new IdentityHashMap<>());
        final Map<Piece,Set<Integer>> copyUses=new IdentityHashMap<>();
        final Map<String,Set<Integer>> idUses=new HashMap<>();
        Piece at(String k) { return "item".equals(k)?item:monsters.containsKey(k)?monsters.get(k).card():null; }
        void boost(Piece p,int power,int defense,boolean retaliate,boolean battle) {
            (battle?battleMods:turnMods).merge(p,new Mod(power,defense,retaliate),Mod::plus);
        }
        Mod mod(Piece p) {
            Mod zero=new Mod(0,0,false);
            return turnMods.getOrDefault(p,zero).plus(battleMods.getOrDefault(p,zero));
        }
        void clear(String slot,Piece card) {
            rested.remove(slot); strikes.remove(slot); cannotAttack.remove(slot);
            turnMods.remove(card); battleMods.remove(card); returns.remove(card); expires.remove(card);
        }
        void resetTurn() {
            usedSpells.clear(); cannotAttack.clear(); copyUses.clear(); idUses.clear();
            turnMods.clear(); battleMods.clear();
        }
        final String world, buddyId;
        final Set<String> usedSpells = new HashSet<>();
        final Set<String> cannotAttack = new LinkedHashSet<>();
        final List<SpecialCards.Placed> sets = new ArrayList<>();
        int revealing=-1;
        SpecialCards.Finish finish;
        final Piece buddy;
        Piece item;
        boolean buddyUsed;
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
            buddyId = buddy.id();
            hand = new ArrayList<>(shuffled.subList(0,6));
            pile = new ArrayDeque<>(shuffled.subList(6,shuffled.size()));
        }
        Field field(MainPhase rules) {
            return new Field(world,buddy,life,gauge,hand.size(),pile.size(),rules.total(this),
                    rules.publicField(this),item,List.copyOf(drop),Set.copyOf(cannotAttack),
                    rules.special.visible(this),revealing,finish,mod(item),buddyUsed);
        }
    }
    private final Side a, b;
    private final MainPhase rules;
    private final Combat combat;
    private final Reactions flow;
    private boolean resolvingAttack, ending;
    private final String first;
    private final Deque<String> history = new ArrayDeque<>();
    private String active, winner;
    private int turn = 1;
    private Phase phase = Phase.START;
    private boolean charged, chessWin;
    // 接続の版番号とは別に、対戦開始と各操作の成功時だけ進める。
    private long version = 1;
    static final long TURN_MS = 300_000L;
    // LobbySocket の単調時計を使用。接続中の通常操作だけをターン時間に計上する。
    private long budget = TURN_MS, runningSince;
    private boolean started, running, paused;
    private String endReason = "";

    void startClock(long now) {
        if (started) return;
        started=true;
        flow.now=now;
        updateClock(now);
    }
    boolean running() { return running; }
    long remaining(long now) {
        return Math.max(0,budget-(running ? Math.max(0,now-runningSince) : 0));
    }
    private void updateClock(long now) {
        boolean next=started && !paused && winner==null && phase!=Phase.END && !flow.waiting() && !combat.waiting();
        if (next==running) return;
        budget=remaining(now);
        runningSince=now;
        running=next;
    }
    boolean finished() { return winner!=null; }
    String endReason() { return endReason; }
    boolean forfeit(boolean loserHost,boolean disconnected,long now) {
        if (finished()) return false;
        winner=loserHost?"B":"A";
        endReason=disconnected?"DISCONNECT":"SURRENDER";
        log((loserHost?"ホスト":"ゲスト")+(disconnected?"が再接続期限を超過したため敗北":"が投了しました"));
        updateClock(now);
        version++;
        return true;
    }
    private void timeUp() {
        Side side=player();
        log("制限時間の5分が経過したためターンを終了します");
        // 公開済みのソウルは「コールしない」と同じ手順で清算。未宣言の攻撃は行わない。
        if (side.revealing>=0) rules.special.resolve(side,-1,"",this::log);
        if (side.finish!=null) {
            side.finish=null;
            log("必殺技の攻撃宣言がなかったため終了");
        }
        play(side==a,"END_TURN",-1,null);
    }

    Opening(BattleDeck host, BattleDeck guest, SecureRandom random, MainPhase rules) {
        this.rules = rules;
        combat = new Combat(rules,this::log);
        first = random.nextBoolean() ? "A" : "B";
        a = deal(host, random);
        b = deal(guest, random);
        flow=new Reactions(a,b,rules,combat,this::log,random);
        // 表示と同じ試合単位のターン数。先攻と後攻は同じ番号を共有する。
        flow.turnNumber=()->turn;
        combat.flow=flow;
        active = first;
        log("対戦開始・初期手札6枚");
    }

    private static Side deal(BattleDeck deck, SecureRandom random) {
        List<Piece> cards = new ArrayList<>(50);
        Piece buddy = null;
        for (var entry : deck.cards()) {
            for (int i = 0; i < entry.count(); i++) {
                Piece card = new Piece(entry.id(), i < entry.secretCount());
                // 表示用のバディはSEC優先。登録した1枚もシャッフル前に戻す。
                if (buddy==null && deck.buddy().equals(entry.id())) buddy = card;
                else cards.add(card);
            }
        }
        if (buddy == null || cards.size() != 49) throw new IllegalArgumentException("Invalid deck");
        cards.add(new Piece(buddy.id(),buddy.secret()));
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

    // ターン交代とチャージのドロー。引いたカード名は共有ログに含めない。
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

    private void checkResult(Side defender) {
        if (defender.life<=0 || defender.pile.isEmpty()) {
            winner=active;
            log(defender.life<=0 ? "相手のライフが0になり対戦終了" : "相手の山札が0枚になり対戦終了");
        } else if(player().life<=0) {
            winner=defender==a?"A":"B";
            log("ライフが0になり対戦終了");
        } else checkDeck();
    }

    private void settle() {
        flow.drain();
        if(winner==null)checkResult(flow.other(player()));
        if(resolvingAttack && (!flow.waiting() || winner!=null)) {
            resolvingAttack=false;
            var finish=player().finish;
            player().finish=null;
            if (finish!=null && "WIN_ATTACK".equals(finish.type()) && winner==null) {
                if (combat.dealtDamage()) {
                    winner=active;
                    chessWin=true;
                    log("「王手！！」でダメージを与え特殊勝利");
                } else log("「王手！！」の特殊勝利は不成立");
            }
        }
        // 終了時効果とその選択を完了してから、同じ操作の中で交代する。
        if(phase==Phase.END && winner==null && !flow.waiting() && !combat.waiting() && !ending){
            ending=true;flow.end(player());flow.drain();checkResult(flow.other(player()));
        }
        if(phase==Phase.END && winner==null && !flow.waiting() && !combat.waiting()){
            ending=false;
            running=false;
            budget=TURN_MS;
            a.resetTurn(); b.resetTurn();
            active = "A".equals(active) ? "B" : "A";
            if(active.equals(first))turn++;
            combat.startTurn(player());
            charged=false;
            phase=Phase.START;
            log("ターン開始・1枚ドロー");
            draw();
            if(winner==null){
                flow.fieldEvent(player(),"START");
                flow.drain();
                checkResult(flow.other(player()));
            }
        }
        updateClock(flow.now);
        version++;
    }
    boolean tick(long now) {
        if(winner!=null || paused)return false;
        if(flow.tick(now) || combat.expire(player(),now)){
            settle();
            return true;
        }
        if(!running || remaining(now)>0)return false;
        timeUp();
        return true;
    }
    void pause(long now) {
        if(paused || finished())return;
        tick(now);
        paused=true;
        updateClock(now);
        combat.pause(now);
        flow.pause(now);
    }
    void resume(long now) {
        if(!paused || finished())return;
        paused=false;
        combat.resume(now);
        flow.resume(now);
        updateClock(now);
    }

    String respond(boolean host,int index,long now) {
        if(tick(now) || winner!=null || !flow.answer(host?a:b,index))return "現在の選択肢を確認してください。";
        // 同じ版で同時に届いたもう一人の手も受理する。一人目の手は本人だけに反映。
        if(flow.oneHandLocked())return "";
        settle();
        return "";
    }
    String ability(boolean host,String op,int index,String key) {
        if(winner!=null || phase!=Phase.MAIN || host!="A".equals(active) || flow.waiting() ||
                player().revealing>=0 || combat.waiting())return "今は起動できません。";
        boolean ok="QUICK".equals(op)?flow.quick(player(),index):flow.activate(player(),key);
        if(!ok)return "効果の使用条件を確認してください。";
        settle();
        return "";
    }

    private boolean firstTurn() { return turn==1 && active.equals(first); }
    String fight(boolean host, String op, List<String> sources, String target, long now) {
        return fight(host,op,sources,target,now,null);
    }
    String fight(boolean host,String op,List<String> sources,String target,long now,Boolean payTax) {
        if(flow.waiting())return "選択を待っています。";
        flow.now=now;
        if (winner!=null || (phase!=Phase.ATTACK && player().finish==null)) return "アタックフェイズに操作してください。";
        boolean mine = host == "A".equals(active);
        if (combat.waiting()) {
            if (mine || !"RETALIATE".equals(op) || !combat.reply(player(),target))
                return "防御側が反撃対象を選択中です。";
        } else {
            if (!mine || !"ATTACK".equals(op)) return "今は攻撃できません。";
            Side defender = host ? b : a;
            String error = combat.attack(player(),defender,firstTurn(),sources,target,now,payTax);
            if (!error.isEmpty()) return error;
            resolvingAttack=true;
        }
        settle();
        return "";
    }

    String cast(boolean host, int index, SpellPhase.Choice choice) {
        if (flow.waiting() || winner!=null || phase!=Phase.MAIN || player().revealing>=0 || host!="A".equals(active) || combat.waiting())
            return "自分のメインフェイズに操作してください。";
        Side defender = host ? b : a;
        String error = rules.spells.cast(player(),defender,index,choice,combat,this::log);
        if (!error.isEmpty()) return error;
        settle();
        return "";
    }

    String special(boolean host,String op,int index,String target) {
        Side s=player(), foe=host?b:a;
        if (flow.waiting() || winner!=null || host!="A".equals(active) || combat.waiting() || s.finish!=null)
            return "現在その操作はできません。";
        if ("FINISH".equals(op) ? phase!=Phase.FINAL : phase!=Phase.MAIN)
            return "使用できるフェイズを確認してください。";
        if (s.revealing>=0 && !"RESOLVE_SOUL".equals(op)) return "公開したソウルを選択中です。";
        String error=switch (op) {
            case "SET","FINISH" -> rules.special.use(s,foe,index,phase==Phase.MAIN,combat,this::log);
            case "ACTIVATE_SET" -> rules.special.activate(s,index,target,this::log);
            case "RESOLVE_SOUL" -> rules.special.resolve(s,index,target,this::log);
            default -> "未対応の操作です。";
        };
        if (!error.isEmpty()) return error;
        if ("RESOLVE_SOUL".equals(op) && index>=0)flow.onCall(s,target,s.at(target));
        settle();
        return "";
    }

    String play(boolean host, String op, int handIndex, MainPhase.Choice choice) {
        if(flow.waiting())return "選択を待っています。";
        if (combat.waiting()) return "防御側が反撃対象を選択中です。";
        if (winner != null) return "対戦は終了しています。";
        if (host != "A".equals(active)) return "相手のターンです。";
        if (player().revealing>=0 || player().finish!=null) return "ソウルの選択または必殺技の攻撃を完了してください。";
        Phase previous=phase;
        switch (op) {
            case "NEXT_PHASE" -> {
                if (phase == Phase.END) return "ターン終了処理中です。";
                phase = Phase.values()[phase.ordinal()+1];
                log(phase.label + "フェイズ");
            }
            case "SKIP_TO_END", "END_TURN" -> {
                if (phase == Phase.END) return "ターン終了処理中です。";
                phase = Phase.END;
                log("ターン終了");
            }
            case "CALL", "CALL_BUDDY", "EQUIP" -> {
                if (phase != Phase.MAIN) return "自分のメインフェイズに操作してください。";
                String error = rules.declare(player(),op,handIndex,choice,this::log,flow);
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
        if(phase!=previous){
            Side s=player();
            flow.fieldEvent(s,(previous==Phase.ATTACK?"BATTLE":previous.name())+"_END");
            String event=phase==Phase.ATTACK?"BATTLE":phase.name();
            flow.queued.add(()->flow.fieldEvent(s,event));
        }
        settle();
        return "";
    }

    View view(boolean host) { return view(host,0); }
    View view(boolean host, long now) {
        Side self = host ? a : b;
        Side foe=host?b:a;
        boolean mine=winner==null && self==player() && !flow.waiting();
        boolean main=mine && phase==Phase.MAIN && self.revealing<0;
        boolean fin=mine && phase==Phase.FINAL && self.finish==null;
        Map<Integer,SpecialCards.Plan> plans=new HashMap<>();
        if(main || fin)plans.putAll(rules.special.plans(self,foe,main));
        if(main)plans.putAll(flow.mainPlans(self));
        return new View(first,self.field(rules),(host ? b : a).field(rules),List.copyOf(self.hand),
                active,turn,phase,charged,host == "A".equals(active) && canCharge(),winner,List.copyOf(history),
                main ? rules.plans(self) : Map.of(),
                main ? rules.spells.plans(self,host ? b : a) : Map.of(),
                combat.view(self,foe,mine && (phase==Phase.ATTACK || self.finish!=null),firstTurn(),now),
                Map.copyOf(plans),
                main ? rules.special.activations(self) : Map.of(),
                mine ? rules.special.options(self) : List.of(),chessWin,finished()?null:flow.view(self,now),main?flow.activeSlots(self):List.of(),flow.result(self));
    }
}
