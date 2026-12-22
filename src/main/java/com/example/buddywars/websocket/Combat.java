package com.example.buddywars.websocket;

import com.example.buddywars.websocket.Opening.Piece;
import com.example.buddywars.websocket.Opening.Side;
import java.util.*;
import java.util.function.Consumer;
import java.util.stream.Collectors;

/** 1試合のアタックフェイズ。受信した枠を検証し、サーバーのカード定義だけで解決する。 */
final class Combat {
    static final List<String> ZONES = List.of("left","center","right","item");
    static final long REPLY_MS = 30_000;
    record Stats(String name, int power, int defense, int critical, Set<String> abilities, int reduction) {
        boolean has(String ability) { return abilities.contains(ability); }
    }
    record Event(int number, List<String> sources, String target, String result) {}
    record View(List<String> ready, List<String> targets, List<String> rested, List<String> opponentRested,
                List<String> retaliation, long remainingMs, Event last, Map<String,Integer> linkTax) {}

    private final MainPhase rules;
    private final Consumer<String> log;
    private Event last;
    private boolean dealtDamage;
    boolean dealtDamage() { return dealtDamage; }
    private List<String> retaliation = List.of();
    private long deadline, frozen;

    Combat(MainPhase rules, Consumer<String> log) {
        this.rules = rules;
        this.log = log;
    }

    void startTurn(Side active) {
        last = null;
        active.strikes.clear();
        active.rested.clear();
    }

    Reactions flow;
    Stats stats(Side s, String zone) {
        Piece card = zone.equals("item") ? s.item : s.monsters.containsKey(zone) ? s.monsters.get(zone).card() : null;
        if (card==null) return null;
        Stats base=rules.stats(card);
        boolean weapon=zone.equals("item") && s.finish!=null && "ITEM_ATTACK".equals(s.finish.type());
        int bonus=weapon ? s.finish.power() : zone.equals("item") ? 0 : rules.special.powerBonus(s,card);
        var mod=s.mod(card);
        bonus+=mod.power();
        if (!weapon && bonus==0 && mod.defense()==0 && !mod.retaliation()) return base;
        Set<String> abilities=new HashSet<>(base.abilities());
        if (weapon) abilities.add("penetrate");
        if(mod.retaliation())abilities.add("counterattack");
        return new Stats(base.name(),base.power()+bonus,base.defense()+mod.defense(),base.critical()+(weapon?s.finish.critical():0),
                Set.copyOf(abilities),base.reduction());
    }

    private List<String> ready(Side active, boolean firstTurn) {
        if (waiting()) return List.of();
        if (active.finish!=null)
            return ZONES.stream().filter(k -> rules.special.canFinish(active,k,active.finish)).toList();
        if (firstTurn && last!=null) return List.of();
        return ZONES.stream().filter(k -> {
            Stats c = stats(active,k);
            return c != null && !active.rested.contains(k) && !active.cannotAttack.contains(k)
                    && !(k.equals("item") && active.monsters.containsKey("center"))
                    && active.strikes.getOrDefault(k,0)<(c.has("doubleattack") ? 2 : 1);
        }).toList();
    }

    private List<String> targets(Side defender) {
        List<String> out = new ArrayList<>();
        for (String k : ZONES) if (!k.equals("item") && defender.monsters.containsKey(k)) out.add(k);
        if (!defender.monsters.containsKey("center")) out.add("player");
        return List.copyOf(out);
    }

    View view(Side self, Side opponent, boolean canAttack, boolean firstTurn, long now) {
        List<String> eligible = canAttack ? ready(self,firstTurn) : List.of();
        Map<String,Integer> taxes=new HashMap<>();
        if (eligible.size()>1 && self.finish==null) for (String k:ZONES) {
            int tax=rules.special.linkTax(opponent,k);
            if (tax>0) taxes.put(k,tax);
        }
        return new View(eligible,eligible.isEmpty()?List.of():targets(opponent),
                List.copyOf(self.rested),List.copyOf(opponent.rested),retaliation,
                frozen>0 ? frozen : Math.max(0,deadline-now),last,Map.copyOf(taxes));
    }

