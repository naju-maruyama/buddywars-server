package com.example.buddywars.websocket;

import com.example.buddywars.websocket.Opening.Piece;
import com.example.buddywars.websocket.Opening.Side;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;
import java.util.function.Consumer;
import java.util.stream.Collectors;

/** 盤面に残る魔法とファイナルフェイズ。未公開のソウルは内部の設置カードだけが持つ。 */
final class SpecialCards {
    record Placed(Piece card, List<Piece> soul) {}
    record Visible(Piece card, int soulCount, List<Piece> revealed) {}
    record Plan(String op, int gauge, int life, String reason) {}
    record Activation(String type, int gauge, String reason, List<String> targets) {}
    record SoulOption(int index, List<String> slots) {}
    record Finish(String type, String race, int power, int critical) {}
    private final MainPhase rules;
    private final Map<String,JsonNode> catalog = new HashMap<>();
    private boolean isSet(Piece p){
        JsonNode c=data(p);
        if(c==null||!"魔法".equals(c.path("type").asText()))return false;
        for(JsonNode attr:c.path("attribute"))if("set".equals(attr.asText()))return true;
        return false;
    }
    private boolean finisher(Piece p){
        JsonNode c=data(p);
        return c!=null&&"必殺技".equals(c.path("type").asText())&&
            Set.of("CENTER_DAMAGE","DIRECT_DAMAGE","WIN_ATTACK","ITEM_ATTACK").contains(rule(p,"finish").path("type").asText());
    }
    SpecialCards(MainPhase rules) { this.rules=rules; }
    void register(JsonNode card) { catalog.put(card.path("id").asText(),card); }
    JsonNode data(Piece c) { return catalog.get(c.id()); }
    private JsonNode rule(Piece c, String key) { return data(c).path("battleRules").path(key); }
    private String name(Piece c) { return rules.stats(c).name(); }
    private boolean race(Piece c, String race) { return c!=null && rules.matches(c,race,false); }

    List<Visible> visible(Side s) {
        List<Visible> result=new ArrayList<>();
        for (int i=0; i<s.sets.size(); i++) {
            Placed p=s.sets.get(i);
            result.add(new Visible(p.card(),p.soul().size(),s.revealing==i ? p.soul() : List.of()));
        }
        return List.copyOf(result);
    }

    // 同じIDの永続効果は1回だけ加算。異なる設置魔法の補正は合算する。
    int powerBonus(Side s, Piece monster) {
        int power=0;
        Set<String> ids=new HashSet<>();
        for (Placed p:s.sets) {
            if (!ids.add(p.card().id())) continue;
            var aura=rule(p.card(),"aura");
            if (!aura.has("race") || race(monster,aura.path("race").asText())) power+=aura.path("power").asInt();
        }
        return power;
    }

    int linkTax(Side s, String slot) {
        var target=s.monsters.get(slot);
        if (target==null) return 0;
        for (Placed p:s.sets) {
            var tax=data(p.card()).path("setRules").path("linkTax");
            if (tax.isObject() && race(target.card(),tax.path("race").asText())) return tax.path("gauge").asInt();
        }
        return 0;
    }

    int linkDamage(Side s) {
        return s.sets.stream().mapToInt(p -> data(p.card()).path("setRules").path("linkKillDamage").asInt()).max().orElse(0);
    }

    boolean survive(Side s, Consumer<String> log) {
        for (int i=0; i<s.sets.size(); i++) {
            Placed p=s.sets.get(i);
            JsonNode lethal=rule(p.card(),"lethal");
            if (!"REVEAL_SURVIVE".equals(lethal.path("type").asText())) continue;
            s.sets.remove(i);
            s.drop.addAll(p.soul());
            s.drop.add(p.card());
            log.accept("「"+name(p.card())+"」を解決・公開したソウル "+names(p.soul()));
            if (p.soul().stream().noneMatch(c -> "魔法".equals(data(c).path("type").asText()))) return false;
            s.life=lethal.path("life").asInt();
            int count=Math.min(s.pile.size(),lethal.path("count").asInt());
            for (int n=0;n<count;n++) s.hand.add(s.pile.removeFirst());
            log.accept("ソウルに魔法あり・ライフ"+s.life+"で生存し"+count+"枚ドロー");
            return true;
        }
        return false;
    }

    private String names(List<Piece> cards) {
        return cards.stream().map(this::name).collect(Collectors.joining("、"));
    }

    Map<Integer,Plan> plans(Side s, Side foe, boolean main) {
        Map<Integer,Plan> out=new LinkedHashMap<>();
        for (int i=0;i<s.hand.size();i++) {
            Plan plan=plan(s,foe,s.hand.get(i),main);
            if (plan!=null) out.put(i,plan);
        }
        return Map.copyOf(out);
    }

