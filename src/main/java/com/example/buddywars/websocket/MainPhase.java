package com.example.buddywars.websocket;

import com.example.buddywars.websocket.Opening.Piece;
import com.example.buddywars.websocket.Opening.Side;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.core.io.ClassPathResource;
import org.slf4j.LoggerFactory;

import java.io.IOException;
import java.util.*;
import java.util.function.Consumer;
import java.util.stream.IntStream;

/** コールと装備。候補の生成と確定に同じサーバー側の判定を使用する。 */
final class MainPhase {
    private static final List<String> SLOTS = List.of("left", "center", "right");
    private static final Map<String,String> LABEL = Map.of("left","レフト","center","センター","right","ライト");

    record Monster(Piece card, List<Piece> soul) {}
    record PublicMonster(Piece card, int soulCount, int powerBonus, int defenseBonus, boolean retaliation) {}
    record Target(String slot, List<String> release) {}
    record Plan(String op, String reason, List<Target> targets, List<Integer> soulChoices, int discard) {}
    record Choice(int targetIndex, boolean replace, int soulIndex, List<Integer> discard) {}
    private record Cost(int gauge, int life, int discard, int sacrifice, int destroyOwnSize,
                        int soulFromDeck, String soulFromDropRace) {}
    private record Requirement(String dropRace, int minDistinct) {}
    private record Rule(String name, String type, int size, Set<String> races, Cost cost, Requirement requirement, Combat.Stats stats) {}
    private final Map<String,Rule> rules;
    final SpecialCards special = new SpecialCards(this);
    final SpellPhase spells = new SpellPhase(this);

    MainPhase() { this(readCatalog()); }

    static JsonNode readCatalog(){
        try (var in = new ClassPathResource("static/data/cards.json").getInputStream()) {
            return new ObjectMapper().readTree(in);
        } catch(IOException e) {
            throw new IllegalStateException("対戦用カード定義を読み込めません。",e);
        }
    }

    MainPhase(JsonNode catalog) {
        ObjectMapper mapper = new ObjectMapper();
        Map<String,Rule> result = new HashMap<>();
        for (JsonNode card : catalog) {
            Set<String> races = new HashSet<>();
            card.path("race").forEach(r -> races.add(r.asText()));
            String type = card.path("type").asText();
            spells.register(mapper,card);
            special.register(card);
            Cost cost = null;
            Requirement requirement = null;
            if (type.equals("モンスター") || type.equals("アイテム")) {
                try {
                    if (card.hasNonNull("callCondition"))
                        requirement = mapper.treeToValue(card.get("callCondition"), Requirement.class);
                    Cost value = mapper.treeToValue(card.hasNonNull("cost") ? card.get("cost") : mapper.createObjectNode(), Cost.class);
                    if (value.gauge()<0 || value.life()<0 || value.discard()<0 || value.discard()>10 ||
                            value.sacrifice()<0 || value.sacrifice()>1 || value.destroyOwnSize()<0 ||
                            value.destroyOwnSize()>3 || value.soulFromDeck()<0 || value.soulFromDeck()>20 ||
                            (value.sacrifice()>0 && value.destroyOwnSize()>0) ||
                            (type.equals("モンスター") && (!card.path("size").isInt() || card.get("size").intValue()<0 ||
                                    card.get("size").intValue()>3 || value.discard()!=0)) ||
                            (type.equals("アイテム") && (value.sacrifice()!=0 || value.soulFromDeck()!=0 ||
                                    value.destroyOwnSize()!=0 || value.soulFromDropRace()!=null || requirement!=null)) ||
                            (requirement!=null && (requirement.dropRace()==null || requirement.minDistinct()<1)))
                        throw new IllegalArgumentException();
                    cost = value;
                } catch (JsonProcessingException | IllegalArgumentException ex) {
                    // 後から追加した未対応のコストを無料にせず、このカードだけを使用不可にする。
                    LoggerFactory.getLogger(MainPhase.class).warn("未対応のカード定義 {}",card.path("id").asText());
                }
            }
            result.put(card.path("id").asText(), new Rule(card.path("name").asText(), type,
                    card.path("size").asInt(0), Set.copyOf(races), cost, requirement, combatStats(card)));
        }
        rules = Map.copyOf(result);
    }

