package com.example.buddywars.websocket;

import com.example.buddywars.websocket.Opening.Piece;
import com.example.buddywars.websocket.Opening.Side;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.MissingNode;
import java.util.*;
import java.util.function.Consumer;

/** 試合内の選択を直列化する。コールバックと他人の候補は通信に載せない。 */
class Decisions {
    record Button(String label,String detail) {}
    record View(boolean mine, String title, String message, String cancel, List<Button> buttons, long remainingMs,
                List<Piece> declared, boolean duel, int round) {}
    record Option(String label,String detail,Runnable run) {
        Option(String label,Runnable run) { this(label,"",run); }
    }
    private record Prompt(Side actor,String title,String message,List<Option> options,String cancel,
                          Runnable pass,Runnable expire,List<Piece> declared) {}
    static final long LIMIT=30_000;
    static final List<String> SLOTS=List.of("left","center","right");
    static final Map<String,String> LABEL=Map.of("left","レフト","center","センター","right","ライト","item","装備","player","プレイヤー");
    final Side a,b;
    final MainPhase rules;
    final Combat combat;
    final Consumer<String> log;
    final Deque<Runnable> queued=new ArrayDeque<>();
    private Prompt prompt;
    long due;
    private long frozen;
    long now;
    Decisions(Side a,Side b,MainPhase rules,Combat combat,Consumer<String> log) {
        this.a=a; this.b=b; this.rules=rules; this.combat=combat; this.log=log;
    }
    boolean waiting() { return prompt!=null || duel!=null; }
    private static final List<String> HANDS=List.of("グー","チョキ","パー");
    record DuelResult(int number,String mine,String theirs,String outcome,boolean tie) {}
    /** One simultaneous round. Hidden choices are deliberately absent from View. */
    private static final class Duel {
        final Side caster;
        final Piece source;
        final int round;
        final String message;
        final java.util.function.IntConsumer next;
        int host=-1,guest=-1;
        Duel(Side caster,Piece source,int round,String message,java.util.function.IntConsumer next) {
            this.caster=caster;this.source=source;this.round=round;this.message=message;this.next=next;
        }
    }
    private Duel duel;
    private int duelNumber;
    private DuelResult hostResult,guestResult;
    DuelResult result(Side s) { return s==a?hostResult:guestResult; }
    boolean oneHandLocked() { return duel!=null && (duel.host>=0 || duel.guest>=0); }
    void startDuel(Side caster,Piece source,int round,String message,int seconds,java.util.function.IntConsumer next) {
        if(waiting())throw new IllegalStateException("選択が進行中です");
        duel=new Duel(caster,source,round,message,next);
        due=now+seconds*1000L;
    }
    private View duelView(Side side,long left) {
        boolean open=(side==a?duel.host:duel.guest)<0;
        String prefix=side==duel.caster?"あなたが使用":"相手が使用";
        var options=open?HANDS.stream().map(h->new Button(h,"")).toList():List.<Button>of();
        return new View(open,name(duel.source),prefix+"　／　"+duel.message,"",options,left,List.of(duel.source),true,duel.round);
    }
    private boolean chooseHand(Side side,int index) {
        if(index<0 || index>=HANDS.size() || frozen>0)return false;
        if(side==a && duel.host<0)duel.host=index;
        else if(side==b && duel.guest<0)duel.guest=index;
        else return false;
        if(duel.host>=0 && duel.guest>=0)resolveDuel();
        return true;
    }
    private void resolveDuel() {
        Duel d=duel;
        String h=d.host<0?"時間切れ":HANDS.get(d.host);
        String g=d.guest<0?"時間切れ":HANDS.get(d.guest);
        boolean tie=d.host>=0 && d.host==d.guest;
        boolean neither=d.host<0 && d.guest<0;
        Side won=neither || tie?null:d.host<0?b:d.guest<0?a:(d.host+1)%3==d.guest?a:b;
        String outcome=tie?"あいこ":neither?"双方時間切れ":won==d.caster?"使用者の勝ち":"使用者の負け";
        log.accept("じゃんけん　使用者 "+(d.caster==a?h:g)+" ／ 相手 "+(d.caster==a?g:h)+"　"+outcome);
        duelNumber++;
        hostResult=new DuelResult(duelNumber,h,g,won==null?outcome:won==a?"あなたの勝ち":"あなたの負け",tie);
        guestResult=new DuelResult(duelNumber,g,h,won==null?outcome:won==b?"あなたの勝ち":"あなたの負け",tie);
        duel=null;
        d.next.accept(neither?2:tie?0:won==d.caster?1:-1);
    }
    boolean alive() { return a.life>0 && b.life>0 && !a.pile.isEmpty() && !b.pile.isEmpty(); }
    void drain() {
        while (alive() && !waiting() && !combat.waiting() && !queued.isEmpty()) queued.removeFirst().run();
        if (!alive()) { prompt=null; duel=null; queued.clear(); }
    }
    View view(Side side,long time) {
        long left=frozen>0?frozen:Math.max(0,due-time);
        if(duel!=null)return duelView(side,left);
        if(prompt==null)return null;
        if (side!=prompt.actor()) return new View(false,"相手の選択待ち","","",List.of(),left,List.of(),false,0);
        return new View(true,prompt.title(),prompt.message(),prompt.cancel(),
                prompt.options().stream().map(o -> new Button(o.label(),o.detail())).toList(),left,prompt.declared(),false,0);
    }
    void pause(long t) { if (waiting() && frozen==0) frozen=Math.max(1,due-t); }
    void resume(long t) { now=t; if (frozen>0) { due=t+frozen; frozen=0; } }
    boolean tick(long t) {
        now=t;
        if (!waiting() || frozen>0 || t<due) return false;
        if(duel!=null){resolveDuel();return true;}
        Runnable expire=prompt.expire();
        prompt=null;
        log.accept("選択時間が終了しました");
        expire.run();
        return true;
    }
    boolean answer(Side actor,int index) {
        if(duel!=null)return chooseHand(actor,index);
        if (prompt==null || prompt.actor()!=actor || frozen>0 || index< -1 || index>=prompt.options().size()) return false;
        Runnable accept=index<0?prompt.pass():prompt.options().get(index).run();
        prompt=null;
        accept.run();
        return true;
    }
    void ask(Side actor,String title,String message,List<Option> options,String cancel,Runnable pass) {
        ask(actor,title,message,options,cancel,pass,List.of());
    }
    void ask(Side actor,String title,String message,List<Option> options,String cancel,Runnable pass,List<Piece> declared) {
        if (options.isEmpty()) { pass.run(); return; }
        due=now+LIMIT;
        prompt=new Prompt(actor,title,message,List.copyOf(options),cancel,pass,pass,List.copyOf(declared));
    }
    // 対象や追加コストの選択では、戻っても同じ確認の期限を延長しない。
    void sub(Side actor,String title,String message,List<Option> options,Runnable back,Runnable expire) {
        long original=due;
        prompt=new Prompt(actor,title,message,List.copyOf(options),"戻る",()->{back.run();due=original;},expire,List.of());
    }
    Side other(Side s) { return s==a?b:a; }
    JsonNode data(Piece p) {
        var row=rules.special.data(p);
        return row==null?MissingNode.getInstance():row;
    }
    JsonNode rule(Piece p,String key) { return data(p).path("battleRules").path(key); }
    boolean race(Piece p,String r) { return p!=null && rules.matches(p,r,false); }
    String name(Piece p) { return rules.stats(p).name()+(p.secret()?"（SEC）":""); }
    static int indexOf(List<Piece> cards,Piece card) {
        for(int i=0;i<cards.size();i++) if(cards.get(i)==card)return i;
        return -1;
    }
    record Ref(Side side,String slot,Piece card) {
        boolean present() {
            if ("set".equals(slot)) return side.sets.stream().anyMatch(p->p.card()==card);
            return side.at(slot)==card;
        }
    }
    List<Ref> field(Side s) {
        List<Ref> result=new ArrayList<>();
        for(String k:SLOTS) if (s.at(k)!=null) result.add(new Ref(s,k,s.at(k)));
        return result;
    }
    List<Ref> both(Side s) {
        var out=field(s);
        out.addAll(field(other(s)));
        return out;
    }
    String describe(Side s,Ref ref) {
        return (ref.side()==s?"自分":"相手")+"・"+LABEL.getOrDefault(ref.slot(),"設置")+"「"+name(ref.card())+"」";
    }
    boolean locked(Piece c) { return data(c).path("cannotBounce").asBoolean(); }
    void remove(Ref r,boolean bounce) {
        if (!r.present() || (bounce && locked(r.card()))) return;
        Side s=r.side();
        if ("set".equals(r.slot())) {
            var p=s.sets.stream().filter(x->x.card()==r.card()).findFirst().orElseThrow();
            s.sets.removeIf(x->x==p);
            s.drop.addAll(p.soul());
        } else {
            if ("item".equals(r.slot())) s.item=null;
            else s.drop.addAll(s.monsters.remove(r.slot()).soul());
            s.clear(r.slot(),r.card());
        }
        (bounce?s.hand:s.drop).add(r.card());
        log.accept("「"+name(r.card())+"」を"+(bounce?"手札":"ドロップ")+"へ");
    }
    void charge(Side s,int n) {
        int count=Math.min(n,s.pile.size());
        for(int i=0;i<count;i++) s.pile.removeFirst();
        s.gauge+=count;
        log.accept("ゲージ＋"+count);
    }
    void draw(Side s,int n) {
        int count=Math.min(n,s.pile.size());
        for(int i=0;i<count;i++) s.hand.add(s.pile.removeFirst());
        log.accept(count+"枚ドロー");
    }
    List<String> slots(Side s,Piece card,boolean replace) {
        int size=data(card).path("size").asInt();
        return SLOTS.stream().filter(k->(replace || s.at(k)==null) &&
                rules.total(s)+size-(s.at(k)==null?0:rules.size(s.monsters.get(k)))<=3).toList();
    }
    void put(Side s,String slot,Piece card,List<Piece> soul) {
        if(s.at(slot)!=null) remove(new Ref(s,slot,s.at(slot)),false);
        s.monsters.put(slot,new MainPhase.Monster(card,List.copyOf(soul)));
        log.accept("「"+name(card)+"」を"+LABEL.get(slot)+"にコール");
    }
}