    private Plan plan(Side s, Side foe, Piece card, boolean main) {
        if (!(main ? isSet(card) : finisher(card))) return null;
        JsonNode c=data(card), cost=c.path("cost"), set=c.path("setRules");
        int gauge=cost.path("gauge").asInt(-1), life=cost.path("life").asInt(-1);
        if (gauge<0 || life<0 || cost.size()!=2) return null;
        if (main) gauge=rules.spells.gaugeCost(s,c.path("world").asText(),gauge);
        String reason="";
        if (s.gauge<gauge) reason="ゲージが足りません";
        else if (s.life<=life) reason="ライフが足りません";
        else if (!main) reason=condition(s,foe,rule(card,"finish"));
        else if (set.path("unique").asBoolean() && s.sets.stream().anyMatch(p -> p.card().id().equals(card.id())))
            reason="すでに設置しています";
        return new Plan(main?"SET":"FINISH",gauge,life,reason);
    }

    private String condition(Side s, Side foe, JsonNode f) {
        boolean center=s.monsters.containsKey("center");
        String race=f.path("race").asText();
        int max=f.path("lifeMax").asInt();
        switch (f.path("type").asText()) {
            case "CENTER_DAMAGE" -> {
                if (!center || !race(s.monsters.get("center").card(),race)) return "自分のセンターに《"+race+"》が必要です";
            }
            case "DIRECT_DAMAGE" -> {
                if (foe.life>max) return "相手のライフが"+max+"以下のときに使用できます";
                if (center || foe.monsters.containsKey("center")) return "両方のセンターが空のときに使用できます";
            }
            case "WIN_ATTACK" -> {
                if (center) return "自分のセンターを空けてください";
                long count=s.drop.stream().filter(c -> race(c,race)).map(Piece::id).distinct().count();
                int min=f.path("minimum").asInt();
                if (count<min) return "ドロップの《"+race+"》が"+min+"種類必要です（現在"+count+"種類）";
                if (foe.life>max) return "相手のライフが"+max+"以下のときに使用できます";
                if (s.monsters.keySet().stream().noneMatch(k -> canFinish(s,k,finish(f))))
                    return "攻撃できるスタンド中の《"+race+"》がいません";
            }
            case "ITEM_ATTACK" -> {
                if (center) return "自分のセンターを空けてください";
                if (!race(s.item,race)) return "《"+race+"》の装備が必要です";
                if (!canFinish(s,"item",finish(f))) return "装備がレスト中または攻撃不可です";
            }
            default -> { return "未対応の必殺技です"; }
        }
        return "";
    }

    private Finish finish(JsonNode f) {
        return new Finish(f.path("type").asText(),f.path("race").asText(),f.path("power").asInt(),f.path("critical").asInt());
    }

    boolean canFinish(Side s,String slot,Finish f) {
        if (s.rested.contains(slot) || s.cannotAttack.contains(slot)) return false;
        if ("ITEM_ATTACK".equals(f.type())) return "item".equals(slot) && race(s.item,f.race());
        var m=s.monsters.get(slot);
        return m!=null && race(m.card(),f.race());
    }

    String use(Side s, Side foe, int index, boolean main, Combat combat, Consumer<String> log) {
        if (index<0 || index>=s.hand.size()) return "手札を選び直してください。";
        Piece card=s.hand.get(index);
        Plan plan=plan(s,foe,card,main);
        if (plan==null) return "このカードは使用できません。";
        if (!plan.reason().isEmpty()) return plan.reason();
        s.hand.remove(index);
        s.gauge-=plan.gauge();
        s.life-=plan.life();
        String title="「"+name(card)+"」（ゲージ"+plan.gauge()+"）";
        if (main) {
            if(combat.flow==null)install(s,card,title,log);
            else {
                log.accept(title+"を設置宣言");
                combat.flow.spell(s,card,()->install(s,card,title,log),()->s.drop.add(card));
            }
        } else {
            s.drop.add(card);
            JsonNode f=rule(card,"finish");
            log.accept(title+"を発動");
            switch (f.path("type").asText()) {
                case "CENTER_DAMAGE" -> combat.damage(foe,f.path("damage").asInt());
                case "DIRECT_DAMAGE" -> combat.damage(foe,f.path("damage").asInt(),true);
                default -> {
                    s.finish=finish(f);
                    log.accept("《"+s.finish.race()+"》1枚で必殺技の攻撃をしてください");
                }
            }
        }
        return "";
    }

    boolean canFreeSet(Side s,Piece card) {
        return isSet(card) && !(data(card).path("setRules").path("unique").asBoolean()
                && s.sets.stream().anyMatch(p->p.card().id().equals(card.id())));
    }

