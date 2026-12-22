package com.example.buddywars.websocket;

import com.example.buddywars.websocket.Opening.Piece;
import com.example.buddywars.websocket.Opening.Side;
import com.fasterxml.jackson.databind.JsonNode;
import java.security.SecureRandom;
import java.util.*;
import java.util.function.Consumer;

/** 1対戦専用。宣言でコストを確定し、対抗を最後に宣言したものから解決する。 */
final class Reactions extends CardEffects {
    private enum Kind { MAIN, CALL, SPELL, ATTACK }
    private static final class Context {
        final Kind kind;
        final Piece source;
        final int depth;
        final String situation;
        List<Ref> sources=List.of();
        Ref defender;
        boolean negated;
        final Map<Piece,Set<Integer>> used=new IdentityHashMap<>();
        Context(Kind kind,Piece source,int depth,String situation) {
            this.kind=kind;this.source=source;this.depth=depth;this.situation=situation;
        }
        boolean attack() {return kind==Kind.ATTACK;}
        boolean link() {return sources.size()>1;}
        boolean defending(Side s) {return attack() && sources.get(0).side()!=s;}
        List<Ref> remaining() {return sources.stream().filter(Ref::present).toList();}
        String target() {return defender==null?"player":defender.slot();}
        boolean direct() {return defender==null;}
    }
    Reactions(Side a,Side b,MainPhase rules,Combat combat,Consumer<String> log,SecureRandom random) {
        super(a,b,rules,combat,log,random);
    }