    private static int stat(JsonNode n) {
        return "∞".equals(n.asText()) ? 999999 : Math.max(0,n.asInt());
    }

    private static Combat.Stats combatStats(JsonNode card) {
        Set<String> abilities = new HashSet<>();
        card.path("attribute").forEach(a -> abilities.add(a.asText()));
        JsonNode passive = card.path("battleRules").path("passive");
        boolean protects = "PROTECT".equals(passive.path("type").asText());
        if (protects) abilities.add("protect");
        return new Combat.Stats(card.path("name").asText(),stat(card.path("power")),stat(card.path("defense")),
                stat(card.path("critical")),Set.copyOf(abilities),protects ? stat(passive.path("reduction")) : 0);
    }
    Combat.Stats stats(Piece p) { return rule(p).stats(); }

    private Rule rule(Piece p) { return rules.get(p.id()); }
    boolean matches(Piece p, String race, boolean monsterOnly) {
        Rule r = rule(p);
        return r != null && (!monsterOnly || "モンスター".equals(r.type())) && r.races().contains(race);
    }
    int size(Monster m) { return rule(m.card()).size(); }
    int total(Side side) { return side.monsters.values().stream().mapToInt(this::size).sum(); }

    // ソウルの中身と未使用の手札は公開しない。
    Map<String, PublicMonster> publicField(Side side) {
        Map<String,PublicMonster> field = new HashMap<>();
        side.monsters.forEach((slot,m) -> field.put(slot, new PublicMonster(m.card(),m.soul().size(),special.powerBonus(side,m.card())+side.mod(m.card()).power(),
                side.mod(m.card()).defense(),side.mod(m.card()).retaliation())));
        return Map.copyOf(field);
    }

    private static Piece source(Side side, int index) {
        return index >= 0 && index < side.hand.size() ? side.hand.get(index) : null;
    }

    Map<Integer,Plan> plans(Side side) {
        Map<Integer,Plan> result = new LinkedHashMap<>();
        for (int i = 0; i < side.hand.size(); i++) {
            Plan p = plan(side,i);
            if (p != null) result.put(i,p);
        }
        return Map.copyOf(result);
    }

    private static Plan blocked(String op, String reason) {
        return new Plan(op,reason,List.of(),List.of(),0);
    }

    Plan plan(Side s, int index) {
        return plan(s,index,source(s,index));
    }

    private static final Cost FREE=new Cost(0,0,0,0,0,0,null);
    Plan handPlan(Side s,int index,boolean free){return plan(s,index,source(s,index),free);}
    private Plan plan(Side s, int index, Piece p) {return plan(s,index,p,false);}
    private Plan plan(Side s, int index, Piece p,boolean free) {
        if (p == null) return null;
        Rule r = rule(p);
        if (r == null || r.cost() == null) return null;
        Cost cost = free ? FREE : r.cost();
        boolean equip = r.type().equals("アイテム");
        String op = equip ? "EQUIP" : "CALL";
        if (s.gauge < cost.gauge()) return blocked(op,"ゲージが足りません");
        if (s.life <= cost.life()) return blocked(op,"ライフが足りません");
        if (equip) {
            if (s.item != null) return blocked(op,"すでに装備しています");
            if (s.hand.size() <= cost.discard()) return blocked(op,"捨てる手札が足りません");
            return new Plan(op,"",List.of(new Target("item",List.of())),List.of(),cost.discard());
        }
        Requirement q = r.requirement();
        if (q != null && s.drop.stream().filter(a -> rule(a).races().contains(q.dropRace()))
                .map(Piece::id).distinct().count() < q.minDistinct())
            return blocked(op,"ドロップの《"+q.dropRace()+"》が"+q.minDistinct()+"種類必要です");
        List<Integer> soul = List.of();
        if (cost.soulFromDropRace() != null) {
            soul = IntStream.range(0,s.drop.size())
                    .filter(i -> rule(s.drop.get(i)).races().contains(cost.soulFromDropRace())).boxed().toList();
            if (soul.isEmpty()) return blocked(op,"ドロップに《"+cost.soulFromDropRace()+"》がありません");
        }
        if (s.pile.size() < cost.soulFromDeck()) return blocked(op,"ソウルに入れる山札が足りません");
        List<List<String>> payments = payments(s,cost);
        if (payments.isEmpty()) return blocked(op,cost.sacrifice()>0 ? "場のモンスターが必要です" :
                "破壊するモンスターの合計サイズが"+cost.destroyOwnSize()+"必要です");
        List<Target> targets = new ArrayList<>();
        for (String slot : SLOTS) {
            for (List<String> release : payments) {
                // 入れ替えと追加コストの対象が重なる場合も、同じカードは一度だけ除く。
                int next = r.size();
                for (var entry : s.monsters.entrySet())
                    if (!slot.equals(entry.getKey()) && !release.contains(entry.getKey())) next += size(entry.getValue());
                if (next <= 3) targets.add(new Target(slot,release));
            }
        }
        return targets.isEmpty() ? blocked(op,"合計サイズが3を超えます")
                : new Plan(op,"",List.copyOf(targets),soul,0);
    }