    void install(Side s,Piece card,String title,Consumer<String> log) {
        List<Piece> soul=new ArrayList<>();
        int n=data(card).path("setRules").path("soulFromDeck").asInt();
        while (soul.size()<n && !s.pile.isEmpty()) soul.add(s.pile.removeFirst());
        s.sets.add(new Placed(card,List.copyOf(soul)));
        log.accept(title+"を設置"+(soul.isEmpty()?"":"・裏向きソウル"+soul.size()+"枚"));
    }

    Map<Integer,Activation> activations(Side s) {
        Map<Integer,Activation> out=new LinkedHashMap<>();
        for (int i=0;i<s.sets.size();i++) {
            Piece card=s.sets.get(i).card();
            var active=rule(card,"setActive");
            if (!active.isObject()) continue;
            int gauge=active.path("gauge").asInt();
            String type=active.path("type").asText(), reason="";
            List<String> targets=List.of();
            if (s.usedSpells.contains(card.id())) reason="この起動効果は1ターンに1回です";
            else if (s.gauge<gauge) reason="ゲージが足りません";
            else if ("RETURN_RACE".equals(type)) {
                String race=active.path("race").asText();
                targets=Combat.ZONES.stream().filter(k -> s.monsters.containsKey(k) &&
                        race(s.monsters.get(k).card(),race) && !data(s.at(k)).path("cannotBounce").asBoolean()).toList();
                if (targets.isEmpty()) reason="手札に戻せる《"+race+"》がいません";
            } else if ("SOUL_CALL".equals(type)) {
                int max=active.path("lifeMax").asInt();
                if (s.life>max) reason="ライフ"+max+"以下で起動できます";
            } else if (!"PAY_HEAL".equals(type)) continue;
            out.put(i,new Activation(type,gauge,reason,targets));
        }
        return Map.copyOf(out);
    }

    String activate(Side s,int index,String target,Consumer<String> log) {
        Activation a=activations(s).get(index);
        if (a==null || s.revealing>=0) return "この設置魔法は起動できません。";
        if (!a.reason().isEmpty()) return a.reason();
        if (a.targets().isEmpty() ? !"".equals(target) : !a.targets().contains(target)) return "対象を選び直してください。";
        Placed p=s.sets.get(index);
        String title="「"+name(p.card())+"」";
        if ("SOUL_CALL".equals(a.type())) {
            s.revealing=index;
            log.accept(title+"のソウルを公開・"+names(p.soul()));
            return "";
        }
        s.gauge-=a.gauge();
        s.usedSpells.add(p.card().id());
        if ("RETURN_RACE".equals(a.type())) {
            var m=s.monsters.remove(target);
            s.rested.remove(target);
            s.strikes.remove(target);
            s.clear(target,m.card());
            s.drop.addAll(m.soul());
            s.hand.add(m.card());
            log.accept(title+"で「"+name(m.card())+"」を手札に戻しました");
        } else {
            int heal=rule(p.card(),"setActive").path("heal").asInt();
            s.life+=heal;
            log.accept(title+"でライフ＋"+heal+"（残り"+s.life+"）");
        }
        return "";
    }

    List<SoulOption> options(Side s) {
        if (s.revealing<0) return List.of();
        Placed p=s.sets.get(s.revealing);
        String race=rule(p.card(),"setActive").path("race").asText();
        List<SoulOption> out=new ArrayList<>();
        for (int i=0;i<p.soul().size();i++) {
            Piece c=p.soul().get(i);
            if (!rules.matches(c,race,true)) continue;
            var slots=rules.soulSlots(s,c);
            if (!slots.isEmpty()) out.add(new SoulOption(i,slots));
        }
        return List.copyOf(out);
    }

    String resolve(Side s,int index,String slot,Consumer<String> log) {
        if (s.revealing<0) return "公開中のソウルがありません。";
        Placed p=s.sets.get(s.revealing);
        if (index!=-1) {
            if (options(s).stream().noneMatch(o -> o.index()==index && o.slots().contains(slot)))
                return "コールするカードと枠を選び直してください。";
            String error=rules.callSoul(s,p.soul().get(index),slot,log);
            if (!error.isEmpty()) return error;
        } else if (!"".equals(slot)) return "選択を確認してください。";
        for (int i=0;i<p.soul().size();i++) if (i!=index) s.drop.add(p.soul().get(i));
        s.sets.remove(s.revealing);
        s.revealing=-1;
        s.drop.add(p.card());
        log.accept("「"+name(p.card())+"」と残りのソウルをドロップへ");
        return "";
    }
}