    @Override void declareCall(Side s,Piece c,String k,Runnable success) {
        declareCall(s,c,k,false,success);
    }
    void declareCall(Side s,Piece c,String k,boolean buddy,Runnable success) {
        String title="「"+name(c)+"」を"+LABEL.get(k)+"に"+(buddy?"バディ":"")+"コール";
        log.accept(title+"宣言");
        Context ctx=new Context(Kind.CALL,c,0,title);
        window(other(s),ctx,()->{
            if(ctx.negated) {s.drop.add(c);log.accept(name(c)+"のコールを無効化");}
            else {
                success.run();
                if(s.at(k)==c) onCall(s,k,c);
            }
        });
    }
    void spell(Side s,Piece c,Runnable success,Runnable negate) {
        spell(s,c,0,success,negate);
    }
    private void spell(Side s,Piece c,int depth,Runnable success,Runnable negate) {
        Context ctx=new Context(Kind.SPELL,c,depth,"魔法「"+name(c)+"」を使用");
        if(depth>3) {success.run();return;}
        window(other(s),ctx,()->{
            if(ctx.negated) {log.accept(name(c)+"を無効化");negate.run();}
            else success.run();
        });
    }
    void attack(Side s,List<String> slots,String target,Runnable done) {
        Side foe=other(s);
        List<Ref> sources=slots.stream().map(k->new Ref(s,k,s.at(k))).toList();
        Context ctx=new Context(Kind.ATTACK,null,0,String.join(" ＋ ",sources.stream().map(t->name(t.card())).toList())+
                " → "+("player".equals(target)?"プレイヤー":name(foe.at(target))));
        ctx.sources=sources;
        if(!"player".equals(target)) ctx.defender=new Ref(foe,target,foe.at(target));
        for(Ref t:sources){
            trigger(s,t.card(),"ATTACK");
            if(ctx.link())trigger(s,t.card(),"LINK");
        }
        if(ctx.defender!=null)trigger(foe,ctx.defender.card(),"DEFEND");
        queued.add(()->window(foe,ctx,()->window(s,ctx,()->{
            List<String> remaining=ctx.remaining().stream().map(Ref::slot).toList();
            boolean invalid=ctx.direct()?foe.at("center")!=null:!ctx.defender.present();
            if(ctx.negated || remaining.isEmpty() || invalid)
                combat.cancel(slots,ctx.target(),ctx.negated?"攻撃無効":"攻撃元または対象が変わり攻撃不成立");
            else combat.resolveAttack(s,foe,remaining,ctx.target(),now,ctx.link());
            s.battleMods.clear(); foe.battleMods.clear();
            done.run();
        })));
        drain();
    }
    private void window(Side s,Context ctx,Runnable next) {
        if(!alive())return;
        if(ctx.negated || (ctx.attack() && ctx.remaining().isEmpty())){next.run();return;}
        List<Option> options=new ArrayList<>();
        Runnable again=()->window(s,ctx,next);
        for(Piece c:s.hand) {
            if(!"魔法".equals(data(c).path("type").asText()))continue;
            var r=rule(c,"counter");
            if(!r.isObject() || !usable(s,c,r,ctx))continue;
            options.add(new Option("「"+name(c)+"」を使う",cost(s,c)+" ／ "+data(c).path("effect").asText(),
                    ()->prepare(s,c,ctx,again,next)));
        }
        for(Ref t:field(s)) {
            Piece c=t.card();
            if(ctx.defending(s) && t.present() && "DROP_NEGATE".equals(rule(c,"defend").path("type").asText()))
                options.add(new Option(name(c)+"・攻撃無効","場からドロップへ",()->{
                    remove(t,false);ctx.negated=true;next.run();
                }));
            if(ctx.defending(s) && s.at("center")==null && rules.stats(c).has("move"))
                options.add(new Option(name(c)+"・移動",LABEL.get(t.slot())+" → センター",()->{
                    s.monsters.put("center",s.monsters.remove(t.slot()));
                    if(s.rested.remove(t.slot()))s.rested.add("center");
                    if(s.cannotAttack.remove(t.slot()))s.cannotAttack.add("center");
                    Integer strikes=s.strikes.remove(t.slot());
                    if(strikes!=null)s.strikes.put("center",strikes);
                    if(ctx.direct() || ctx.defender.card()==c)ctx.defender=new Ref(s,"center",c);
                    log.accept(name(c)+"がセンターへ移動");again.run();
                }));
        }
        if(!ctx.attack()||ctx.defending(s)){
            for(Piece c:s.hand)if("魔法".equals(data(c).path("type").asText())&&
                rules.stats(c).has("counter")&&!rules.stats(c).has("set"))
                studioCounter(options,s,c,true,ctx,again,next);
            for(Ref t:field(s))studioCounter(options,s,t.card(),false,ctx,again,next);
            if(s.item!=null)studioCounter(options,s,s.item,false,ctx,again,next);
            for(var set:s.sets)studioCounter(options,s,set.card(),false,ctx,again,next);
        }
        for(int i=0;i<s.sets.size();i++){
            int index=i;
            var p=s.sets.get(i);
            var r=rule(p.card(),"setActive");
            if(!"SOUL_CALL".equals(r.path("type").asText()) || s.life>r.path("lifeMax").asInt())continue;
            if(p.soul().stream().noneMatch(c->rules.matches(c,r.path("race").asText(),true) && !rules.soulSlots(s,c).isEmpty()))continue;
            options.add(new Option(name(p.card())+"・対抗起動","ソウルを公開してコールを選択",()->{
                rules.special.activate(s,index,"",log);
                List<Option> calls=new ArrayList<>();
                for(var o:rules.special.options(s)) for(String k:o.slots()) {
                    Piece card=p.soul().get(o.index());
                    calls.add(new Option(name(card)+"・"+LABEL.get(k),cost(s,card)+" ／ "+space(s,k),()->{
                        rules.special.resolve(s,o.index(),k,log);
                        if(alive())onCallAfter(s,k,card,again);
                    }));
                }
                ask(s,name(p.card()),"公開　"+String.join("、",p.soul().stream().map(this::name).toList()),calls,
                        "コールしない",()->{rules.special.resolve(s,-1,"",log);again.run();});
            }));
        }
        if(ctx.attack() && s.item!=null && "BOOST_ITEM".equals(rule(s.item,"active").path("type").asText())
                && s.gauge>=rule(s.item,"active").path("gauge").asInt() && !s.usedSpells.contains(s.item.id()))
            options.add(new Option(name(s.item)+"・対抗起動",data(s.item).path("effect").asText(),()->{boostItem(s);again.run();}));
        // 宣言済みのカードだけを対象にする。攻撃元は連携攻撃の全員分。
        List<Piece> publicCards=ctx.attack()?ctx.sources.stream().map(Ref::card).toList():List.of(ctx.source);
        ask(s,"対抗確認",ctx.situation,options,"対抗しない",next,publicCards);
    }

