package com.example.buddywars.websocket;

import com.example.buddywars.websocket.Opening.Piece;
import com.example.buddywars.websocket.Opening.Side;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import java.util.function.Consumer;
import org.slf4j.LoggerFactory;

/** 通常魔法。公開する候補と確定時の判定を同じ盤面から作る。 */
final class SpellPhase {
    record Target(boolean own, String slot) {}
    record Plan(String op, String reason, int gauge, int life, int discard, List<Target> targets,
                List<Integer> recoverable, int limit) {}
    record Choice(int targetIndex, List<Integer> discard, List<Integer> recover) {}
    private record Cost(int gauge, int life, int discard) {}
    private record Discount(String world, int gauge) {}
    private enum Kind {
        STUDIO, RECOVER_RACE, RECOVER_MONSTER, CLEAR_DEFENSE, DESTROY_FOE, DESTROY_SIZE, DESTROY_ITEM,
        EMPTY_DESTROY, DRAW_ONCE, BUDDY_CHARGE, HEAL, DAMAGE, DRAW, CLEAR_AND_LOCK, HEAL_AND_CHARGE
    }
    private record Effect(Kind type, String race, int count, int bonus, int size, int defenseMax) {}
    private record Spell(String world, Cost cost, Effect effect) {}
    private final Map<String,Spell> spells = new HashMap<>();
    private final Map<String,Discount> discounts = new HashMap<>();
    private final MainPhase rules;

    SpellPhase(MainPhase rules) { this.rules = rules; }

    void register(ObjectMapper mapper, JsonNode card) {
        String id = card.path("id").asText();
        JsonNode battle = card.path("battleRules"), passive = battle.path("passive");
        if ("SPELL_DISCOUNT".equals(passive.path("type").asText()))
            discounts.put(id,new Discount(passive.path("world").asText(),passive.path("gauge").asInt()));
        if (!"魔法".equals(card.path("type").asText()) || battle.hasNonNull("counter")) return;
        for (var a : card.path("attribute")) if (Set.of("set","counter").contains(a.asText())) return;
        try {
            Cost cost = mapper.treeToValue(card.path("cost"),Cost.class);
            Effect effect = parse(mapper,card);
            if (cost==null || cost.gauge()<0 || cost.life()<0 || cost.discard()<0 || cost.discard()>10
                    || effect==null || effect.type()==null || effect.count()<0 || effect.bonus()<0)
                throw new IllegalArgumentException();
            spells.put(id,new Spell(card.path("world").asText(),cost,effect));
        } catch (JsonProcessingException | IllegalArgumentException ex) {
            LoggerFactory.getLogger(SpellPhase.class).warn("未対応の通常魔法 {}",id);
        }
    }

    // カード一覧には cast、単一ステップの effects、複合 actions の3形式がある。
    private static Effect parse(ObjectMapper mapper, JsonNode c) throws JsonProcessingException {
        JsonNode cast = c.path("battleRules").path("cast"), effects = c.path("effects"), actions = c.path("actions");
        if (cast.isObject() && !c.hasNonNull("actions") && !c.hasNonNull("effects")) {
            Effect rule = mapper.treeToValue(cast,Effect.class);
            if (rule.type()==null) return null;
            boolean supported = switch (rule.type()) {
                case RECOVER_RACE -> rule.race()!=null && rule.count()>0 && rule.count()<=10;
                case RECOVER_MONSTER -> rule.race()!=null;
                case CLEAR_DEFENSE -> cast.path("defenseMax").isInt() && rule.defenseMax()>=0;
                case DESTROY_SIZE -> cast.path("size").isInt() && rule.size()>=0 && rule.size()<=3;
                case DESTROY_ITEM, DESTROY_FOE, EMPTY_DESTROY -> true;
                case DRAW_ONCE, BUDDY_CHARGE -> rule.count()>0;
                default -> false;
            };
            return supported ? rule : null;
        }
        if(effects.isArray()&&!effects.isEmpty()&&effects.size()<=8&&!cast.isObject()&&!c.hasNonNull("actions")){
            for(JsonNode r:effects)if(!"CAST".equals(r.path("event").asText())||!ToolEffects.supported(r))return null;
            if(effects.size()>1)return new Effect(Kind.STUDIO,null,0,0,0,0);
        }
        if (effects.size()==1 && !c.hasNonNull("actions") && !cast.isObject()) {
            JsonNode e = effects.path(0), step = e.path("steps").path(0);
            if(!"CAST".equals(e.path("event").asText())||!ToolEffects.supported(e))return null;
            String t=step.path("type").asText();
            if(!e.path("optional").asBoolean() && "NONE".equals(e.path("limit").asText()) &&
                    e.path("conditions").isEmpty() && e.path("steps").size()==1 &&
                    e.path("cost").path("gauge").asInt()+e.path("cost").path("life").asInt()+e.path("cost").path("discard").asInt()==0 &&
                    Set.of("DRAW","DAMAGE","HEAL").contains(t))
                return new Effect(Kind.valueOf(t),null,step.path("count").asInt(),0,0,0);
            return new Effect(Kind.STUDIO,null,0,0,0,0);
        }
        if (actions.size()!=2 || c.hasNonNull("effects") || cast.isObject()) return null;
        JsonNode a = actions.path(0), b = actions.path(1);
        String pair = a.path("type").asText()+"/"+b.path("type").asText();
        if ("BT01/0010".equals(c.path("id").asText()) && "DESTROY/CANNOT_ATTACK".equals(pair))
            return new Effect(Kind.CLEAR_AND_LOCK,null,0,0,0,0);
        if ("OR01/0004".equals(c.path("id").asText()) && "GAIN_LIFE/PUT_IN_GAUGE".equals(pair))
            return new Effect(Kind.HEAL_AND_CHARGE,null,a.path("count").asInt(-1),b.path("target").path("count").asInt(-1),0,0);
        return null;
    }

