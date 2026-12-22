package com.example.buddywars.websocket;

import com.example.buddywars.websocket.Opening.Piece;
import com.example.buddywars.websocket.Opening.Side;
import com.example.buddywars.websocket.MainPhase.Monster;
import com.fasterxml.jackson.databind.JsonNode;
import java.security.SecureRandom;
import java.util.*;
import java.util.function.Consumer;

/** 場に出た個体を追跡し、同名の別カードには期限や一時効果を引き継がせない。 */
abstract class CardEffects extends Decisions {
    final SecureRandom random;
    CardEffects(Side a,Side b,MainPhase rules,Combat combat,Consumer<String> log,SecureRandom random) {
        super(a,b,rules,combat,log);
        this.random=random;
    }
    abstract void declareCall(Side s,Piece card,String slot,Runnable success);
    static final Runnable DONE=()->{};
    JsonNode event(Piece c,String type) {
        for(var e:data(c).path("effects")) if(type.equals(e.path("event").asText())) return e;
        return null;
    }
    void shuffle(Side s) {
        List<Piece> deck=new ArrayList<>(s.pile);
        Collections.shuffle(deck,random);
        s.pile.clear();
        s.pile.addAll(deck);
    }
    String space(Side s,String k) {
        return s.at(k)==null?"空きエリア":"「"+name(s.at(k))+"」と入れ替え";
    }
    void optional(Side s,Piece p,String message,Runnable accept) {
        ask(s,name(p),message,List.of(new Option("使う",accept)),"使わない",DONE);
    }
    void drawEffect(Side s,Piece p,JsonNode e) {
        int cost=e.path("cost").path("gauge").asInt();
        int n=e.path("steps").path(0).path("count").asInt();
        if(s.gauge>=cost) optional(s,p,"ゲージ"+cost+"を払い"+n+"枚引きますか？",()->{
            s.gauge-=cost; draw(s,n);
        });
    }
    void hit(Side s,Piece p) {
        if(rule(p,"hit").path("type").asText().equals("CHARGE")) charge(s,rule(p,"hit").path("count").asInt());
        var e=event(p,"HIT");
        if(e!=null) queued.add(()->drawEffect(s,p,e));
    }
    void destroyed(Side s,Piece p) {
        var e=event(p,"DESTROYED");
        if(e==null)return;
        String id=e.path("steps").path(0).path("cardId").asText();
        queued.add(()->{
            List<Option> choices=new ArrayList<>();
            for(Piece c:s.hand) if(c.id().equals(id)) for(String k:slots(s,c,true))
                choices.add(new Option(name(c)+"・"+LABEL.get(k),space(s,k),()->{
                    s.hand.remove(indexOf(s.hand,c));
                    put(s,k,c,List.of());
                }));
            ask(s,name(p),"手札からコールコストなしでコールしますか？",choices,"コールしない",DONE);
        });
    }
    void onCall(Side s,String slot,Piece p) {
        if(s.at(slot)!=p || !alive())return;
        Side foe=other(s);
        JsonNode outside=event(p,"ON_CALL"),draw=event(p,"CALL");
        if(outside!=null) {
            var action=outside.path("actions").path(0);
            int cost=outside.path("cost").path("gauge").asInt();
            if(s.gauge<cost)return;
            Piece summoned=new Piece(action.path("cardId").asText(),false);
            if(!data(summoned).isObject())return;
            List<Option> choices=new ArrayList<>();
            for(String k:slots(s,summoned,true)) choices.add(new Option(LABEL.get(k)+"にコール",space(s,k),()->{
                s.gauge-=cost;
                log.accept(name(p)+"・ゲージ"+cost+"を支払い");
                declareCall(s,summoned,k,()->{
                    if(!slots(s,summoned,true).contains(k)) {
                        log.accept("サイズ上限のためデッキ外からのコールは不成立");
                        return;
                    }
                    put(s,k,summoned,List.of());
                    if(action.path("returnToHandAtFinalEnd").asBoolean()) s.returns.add(summoned);
                });
            }));
            ask(s,name(p),"ゲージ"+cost+"でデッキ外から「"+name(summoned)+"」をコールしますか？",choices,"使わない",DONE);
        } else if(draw!=null) drawEffect(s,p,draw);
        var r=rule(p,"call");
        int n=r.path("count").asInt(), cost=r.path("gauge").asInt();
        String race=r.path("race").asText();
        List<Option> options=new ArrayList<>();
        switch(r.path("type").asText()) {
            case "MILL_BOTH_DESTROY" -> {
                for(Side side:List.of(s,foe)) for(int i=0;i<n && !side.pile.isEmpty();i++) side.drop.add(side.pile.removeFirst());
                log.accept("双方の山札の上から"+n+"枚をドロップへ");
                if(!alive() || field(s).stream().noneMatch(t->race(t.card(),race)))return;
                for(Ref t:field(foe)) options.add(new Option(describe(s,t),()->combat.destroy(foe,t.slot())));
                ask(s,name(p),"破壊する相手のモンスターを選択",options,"使わない",DONE);
            }
            case "DISCARD_DESTROY" -> {
                for(Piece c:s.hand) options.add(new Option(name(c),()->{
                    List<Option> targets=new ArrayList<>();
                    for(Ref t:both(s)) targets.add(new Option(describe(s,t),()->{
                        s.drop.add(s.hand.remove(indexOf(s.hand,c)));
                        combat.destroy(t.side(),t.slot());
                    }));
                    ask(s,name(p),"破壊するモンスターを選択",targets,"やめる",DONE);
                }));
                ask(s,name(p),"場のモンスターを破壊するため、捨てる手札を1枚選択",options,"使わない",DONE);
            }
            case "REVEAL_CHARGE_DRAW" -> {
                for(Piece c:s.hand) if(race(c,race)) options.add(new Option(name(c),()->{
                    s.hand.remove(indexOf(s.hand,c)); s.gauge++;
                    log.accept(name(c)+"を公開してゲージへ"); draw(s,n);
                }));
                ask(s,name(p),"《"+race+"》を公開してゲージに置き、"+n+"枚引きますか？",options,"使わない",DONE);
            }
            case "FREE_SET" -> {
                for(Piece c:s.hand) if(rules.special.canFreeSet(s,c)) options.add(new Option(name(c),()->{
                    s.hand.remove(indexOf(s.hand,c));
                    rules.special.install(s,c,"「"+name(c)+"」（コストなし）",log);
                }));
                ask(s,name(p),"手札の設置魔法をコストなしで設置しますか？",options,"使わない",DONE);
            }
            case "CHARGE_EXPIRE" -> optional(s,p,"山札からゲージ＋"+n+"。相手ターン終了時にこのカードを破壊します。",()->{
                charge(s,n); s.expires.add(p);
            });
            case "SIDE_HEAL" -> {
                int heal=r.path("heal").asInt();
                if(!slot.equals("center") && s.gauge>=cost) optional(s,p,"ゲージ"+cost+"を払いライフ＋"+heal+"しますか？",()->{
                    s.gauge-=cost; s.life+=heal; log.accept(name(p)+"でライフ＋"+heal);
                });
            }
            default -> {}
        }
    }