    private void studioCounter(List<Option> options,Side s,Piece c,boolean hand,Context ctx,Runnable again,Runnable pass){
        for(Entry e:entries(s,c,"COUNTER_"+ctx.kind)){
            if(ctx.used.getOrDefault(c,Set.of()).contains(e.index())||!available(e,hand))continue;
            options.add(new Option(name(c)+"・対抗 "+(e.index()+1),description(e,hand),()->pay(e,hand,List.of(),()->{
                ctx.used.computeIfAbsent(c,key->new HashSet<>()).add(e.index());
                Runnable apply=()->execute(e,()->ctx.negated=true,again);
                if(hand)spell(s,c,ctx.depth+1,apply,again);else apply.run();
            },pass)));
        }
    }
    private void onCallAfter(Side s,String slot,Piece p,Runnable next) {
        queued.addFirst(next);
        onCall(s,slot,p);
    }
    private int gauge(Side s,Piece c) {
        int base=data(c).path("cost").path("gauge").asInt();
        return "魔法".equals(data(c).path("type").asText())?rules.spells.gaugeCost(s,data(c).path("world").asText(),base):base;
    }
    private String cost(Side s,Piece c) {
        var cost=data(c).path("cost");
        return "ゲージ"+gauge(s,c)+" ／ ライフ"+cost.path("life").asInt()+(cost.path("discard").asInt()>0?" ／ 手札1枚":"");
    }
    private List<Ref> targets(Side s,JsonNode r,Context ctx) {
        String type=r.path("type").asText(), race=r.path("race").asText();
        List<Ref> out=new ArrayList<>();
        switch(type) {
            case "BOUNCE_ANY","BOUNCE_SIZE" -> {
                for(Ref t:both(s)) if(!locked(t.card()) && ("BOUNCE_ANY".equals(type)
                        || rules.size(t.side().monsters.get(t.slot()))<=r.path("maxSize").asInt()))out.add(t);
                if("BOUNCE_ANY".equals(type)) for(Side owner:List.of(s,other(s)))
                    if(owner.item!=null)out.add(new Ref(owner,"item",owner.item));
            }
            case "TURN_BOOST","EQUIP_TRANSFER" -> out.addAll(field(s));
            case "POWER_BATTLE","BATTLE_BOOST" -> {
                if(ctx.attack()){
                    for(Ref t:ctx.remaining()) if(!"item".equals(t.slot()))out.add(t);
                    if(!ctx.direct() && ctx.defender.present())out.add(ctx.defender);
                    if("BATTLE_BOOST".equals(type))out.removeIf(t->!race(t.card(),race));
                }
            }
            case "BREAK_POWER" -> {
                for(Ref t:both(s))if(combat.stats(t.side(),t.slot()).power()<=r.path("powerMax").asInt())out.add(t);
            }
            default -> {}
        }
        if("BOUNCE_ANY".equals(type) || "BREAK_SET".equals(type))
            for(Side owner:List.of(s,other(s))) for(var p:owner.sets)out.add(new Ref(owner,"set",p.card()));
        return out;
    }
    private boolean usable(Side s,Piece c,JsonNode r,Context ctx) {
        // 自分の攻撃宣言にはバトル専用の強化だけ。相手の魔法への再対抗は別の SPELL 判定。
        String type=r.path("type").asText();
        if(ctx.attack() && !ctx.defending(s)
                && !"BATTLE_BOOST".equals(type) && !"POWER_BATTLE".equals(type))return false;
        var cost=data(c).path("cost");
        int discard=cost.path("discard").asInt();
        if(discard>1||discard==1&&Set.of("EQUIP_TRANSFER","HAND_CALL").contains(type))return false;
        if(s.gauge<gauge(s,c) || s.life<=cost.path("life").asInt() || s.hand.size()<=cost.path("discard").asInt())return false;
        String race=r.path("race").asText();
        return switch(type) {
            case "CHARGE_DECK" -> !s.pile.isEmpty();
            case "EMPTY_SHIELD" -> ctx.defending(s) && s.at("center")==null;
            case "SINGLE_SHIELD" -> ctx.defending(s) && !ctx.link();
            case "NEGATE_CALL" -> ctx.kind==Kind.CALL && data(ctx.source).path("size").asInt()<=r.path("maxSize").asInt();
            case "NEGATE_SPELL" -> ctx.kind==Kind.SPELL;
            case "REVIVE_RECYCLE" -> s.drop.stream().filter(p->race(p,race)).count()>=r.path("minimum").asInt();
            case "BREAK_WEAPON" -> ctx.defending(s) && ctx.direct() && race(other(s).item,race)
                    && ctx.remaining().stream().anyMatch(t->"item".equals(t.slot()));
            case "RETURN_TEAM" -> !s.usedSpells.contains(c.id()) && field(s).stream().anyMatch(t->!locked(t.card()));
            case "HAND_CALL" -> ctx.defending(s) && !handCalls(s,c).isEmpty();
            case "EQUIP_TRANSFER" -> race(s.item,race) && !s.monsters.isEmpty();
            default -> !targets(s,r,ctx).isEmpty();
        };
    }