    private List<List<String>> payments(Side s, Cost cost) {
        if (cost.sacrifice() == 0 && cost.destroyOwnSize() == 0) return List.of(List.of());
        List<List<String>> result = new ArrayList<>();
        List<String> occupied = SLOTS.stream().filter(s.monsters::containsKey).toList();
        // 場は最大3枠。支払いに必要な組み合わせだけを提示する。
        for (int mask=1; mask < (1 << occupied.size()); mask++) {
            List<String> chosen = new ArrayList<>();
            int sum = 0;
            for (int i=0; i<occupied.size(); i++) {
                if ((mask & (1 << i)) == 0) continue;
                String slot = occupied.get(i);
                chosen.add(slot);
                sum += size(s.monsters.get(slot));
            }
            if (cost.sacrifice() > 0) {
                if (chosen.size() != cost.sacrifice()) continue;
            } else if (sum < cost.destroyOwnSize() || chosen.stream().anyMatch(k -> size(s.monsters.get(k)) == 0)) {
                continue;
            }
            result.add(List.copyOf(chosen));
        }
        return result;
    }

    String place(Side s, String op, int index, Choice choice, Consumer<String> log) {
        return place(s,op,index,choice,log,source(s,index),null);
    }

    String declare(Side s,String op,int index,Choice choice,Consumer<String> log,Reactions flow) {
        return place(s,op,index,choice,log,source(s,index),flow);
    }

    // 公開後のソウルからのコールにも通常コールのサイズ、入れ替え、追加コストを適用。
    List<String> soulSlots(Side s, Piece card) {
        Plan plan = plan(s,-2,card);
        if (plan==null || !plan.reason().isEmpty() || !plan.op().equals("CALL") || !plan.soulChoices().isEmpty())
            return List.of();
        return plan.targets().stream().filter(t -> t.release().isEmpty()).map(Target::slot).toList();
    }

    String callSoul(Side s, Piece card, String slot, Consumer<String> log) {
        List<String> slots = soulSlots(s,card);
        if (!slots.contains(slot)) return "コール先を選び直してください。";
        Choice choice = new Choice(slots.indexOf(slot),s.monsters.containsKey(slot),-1,List.of());
        return place(s,"CALL",-2,choice,log,card,null);
    }