    void end(Side active) {
        Side foe=other(active);
        for(Ref t:field(foe)) if(foe.expires.remove(t.card())) combat.destroy(foe,t.slot());
        for(Side s:List.of(a,b)) for(Ref t:field(s)) if(s.returns.remove(t.card())) remove(t,true);
    }
    void boostItem(Side s) {
        var r=rule(s.item,"active");
        s.usedSpells.add(s.item.id());
        s.gauge-=r.path("gauge").asInt();
        int amount=r.path("power").asInt();
        s.boost(s.item,amount,0,false,false);
        log.accept(name(s.item)+"の攻撃力＋"+amount);
    }
    private boolean hasTag(Piece c,String key,String name) {
        for(var tag:data(c).path(key)) if(tag.asText().contains(name))return true;
        return false;
    }
    List<Option> actions(Side s,String key) {
        List<Option> out=new ArrayList<>();
        Piece p=s.at(key);
        if(p==null)return out;
        var r=rule(p,"active");
        var e=event(p,"ACTIVATE");
        if(e!=null && !s.activated.contains(p)) {
            int n=e.path("steps").path(0).path("count").asInt();
            for(Piece c:s.hand) out.add(new Option(name(c),"この手札を捨てて"+n+"枚ドロー",()->{
                s.activated.add(p); s.drop.add(s.hand.remove(indexOf(s.hand,c))); draw(s,n);
            }));
        }
        int cost=r.path("gauge").asInt();
        if(s.gauge<cost)return out;
        String race=r.path("race").asText();
        Side foe=other(s);
        switch(r.path("type").asText()) {
            case "BOOST_ITEM" -> {
                if(!s.usedSpells.contains(p.id())) out.add(new Option("ゲージ"+cost+"で攻撃力＋"+r.path("power").asInt(),()->boostItem(s)));
            }
            case "REST_DAMAGE","REST_DAMAGE_BUFF" -> {
                if(s.rested.contains(key))break;
                int n=r.path("damage").asInt(),power=r.path("power").asInt();
                Runnable fire=()->{s.rested.add(key);combat.damage(foe,n);};
                if(power>0) for(Ref t:field(s)) out.add(new Option(describe(s,t),"レストして"+n+"ダメージ・攻撃力＋"+power,()->{
                    fire.run(); s.boost(t.card(),power,0,false,false);
                }));
                if(out.isEmpty())out.add(new Option("レストして相手に"+n+"ダメージ",fire));
            }
            case "OVERLAY" -> {
                List<Piece> candidates=new ArrayList<>();
                for(Piece c:s.pile) if("モンスター".equals(data(c).path("type").asText()) && slots(s,c,true).contains(key))
                    if(hasTag(c,"race",race) || hasTag(c,"attribute",race)) candidates.add(c);
                candidates.sort(Comparator.comparing(Piece::id).thenComparing(Piece::secret));
                for(Piece c:candidates) out.add(new Option(name(c),"ゲージ"+cost+"で重ねてコール",()->{
                    s.gauge-=cost;
                    var it=s.pile.iterator();
                    while(it.hasNext())if(it.next()==c){it.remove();break;}
                    List<Piece> soul=new ArrayList<>(List.of(p));soul.addAll(s.monsters.remove(key).soul());
                    s.clear(key,p); put(s,key,c,soul); shuffle(s);
                    queued.add(()->onCall(s,key,c));
                }));
            }
            case "SOUL_LOAD_FIRE" -> {
                var m=s.monsters.get(key);
                for(Ref t:field(s)) if(t.card()!=p && race(t.card(),race) && rules.size(s.monsters.get(t.slot()))<=r.path("maxSize").asInt())
                    out.add(new Option("ソウルへ・"+describe(s,t),()->{
                        List<Piece> soul=new ArrayList<>(m.soul());soul.add(t.card());
                        s.drop.addAll(s.monsters.remove(t.slot()).soul()); s.clear(t.slot(),t.card());
                        s.monsters.put(key,new Monster(p,List.copyOf(soul)));
                        log.accept(name(t.card())+"をソウルへ");
                    }));
                if(!m.soul().isEmpty()) for(Ref t:field(foe)) out.add(new Option("フルファイヤー・"+describe(s,t),"ソウル1枚を捨てて破壊",()->{
                    List<Piece> soul=new ArrayList<>(m.soul());
                    s.drop.add(soul.remove(soul.size()-1));
                    s.monsters.put(key,new Monster(p,List.copyOf(soul)));
                    combat.destroy(foe,t.slot());
                }));
            }
            default -> {}
        }
        return out;
    }
    List<String> activeSlots(Side s) {
        return Combat.ZONES.stream().filter(k->!actions(s,k).isEmpty()).toList();
    }
    boolean activate(Side s,String key) {
        if(!Combat.ZONES.contains(key))return false;
        var options=actions(s,key);
        if(options.isEmpty())return false;
        ask(s,name(s.at(key)),"起動効果を選んでください。",options,"やめる",DONE);
        return true;
    }
}