    private Context main() {return new Context(Kind.MAIN,null,0,"メインフェイズ");}
    Map<Integer,SpecialCards.Plan> mainPlans(Side s) {
        Map<Integer,SpecialCards.Plan> out=new LinkedHashMap<>();
        for(int i=0;i<s.hand.size();i++){
            Piece c=s.hand.get(i);
            if(!"魔法".equals(data(c).path("type").asText()))continue;
            JsonNode r=rule(c,"counter");
            if(!r.isObject())continue;
            String reason=usable(s,c,r,main())?"":switch(r.path("type").asText()){
                case "BATTLE_BOOST","EMPTY_SHIELD","NEGATE_CALL","BREAK_WEAPON","HAND_CALL","NEGATE_SPELL","SINGLE_SHIELD","POWER_BATTLE" -> "対抗専用です";
                default -> s.gauge<gauge(s,c)?"ゲージが足りません":"使用条件・対象・コストを確認してください";
            };
            out.put(i,new SpecialCards.Plan("QUICK",gauge(s,c),data(c).path("cost").path("life").asInt(),reason));
        }
        return out;
    }
    boolean quick(Side s,int index) {
        var plan=mainPlans(s).get(index);
        if(plan==null || !plan.reason().isEmpty())return false;
        due=now+LIMIT;
        prepare(s,s.hand.get(index),main(),DONE,DONE);
        return true;
    }

    private record Call(Piece card,MainPhase.Target target,Piece soul) {}
    private List<Call> handCalls(Side s,Piece spell) {
        List<Call> calls=new ArrayList<>();
        for(int i=0;i<s.hand.size();i++){
            var p=s.hand.get(i);
            if(!"モンスター".equals(data(p).path("type").asText()) || gauge(s,p)+gauge(s,spell)>s.gauge)continue;
            var plan=rules.plan(s,i);
            if(plan==null || !plan.reason().isEmpty())continue;
            for(var t:plan.targets()) {
                if(plan.soulChoices().isEmpty())calls.add(new Call(p,t,null));
                else for(int j:plan.soulChoices())calls.add(new Call(p,t,s.drop.get(j)));
            }
        }
        return calls;
    }
    private void discard(Side s,Piece exclude,String title,Runnable back,Runnable pass,Consumer<Piece> pick) {
        List<Option> choices=new ArrayList<>();
        for(Piece c:s.hand)if(c!=exclude)choices.add(new Option(name(c),()->pick.accept(c)));
        sub(s,title,"コストとして捨てる手札を1枚選択",choices,back,pass);
    }
    private void prepare(Side s,Piece c,Context ctx,Runnable again,Runnable pass) {
        var r=rule(c,"counter");
        String type=r.path("type").asText();
        List<Option> choices=new ArrayList<>();
        Runnable back=()->prepare(s,c,ctx,again,pass);
        if("HAND_CALL".equals(type)) {
            for(var call:handCalls(s,c)) {
                String slot=call.target().slot();
                String detail=cost(s,call.card())+" ／ "+space(s,slot);
                if(call.soul()!=null)detail+=" ／ ソウル "+name(call.soul());
                for(String k:call.target().release())detail+=" ／ コスト "+LABEL.get(k);
                choices.add(new Option(name(call.card())+"・"+LABEL.get(slot),detail,
                    ()->commit(s,c,ctx,null,call,"",null,again)));
            }
        } else for(Ref t:targets(s,r,ctx)){
            choices.add(new Option(describe(s,t),()->{
                if("EQUIP_TRANSFER".equals(type)) {
                    sub(s,name(c),"強化する能力を選択",List.of(
                        new Option("攻撃力",()->commit(s,c,ctx,t,null,"power",null,again)),
                        new Option("防御力",()->commit(s,c,ctx,t,null,"defense",null,again))),back,pass);
                } else if(data(c).path("cost").path("discard").asInt()>0)
                    discard(s,c,name(c),back,pass,d->commit(s,c,ctx,t,null,"",d,again));
                else commit(s,c,ctx,t,null,"",null,again);
            }));
        }
        if(choices.isEmpty()&&data(c).path("cost").path("discard").asInt()==1)
            discard(s,c,name(c),again,pass,d->commit(s,c,ctx,null,null,"",d,again));
        else if(choices.isEmpty())commit(s,c,ctx,null,null,"",null,again);
        else sub(s,name(c),"対象を選んでください。",choices,again,pass);
    }