    String attack(Side active, Side defender, boolean firstTurn, List<String> slots, String target, long now) {
        return attack(active,defender,firstTurn,slots,target,now,null);
    }

    String attack(Side active, Side defender, boolean firstTurn, List<String> slots, String target, long now, Boolean payTax) {
        if (slots == null || slots.isEmpty() || slots.size()>ZONES.size() || new HashSet<>(slots).size()!=slots.size()
                || !ready(active,firstTurn).containsAll(slots)) return "攻撃元・レスト・攻撃回数を確認してください。";
        if (target==null || !targets(defender).contains(target)) return "攻撃対象を選び直してください。";
        if (active.finish!=null && slots.size()!=1) return "必殺技での連携攻撃はできません。";
        int tax=slots.size()>1 ? rules.special.linkTax(defender,target) : 0;
        if (tax>0 && active.gauge>=tax && payTax==null) return "連携攻撃のゲージ支払いを選んでください。";
        dealtDamage=false;
        List<Stats> cards = slots.stream().map(k -> stats(active,k)).toList();
        String names = cards.stream().map(Stats::name).collect(Collectors.joining(" ＋ "));
        boolean direct = target.equals("player");
        Stats guard = direct ? null : stats(defender,target);
        String action = slots.size()>1 ? "連携攻撃" : direct ? "直接攻撃" : "攻撃";
        log.accept(action+"　"+names+" → "+(direct ? "相手プレイヤー" : guard.name()));
        for (String k : slots) {
            int n = active.strikes.merge(k,1,Integer::sum);
            if (n>=2 || !stats(active,k).has("doubleattack")) active.rested.add(k);
        }
        int number = last==null ? 1 : last.number()+1;
        if (tax>0) {
            if (!Boolean.TRUE.equals(payTax) || active.gauge<tax) {
                String message="サイドチャネル攻撃で連携攻撃を無効化（回数消費）";
                log.accept(message);
                last=new Event(number,List.copyOf(slots),target,message);
                return "";
            }
            active.gauge-=tax;
            log.accept("サイドチャネル攻撃・ゲージ"+tax+"を支払い");
        }
        if(flow==null) resolveAttack(active,defender,slots,target,now,slots.size()>1);
        else flow.attack(active,slots,target,()->{});
        return "";
    }

    void cancel(List<String> slots,String target,String message) {
        log.accept(message);
        last=new Event(last==null?1:last.number()+1,List.copyOf(slots),target,message);
        dealtDamage=false;
    }

    void resolveAttack(Side active,Side defender,List<String> slots,String target,long now,boolean link) {
        dealtDamage=false;
        int number=last==null?1:last.number()+1;
        boolean direct="player".equals(target);
        Stats guard=direct?null:stats(defender,target);
        List<Stats> cards=slots.stream().map(k->stats(active,k)).toList();
        String action=link?"連携攻撃":direct?"直接攻撃":"攻撃";
        String result;
        if (direct) {
            result = action+"　"+damage(defender,cards);
        } else {
            long power = cards.stream().mapToLong(Stats::power).sum();
            log.accept("攻撃力 "+power+" ／ 防御力 "+guard.defense());
            if (power>=guard.defense()) {
                boolean destroyed = destroy(defender,target);
                if(destroyed&&flow!=null)for(String slot:slots)flow.trigger(active,active.at(slot),"KILL");
                result = guard.name()+(destroyed ? "を破壊" : guard.has("protect") ? "は破壊されません" : "のソウルガード");
                int extra=link && destroyed ? rules.special.linkDamage(active) : 0;
                if (extra>0) result+=" ／ DDアタック "+damage(defender,extra);
                if (destroyed && target.equals("center") && defender.life>0 && !defender.pile.isEmpty()) {
                    var piercers = cards.stream().filter(c -> c.has("penetrate")).toList();
                    if (!piercers.isEmpty()) result+=" ／ 貫通 "+damage(defender,piercers);
                }
            } else {
                result = guard.name()+"を破壊できませんでした";
                log.accept(result);
            }
            // ローカルと同じく、破壊された場合も反撃。装備には反撃しない。
            if (guard.has("counterattack") && defender.life>0 && !defender.pile.isEmpty()) {
                retaliation = ZONES.stream().filter(k -> !k.equals("item") && slots.contains(k)).toList();
                if (retaliation.size()>1) {
                    deadline = now+REPLY_MS;
                    log.accept("反撃対象を選択中");
                } else if (retaliation.size()==1) {
                    result+=" ／ "+resolve(active,retaliation.get(0));
                }
            }
        }
        last = new Event(number,List.copyOf(slots),target,result);
        if(flow!=null && dealtDamage && flow.alive()) {
            for(String k:slots) {
                Stats stats=stats(active,k);
                if(stats!=null && stats.critical()>0 && (direct || stats.has("penetrate"))) flow.hit(active,active.at(k));
            }
        }
    }