    Map<Integer,Plan> plans(Side self, Side foe) {
        Map<Integer,Plan> out = new LinkedHashMap<>();
        for (int i=0; i<self.hand.size(); i++) {
            Piece card = self.hand.get(i);
            Spell s = spells.get(card.id());
            if (s!=null) out.put(i,plan(self,foe,card,s));
        }
        return Map.copyOf(out);
    }

    int gaugeCost(Side self, String world, int base) {
        int discount = self.monsters.values().stream().map(m -> discounts.get(m.card().id()))
                .filter(d -> d!=null && d.world().equals(world)).mapToInt(Discount::gauge).max().orElse(0);
        return Math.max(0,base-discount);
    }

    private Plan plan(Side self, Side foe, Piece card, Spell spell) {
        Cost cost = spell.cost();
        Effect e = spell.effect();
        int gauge = gaugeCost(self,spell.world(),cost.gauge());
        List<Target> targets = new ArrayList<>();
        List<Integer> recoverable = new ArrayList<>();
        String reason = "";
        int limit = 0;
        if (self.gauge<gauge) reason = "ゲージが足りません";
        else if (self.life<=cost.life()) reason = "ライフが足りません";
        else if (self.hand.size()-1<cost.discard()) reason = "捨てる手札が足りません";
        else switch (e.type()) {
            case RECOVER_MONSTER, RECOVER_RACE -> {
                boolean monster = e.type()==Kind.RECOVER_MONSTER;
                for (int i=0; i<self.drop.size(); i++)
                    if (rules.matches(self.drop.get(i),e.race(),monster)) recoverable.add(i);
                limit = Math.min(monster ? 1 : e.count(),recoverable.size());
                if (limit==0) reason = "ドロップに《"+e.race()+"》の対象がありません";
            }
            case DRAW_ONCE -> {
                if (self.usedSpells.contains(card.id())) reason = "この魔法は1ターンに1回だけ使えます";
            }
            case CLEAR_DEFENSE -> {
                if (foe.monsters.values().stream().noneMatch(m -> rules.stats(m.card()).defense()<=e.defenseMax()))
                    reason = "相手の場に防御力"+e.defenseMax()+"以下のモンスターがいません";
            }
            case DESTROY_SIZE, EMPTY_DESTROY, DESTROY_FOE, DESTROY_ITEM -> {
                if (e.type()==Kind.EMPTY_DESTROY && self.monsters.containsKey("center")) {
                    reason = "自分のセンターにモンスターがいます";
                    break;
                }
                for (Side side : List.of(self,foe)) {
                    if (side==self && e.type()==Kind.DESTROY_FOE) continue;
                    if (e.type()==Kind.DESTROY_ITEM) {
                        if (side.item!=null) targets.add(new Target(side==self,"item"));
                        continue;
                    }
                    for (String slot : Combat.ZONES) {
                        var m = side.monsters.get(slot);
                        if (m!=null && (e.type()!=Kind.DESTROY_SIZE || rules.size(m)==e.size()))
                            targets.add(new Target(side==self,slot));
                    }
                }
                if (targets.isEmpty()) reason = switch (e.type()) {
                    case DESTROY_ITEM -> "場にアイテムがありません";
                    case DESTROY_SIZE -> "場にサイズ"+e.size()+"のモンスターがいません";
                    case DESTROY_FOE -> "相手の場にモンスターがいません";
                    default -> "場にモンスターがいません";
                };
            }
            default -> {}
        }
        return new Plan("CAST",reason,gauge,cost.life(),cost.discard(),List.copyOf(targets),List.copyOf(recoverable),limit);
    }