    private void commit(Side s,Piece c,Context ctx,Ref t,Call call,String stat,Piece discard,Runnable again) {
        int cost=gauge(s,c);
        s.gauge-=cost;
        s.life-=data(c).path("cost").path("life").asInt();
        if(discard!=null)s.drop.add(s.hand.remove(indexOf(s.hand,discard)));
        s.drop.add(s.hand.remove(indexOf(s.hand,c)));
        log.accept((ctx.kind==Kind.MAIN?"魔法":"対抗")+"「"+name(c)+"」（ゲージ"+cost+"）");
        spell(s,c,ctx.depth+1,()->resolve(s,c,ctx,t,call,stat,again),again);
    }

    private void resolve(Side s,Piece c,Context ctx,Ref t,Call call,String stat,Runnable again) {
        if(t!=null && !t.present()){log.accept("対象が場を離れたため効果は不発");again.run();return;}
        JsonNode r=rule(c,"counter");
        int power=r.path("power").asInt(), n=r.path("count").asInt();
        String race=r.path("race").asText();
        int amount=t!=null && race(t.card(),race)?r.path("racePower").asInt():power;
        Side foe=other(s);
        switch(r.path("type").asText()){
            case "NEGATE_CALL","NEGATE_SPELL","SINGLE_SHIELD" -> ctx.negated=true;
            case "EMPTY_SHIELD" -> {ctx.negated=true;charge(s,n);}
            case "CHARGE_DECK" -> charge(s,n);
            case "BOUNCE_ANY","BOUNCE_SIZE" -> remove(t,true);
            case "BREAK_SET" -> remove(t,false);
            case "BREAK_POWER" -> combat.destroy(t.side(),t.slot());
            case "TURN_BOOST" -> s.boost(t.card(),amount,amount,true,false);
            case "POWER_BATTLE" -> t.side().boost(t.card(),amount,0,false,true);
            case "BATTLE_BOOST" -> t.side().boost(t.card(),power,r.path("defense").asInt(),true,true);
            case "EQUIP_TRANSFER" -> {
                if(race(s.item,race)){
                    int v=combat.stats(s,"item").power();
                    s.boost(t.card(),stat.equals("power")?v:0,stat.equals("defense")?v:0,true,false);
                }
            }
            case "RETURN_TEAM" -> {
                s.usedSpells.add(c.id());
                for(Ref entry:field(s))remove(entry,true);
            }
            case "HAND_CALL" -> {
                int i=indexOf(s.hand,call.card());
                var plan=rules.plan(s,i);
                int soulIndex=indexOf(s.drop,call.soul());
                if(i>=0 && plan!=null && plan.targets().contains(call.target()) && (call.soul()==null || soulIndex>=0)){
                    String slot=call.target().slot();
                    var pick=new MainPhase.Choice(plan.targets().indexOf(call.target()),s.at(slot)!=null,soulIndex,List.of());
                    if(rules.place(s,"CALL",i,pick,log).isEmpty()){
                        s.boost(call.card(),0,0,true,true);
                        ctx.defender=new Ref(s,slot,call.card());
                        onCallAfter(s,slot,call.card(),again);
                        return;
                    }
                }
                log.accept("コール条件が変わったため不発");
            }
            case "REVIVE_RECYCLE" -> {revive(s,c,n,again);return;}
            case "BREAK_WEAPON" -> {
                if(foe.item!=null)remove(new Ref(foe,"item",foe.item),false);
                if(ctx.remaining().isEmpty())ctx.negated=true;
                if(race(s.item,race)){
                    int damage=combat.stats(s,"item").critical();
                    weaponDuel(s,c,damage,again);
                    return;
                }
            }
            default -> throw new IllegalStateException("未対応の対抗");
        }
        again.run();
    }

    private void revive(Side s,Piece c,int remaining,Runnable again) {
        var r=rule(c,"counter");
        List<Option> options=new ArrayList<>();
        if(remaining>0) for(Piece p:s.drop) {
            if(!rules.matches(p,r.path("race").asText(),true) || data(p).path("size").asInt()!=r.path("size").asInt())continue;
            List<String> slots=slots(s,p,false);
            if(slots.isEmpty())continue;
            String k=slots.get(0);
            options.add(new Option(name(p),LABEL.get(k)+"にコール",()->{
                s.drop.remove(indexOf(s.drop,p));put(s,k,p,List.of());
                onCallAfter(s,k,p,()->revive(s,c,remaining-1,again));
            }));
        }
        ask(s,name(c),"ドロップからコール（残り"+remaining+"枚まで）",options,"ここまでにする",()->{
            s.pile.addAll(s.drop);s.drop.clear();shuffle(s);
            log.accept("残りのドロップを山札に戻してシャッフル");
            again.run();
        });
    }
}