    private String place(Side s, String op, int index, Choice choice, Consumer<String> log, Piece card, Reactions flow) {
        return place(s,op,index,choice,log,card,flow,false);
    }
    String fromHand(Side s,int i,Choice choice,Consumer<String> log,Reactions flow,boolean free){
        return place(s,"CALL",i,choice,log,source(s,i),flow,free);
    }
    private String place(Side s,String op,int index,Choice choice,Consumer<String> log,Piece card,Reactions flow,boolean free){
        Plan plan = plan(s,index,card,free);
        boolean buddyCall="CALL_BUDDY".equals(op);
        if (plan==null) return "このカードは選べません。";
        if (buddyCall) {
            if (index<0 || !"CALL".equals(plan.op()) || !card.id().equals(s.buddyId) || s.buddyUsed)
                return "手札から未使用のバディを選んでください。";
        } else if (!op.equals(plan.op())) return "このカードは選べません。";
        if (!plan.reason().isEmpty()) return plan.reason();
        if (choice == null || choice.targetIndex()<0 || choice.targetIndex()>=plan.targets().size())
            return "配置先を選び直してください。";
        Target target = plan.targets().get(choice.targetIndex());
        String slot = target.slot();
        if (s.monsters.containsKey(slot) != choice.replace()) return "入れ替えを確認してください。";
        if (plan.soulChoices().isEmpty() ? choice.soulIndex()!=-1 : !plan.soulChoices().contains(choice.soulIndex()))
            return "ソウルに入れるカードを選び直してください。";
        List<Integer> discard = choice.discard();
        if (discard.size()!=plan.discard() || new HashSet<>(discard).size()!=discard.size() ||
                discard.stream().anyMatch(i -> i==index || i<0 || i>=s.hand.size()))
            return "捨てる手札を選び直してください。";

        // 検証完了まで手札・場・コスト・ログには触れない。
        Rule r = rule(card);
        Cost cost = free ? FREE : r.cost();
        s.gauge -= cost.gauge();
        s.life -= cost.life();
        if (index>=0) {
            for (int i=s.hand.size()-1; i>=0; i--) {
                if (i == index) s.hand.remove(i);
                else if (discard.contains(i)) s.drop.add(s.hand.remove(i));
            }
        }
        String paid = "（ゲージ"+cost.gauge()+"・ライフ"+cost.life()+"）";
        if (op.equals("EQUIP")) {
            s.item = card;
            log.accept("「"+r.name()+"」を装備"+paid+(discard.isEmpty()?"":"・手札"+discard.size()+"枚をドロップ"));
        } else {
            Piece selected=choice.soulIndex()>=0?s.drop.get(choice.soulIndex()):null;
            List<Piece> releases=target.release().stream().map(s::at).toList();
            Runnable complete=()->{
                int soulIndex=Decisions.indexOf(s.drop,selected);
                int sizeAfter=total(s)+r.size();
                for(String k:SLOTS) if(s.at(k)!=null && (slot.equals(k) || target.release().contains(k)))sizeAfter-=size(s.monsters.get(k));
                if(sizeAfter>3 || (selected!=null && soulIndex<0) || s.pile.size()<cost.soulFromDeck() ||
                        IntStream.range(0,releases.size()).anyMatch(i->s.at(target.release().get(i))!=releases.get(i))){
                    s.drop.add(card);
                    log.accept("コール条件が変わったためドロップへ");
                    return;
                }
                List<Piece> soul = new ArrayList<>();
                if (selected!=null) soul.add(s.drop.remove(soulIndex));
                for (int i=0; i<cost.soulFromDeck(); i++) soul.add(s.pile.removeFirst());
                for (String key : target.release()) {
                    if(flow!=null && cost.destroyOwnSize()>0)flow.destroyed(s,s.at(key));
                    remove(s,key,log,cost.destroyOwnSize()>0?"破壊":"コストでドロップへ");
                }
                remove(s,slot,log,"入れ替えでドロップへ");
                s.monsters.put(slot,new Monster(card,List.copyOf(soul)));
                log.accept("「"+r.name()+"」を"+LABEL.get(slot)+"に"+(buddyCall?"バディ":"")+"コール"+paid
                        +(soul.isEmpty()?"":"・ソウル"+soul.size()+"枚"));
                if(buddyCall) {
                    s.buddyUsed=true;
                    s.life++;
                    log.accept("バディギフト　ライフ＋1（残り"+s.life+"）");
                }
            };
            if(flow==null)complete.run();
            else flow.declareCall(s,card,slot,buddyCall,complete);
        }
        return "";
    }

    private void remove(Side side, String slot, Consumer<String> log, String reason) {
        Monster old = side.monsters.remove(slot);
        if (old == null) return;
        side.clear(slot,old.card());
        side.drop.add(old.card());
        side.drop.addAll(old.soul());
        log.accept(LABEL.get(slot)+"の「"+rule(old.card()).name()+"」を"+reason);
    }
}