    Plan handPlan(Side self,Side foe,Piece card,boolean free){
        Spell spell=spells.get(card.id());
        if(spell==null)return null;
        return plan(self,foe,card,free?new Spell(spell.world(),new Cost(0,0,0),spell.effect()):spell);
    }
    String cast(Side self, Side foe, int index, Choice choice, Combat combat, Consumer<String> log) {
        return fromHand(self,foe,index,choice,combat,log,false);
    }
    String fromHand(Side self,Side foe,int index,Choice choice,Combat combat,Consumer<String> log,boolean free){
        if (index<0 || index>=self.hand.size()) return "手札を選び直してください。";
        Piece card = self.hand.get(index);
        Spell spell = spells.get(card.id());
        if (spell==null || choice==null) return "この魔法は使用できません。";
        if(spell.effect().type()==Kind.STUDIO&&combat.flow==null)return "効果の解決に対戦ルームが必要です。";
        Plan p = handPlan(self,foe,card,free);
        if (!p.reason().isEmpty()) return p.reason();
        int t = choice.targetIndex();
        if (p.targets().isEmpty() ? t!=-1 : t<0 || t>=p.targets().size()) return "対象を選び直してください。";
        List<Integer> discard = choice.discard(), recover = choice.recover();
        if (discard.size()!=p.discard() || new HashSet<>(discard).size()!=discard.size()
                || discard.stream().anyMatch(i -> i==index || i<0 || i>=self.hand.size())) return "捨てる手札を選び直してください。";
        if (recover.size()>p.limit() || new HashSet<>(recover).size()!=recover.size()
                || !p.recoverable().containsAll(recover)) return "回収するカードを選び直してください。";

        // 全選択を検証して支払い、対抗の解決後に効果を適用する。手札番号・ドロー内容は公開しない。
        self.gauge -= p.gauge();
        self.life -= p.life();
        for (int i=self.hand.size()-1; i>=0; i--) {
            if (i==index) self.hand.remove(i);
            else if (discard.contains(i)) self.drop.add(self.hand.remove(i));
        }
        self.drop.add(card);
        String name = "「"+rules.stats(card).name()+"」";
        log.accept(name+"を使用（ゲージ"+p.gauge()+"・ライフ"+p.life()+(discard.isEmpty()?"":"・手札"+discard.size()+"枚")+"）");
        Target target=t<0?null:p.targets().get(t);
        Piece expected=target==null?null:(target.own()?self:foe).at(target.slot());
        List<Piece> selected=recover.stream().map(self.drop::get).toList();
        Runnable apply=()->resolve(self,foe,card,spell.effect(),target,expected,selected,name,combat,log);
        if(combat.flow==null)apply.run();
        else combat.flow.spell(self,card,apply,CardEffects.DONE);
        return "";
    }

    private void resolve(Side self,Side foe,Piece card,Effect e,Target target,Piece expected,
                         List<Piece> recovered,String name,Combat combat,Consumer<String> log) {
        switch (e.type()) {
            case STUDIO -> combat.flow.trigger(self,card,"CAST");
            case RECOVER_RACE, RECOVER_MONSTER -> {
                for (Piece selected:recovered) {
                    int i=Decisions.indexOf(self.drop,selected);
                    if(i<0)continue;
                    self.drop.remove(i);
                    self.hand.add(selected);
                    log.accept("「"+rules.stats(selected).name()+"」をドロップから手札へ");
                }
            }
            case DESTROY_SIZE, DESTROY_FOE, EMPTY_DESTROY, DESTROY_ITEM -> {
                Side owner = target.own() ? self : foe;
                if(owner.at(target.slot())!=expected) {log.accept("対象が場を離れたため不発");return;}
                if ("item".equals(target.slot())) {
                    log.accept("「"+rules.stats(owner.item).name()+"」を破壊");
                    owner.drop.add(owner.item);
                    owner.clear("item",owner.item);
                    owner.item = null;
                    owner.rested.remove("item");
                    owner.strikes.remove("item");
                } else combat.destroy(owner,target.slot());
            }
            case CLEAR_DEFENSE, CLEAR_AND_LOCK -> {
                for (String slot : Combat.ZONES) {
                    var m = foe.monsters.get(slot);
                    if (m!=null && (e.type()==Kind.CLEAR_AND_LOCK || rules.stats(m.card()).defense()<=e.defenseMax()))
                        combat.destroy(foe,slot);
                }
                if (e.type()==Kind.CLEAR_AND_LOCK && !self.monsters.isEmpty()) {
                    self.cannotAttack.addAll(self.monsters.keySet());
                    log.accept("現在の自分のモンスターはこのターン攻撃不可");
                }
            }
            case DRAW, DRAW_ONCE -> {
                if (e.type()==Kind.DRAW_ONCE) self.usedSpells.add(card.id());
                int n = Math.min(e.count(),self.pile.size());
                for (int i=0; i<n; i++) self.hand.add(self.pile.removeFirst());
                log.accept(name+"で"+n+"枚ドロー");
            }
            case DAMAGE -> combat.damage(foe,e.count());
            case HEAL, HEAL_AND_CHARGE -> {
                self.life += e.count();
                log.accept(name+"でライフ＋"+e.count()+"（残り"+self.life+"）");
                if (e.type()==Kind.HEAL_AND_CHARGE) charge(self,e.bonus(),log);
            }
            case BUDDY_CHARGE -> {
                boolean buddy = self.monsters.values().stream().anyMatch(m -> m.card().id().equals(self.buddyId));
                charge(self,e.count()+(buddy ? e.bonus() : 0),log);
            }
        }
    }

    private static void charge(Side s, int count, Consumer<String> log) {
        int n = Math.min(count,s.pile.size());
        for (int i=0; i<n; i++) s.pile.removeFirst();
        s.gauge += n;
        log.accept("山札からゲージ＋"+n+"（合計"+s.gauge+"）");
    }
}