    private String damage(Side side, List<Stats> cards) {
        return damage(side,cards.stream().mapToLong(Stats::critical).sum());
    }

    String damage(Side side, long raw) {
        return damage(side,raw,false);
    }

    String damage(Side side, long raw, boolean unreduced) {
        int reduction = unreduced ? 0 : side.monsters.values().stream().map(m -> rules.stats(m.card()))
                .mapToInt(Stats::reduction).max().orElse(0);
        long amount = Math.max(0,raw-reduction);
        int before = side.life;
        dealtDamage |= amount>0;
        boolean saved=before<=amount && rules.special.survive(side,log);
        if (!saved) side.life = (int)Math.max(0,before-amount);
        String message = amount+"ダメージ"+(amount<raw ? "（"+(raw-amount)+"軽減）" : "")+(saved?"・生存":"");
        log.accept(message+"　ライフ "+before+" → "+side.life);
        return message;
    }

    boolean destroy(Side owner, String slot) {
        var m = owner.monsters.get(slot);
        Stats guard = rules.stats(m.card());
        if (guard.has("protect")) {
            log.accept(guard.name()+"は破壊されません");
            return false;
        }
        owner.rested.remove(slot);
        if (guard.has("soulguard") && !m.soul().isEmpty()) {
            int end = m.soul().size()-1;
            owner.drop.add(m.soul().get(end));
            owner.monsters.put(slot,new MainPhase.Monster(m.card(),List.copyOf(m.soul().subList(0,end))));
            log.accept(guard.name()+"のソウルガード　残り"+end+"枚");
            return false;
        }
        owner.monsters.remove(slot);
        owner.clear(slot,m.card());
        if(flow!=null)flow.destroyed(owner,m.card());
        owner.drop.addAll(m.soul());
        owner.drop.add(m.card());
        log.accept("「"+guard.name()+"」を破壊");
        return true;
    }

    boolean waiting() { return !retaliation.isEmpty(); }

    private String resolve(Side active, String slot) {
        String message = "反撃 → "+stats(active,slot).name();
        log.accept(message);
        boolean destroyed = destroy(active,slot);
        retaliation = List.of();
        deadline = frozen = 0;
        return message+(destroyed ? "を破壊" : "は場に残ります");
    }

    boolean reply(Side active, String slot) {
        if (!waiting() || frozen>0 || slot==null || !retaliation.contains(slot)) return false;
        String result = resolve(active,slot);
        last = new Event(last.number(),last.sources(),last.target(),result);
        return true;
    }

    boolean expire(Side active, long now) {
        if (!waiting() || frozen>0 || now<deadline) return false;
        log.accept("反撃の選択時間が終了したため自動選択");
        return reply(active,retaliation.get(0));
    }

    void pause(long now) {
        if (waiting() && frozen==0) frozen = Math.max(1,deadline-now);
    }
    void resume(long now) {
        if (frozen>0) { deadline=now+frozen; frozen=0; }
    }
}
