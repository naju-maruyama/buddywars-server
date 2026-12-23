package com.example.buddywars.websocket;

import com.example.buddywars.websocket.Opening.Piece;
import com.example.buddywars.websocket.Opening.Side;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;
import java.util.function.Consumer;

/** Card Studio 6.1. Only server catalog entries supply rules, choices carry indices only. */
abstract class ToolEffects extends Decisions {
    ToolEffects(Side a,Side b,MainPhase rules,Combat combat,Consumer<String> log) {
        super(a,b,rules,combat,log);
    }
    // 単体テストなど、Opening を使わずに効果だけを実行する場合は 1T。
    java.util.function.IntSupplier turnNumber=()->1;
    private static boolean validTurn(JsonNode condition){
        JsonNode value=condition.path("value");
        return condition.size()==2 && value.isInt() && value.intValue()>=1 && value.intValue()<=999;
    }
    static final Set<String> EVENTS=Set.of("CALL","HIT","DESTROYED","CAST","ACTIVATE","ATTACK","LINK","DEFEND","KILL",
            "START","MAIN","BATTLE","FINAL","END","START_END","MAIN_END","BATTLE_END","FINAL_END",
            "COUNTER_CALL","COUNTER_ATTACK","COUNTER_SPELL");
    static final Set<String> SIMPLE=Set.of("DRAW","HEAL","DAMAGE","DRAIN","GAUGE","MILL","FOE_MILL");
    static final Set<String> TARGET=Set.of("DESTROY","BOUNCE","RETURN","RECOVER","BUFF");
    static boolean supported(JsonNode r) {
        String event=r.path("event").asText();
        JsonNode steps=r.path("steps"),cost=r.path("cost");
        if(!EVENTS.contains(event)||!steps.isArray()||steps.isEmpty()||steps.size()>10||
           !Set.of("NONE","COPY","ID").contains(r.path("limit").asText())||!r.path("conditions").isArray()||
           !r.path("optional").isBoolean()||!cost.isObject())return false;
        for(JsonNode condition:r.path("conditions"))
            if("TURN_MIN".equals(condition.path("type").asText()) && !validTurn(condition))return false;
        for(String k:List.of("life","gauge","discard"))
            if(!cost.path(k).isInt()||cost.get(k).asInt()<0||cost.get(k).asInt()>(k.equals("discard")?10:99))return false;
        if(event.equals("ACTIVATE")&&r.path("limit").asText().equals("NONE")&&
                cost.path("life").asInt()+cost.path("gauge").asInt()+cost.path("discard").asInt()==0)return false;
        for(JsonNode step:steps){
            String op=step.path("type").asText();
            int n=step.path("count").asInt();
            if(n<=0 || !step.path("count").isInt() || !step.path("ifSuccess").isBoolean())return false;
            if(op.equals("RPS")){
                if(!validRps(step))return false;
                continue;
            }
            if(SIMPLE.contains(op)&&n<=20)continue;
            if(op.equals("BUFF")){
                if(n>99999||!Set.of("POWER","DEFENSE","counterattack").contains(step.path("stat").asText())||
                   !Set.of("battle","turn").contains(step.path("duration").asText()))return false;
            }else if(n!=1)return false;
            else if(TARGET.contains(op)||op.equals("NEGATE")&&event.startsWith("COUNTER_"))continue;
            else if(!Set.of("CALL_FROM_HAND","CAST_FROM_HAND").contains(op)||!step.path("free").isBoolean()||
                !step.path("cardId").isTextual()||steps.size()!=1||event.startsWith("COUNTER_")||event.equals("ACTIVATE")||
                cost.path("discard").asInt()!=0)return false;
        }
        return !steps.get(0).path("ifSuccess").asBoolean();
    }
    private static boolean validRps(JsonNode a){
        String mode=a.path("mode").asText(),tie=a.path("tie").asText();
        int rounds=a.path("rounds").asInt(),seconds=a.path("seconds").asInt();
        if(a.path("count").asInt()!=1||!Set.of("ONCE","COUNT","STREAK").contains(mode)||
           !Set.of("RETRY","END","EFFECT").contains(tie)||!a.path("rounds").isInt()||
           rounds<1||rounds>20||(!mode.equals("COUNT")&&rounds!=1)||
           !a.path("seconds").isInt()||seconds<5||seconds>30)return false;
        for(String key:List.of("win","loss","draw")){
            JsonNode list=a.path(key);
            if(!list.isArray()||list.size()>5)return false;
            if(key.equals("draw")&&tie.equals("EFFECT")==list.isEmpty())return false;
            for(JsonNode x:list){
                String type=x.path("type").asText();
                int n=x.path("count").asInt();
                if(!x.path("count").isInt()||n<1||n>(type.equals("BUFF")?99999:20)||!x.path("ifSuccess").isBoolean()||x.path("ifSuccess").asBoolean())return false;
                if(SIMPLE.contains(type))continue;
                if(type.equals("BUFF")&&Set.of("POWER","DEFENSE").contains(x.path("stat").asText())&&
                    x.path("duration").asText().equals("turn"))continue;
                if(n!=1)return false;
                if(type.equals("CALL_FROM_HAND")&&x.path("free").isBoolean()&&x.path("cardId").isTextual())continue;
                if(!Set.of("DESTROY","BOUNCE","RETURN","RECOVER").contains(type))return false;
            }
        }
        return !a.path("win").isEmpty()||!a.path("loss").isEmpty()||!a.path("draw").isEmpty();
    }
    record Entry(Side side,Piece source,int index,JsonNode rule) {
        String event(){return rule.path("event").asText();}
        String limit(){return rule.path("limit").asText();}
        JsonNode first(){return rule.path("steps").get(0);}
        boolean optional(){return rule.path("optional").asBoolean();}
        boolean used(){
            return switch(limit()){
                case "COPY" -> side.copyUses.getOrDefault(source,Set.of()).contains(index);
                case "ID" -> side.idUses.getOrDefault(source.id(),Set.of()).contains(index);
                default -> false;
            };
        }
        void mark(){
            if(limit().equals("COPY"))side.copyUses.computeIfAbsent(source,k->new HashSet<>()).add(index);
            if(limit().equals("ID"))side.idUses.computeIfAbsent(source.id(),k->new HashSet<>()).add(index);
        }
    }
    List<Entry> entries(Side s,Piece p,String event){
        List<Entry> list=new ArrayList<>();
        JsonNode rows=data(p).path("effects");
        for(int i=0;i<Math.min(8,rows.size())&&rows.isArray();i++){
            JsonNode r=rows.get(i);
            if(event.equals(r.path("event").asText())&&supported(r))list.add(new Entry(s,p,i,r));
        }
        return list;
    }
    private boolean conditions(Entry e){
        Side s=e.side(),f=other(s);
        for(JsonNode c:e.rule().path("conditions")){
            int n=c.path("value").asInt(); String text=c.path("value").asText();
            boolean ok=switch(c.path("type").asText()){
                case "TURN_MIN" -> turnNumber.getAsInt()>=n;
                case "LIFE" -> s.life<=n;
                case "FOE_LIFE" -> f.life<=n;
                case "HAND" -> s.hand.size()>=n;
                case "GAUGE" -> s.gauge>=n;
                case "DROP" -> s.drop.size()>=n;
                case "FIELD" -> s.monsters.size()>=n;
                case "FOE_FIELD" -> f.monsters.size()>=n;
                case "EMPTY" -> s.at("center")==null;
                case "FOE_EMPTY" -> f.at("center")==null;
                case "RACE" -> field(s).stream().anyMatch(t->race(t.card(),text));
                case "FOE_RACE" -> field(f).stream().anyMatch(t->race(t.card(),text));
                case "WEAPON" -> race(s.item,"武器");
                default -> false;
            };
            if(!ok)return false;
        }
        return true;
    }
    record Price(int gauge,int life,int discard) {
        String label(){return "ゲージ"+gauge+"・ライフ"+life+(discard>0?"・手札"+discard+"枚":"");}
    }
    Price price(Entry e,boolean hand){
        JsonNode c=e.rule().path("cost"),base=data(e.source()).path("cost");
        int g=hand?rules.spells.gaugeCost(e.side(),data(e.source()).path("world").asText(),base.path("gauge").asInt()):0;
        return new Price(g+c.path("gauge").asInt(),c.path("life").asInt()+(hand?base.path("life").asInt():0),
                c.path("discard").asInt()+(hand?base.path("discard").asInt():0));
    }
    boolean available(Entry e,boolean hand){
        Side s=e.side();Price p=price(e,hand);
        if(e.used()||!conditions(e)||p.gauge()>s.gauge||p.life()>=s.life||p.discard()+(hand?1:0)>s.hand.size())return false;
        var first=e.first();String op=first.path("type").asText();
        if(op.endsWith("_FROM_HAND"))return !handOptions(e).isEmpty();
        if(TARGET.contains(op))return !targets(s,op).isEmpty();
        return !op.equals("DRAIN")||other(s).gauge>0;
    }
    void fieldEvent(Side s,String event){
        for(Ref ref:field(s))trigger(s,ref.card(),event);
    }
    void trigger(Side s,Piece p,String event){
        List<Runnable> jobs=new ArrayList<>();
        for(Entry e:entries(s,p,event))jobs.add(()->{
            if(!event.equals("DESTROYED")&&!event.equals("CAST")&&field(s).stream().noneMatch(t->t.card()==p))return;
            if(!available(e,false))return;
            if(e.first().path("type").asText().endsWith("_FROM_HAND")){
                var options=handOptions(e);
                if(e.optional())ask(s,name(p),description(e,false),options,"使わない",()->{});
                else required(s,name(p),description(e,false),options,()->{});
                return;
            }
            Runnable start=()->pay(e,false,List.of(),()->execute(e,null,()->{}),()->{});
            if(e.optional())ask(s,name(p),description(e,false),List.of(new Option("使う",start)),"使わない",()->{});
            else start.run();
        });
        if(event.equals("CALL")&&!jobs.isEmpty()){
            for(int i=jobs.size()-1;i>0;i--)queued.addFirst(jobs.get(i));
            jobs.get(0).run();
        }else queued.addAll(jobs);
    }
    String description(Entry e,boolean hand){
        return price(e,hand).label()+" ／ "+data(e.source()).path("effect").asText();
    }
    void pay(Entry e,boolean hand,List<Piece> chosen,Runnable paid,Runnable pass){
        Side s=e.side();Price p=price(e,hand);
        if(chosen.size()<p.discard()){
            List<Option> picks=new ArrayList<>();
            for(Piece c:s.hand)if((!hand||c!=e.source())&&indexOf(chosen,c)<0){
                List<Piece> next=new ArrayList<>(chosen);next.add(c);
                picks.add(new Option(name(c),()->pay(e,hand,next,paid,pass)));
            }
            String question="捨てる手札を選択　"+(chosen.size()+1)+" / "+p.discard();
            if(e.optional())ask(s,name(e.source()),question,picks,"見送る",pass);
            else required(s,name(e.source()),question,picks,pass);
            return;
        }
        if(!available(e,hand)||hand&&indexOf(s.hand,e.source())<0){pass.run();return;}
        for(Piece c:chosen)s.drop.add(s.hand.remove(indexOf(s.hand,c)));
        if(hand)s.drop.add(s.hand.remove(indexOf(s.hand,e.source())));
        s.gauge-=p.gauge();s.life-=p.life();e.mark();
        log.accept("「"+name(e.source())+"」発動　"+p.label());
        paid.run();
    }
    void addActions(List<Option> out,Side s,Piece p){
        for(Entry e:entries(s,p,"ACTIVATE"))if(available(e,false)){
            Runnable run=()->execute(e,null,()->{});
            if(price(e,false).discard()==1){
                for(Piece c:s.hand)out.add(new Option("「"+name(c)+"」を捨てる",description(e,false),
                    ()->pay(e,false,List.of(c),run,()->{})));
            }else out.add(new Option("起動 "+(e.index()+1),description(e,false),()->pay(e,false,List.of(),run,()->{})));
        }
    }
    private void required(Side s,String title,String message,List<Option> options,Runnable empty){
        if(options.isEmpty()){empty.run();return;}
        ask(s,title,message+"（時間切れは先頭を選択）",options,"先頭を選択",options.get(0).run());
    }
    private List<Ref> targets(Side s,String op){
        if(op.equals("RECOVER"))return s.drop.stream().filter(p->"モンスター".equals(data(p).path("type").asText()))
                .map(p->new Ref(s,"drop",p)).toList();
        return field(op.equals("RETURN")||op.equals("BUFF")?s:other(s)).stream()
            .filter(t->op.equals("DESTROY")||op.equals("BUFF")||!locked(t.card())).toList();
    }
    void execute(Entry e,Runnable negate,Runnable done){
        step(e,e.rule().path("steps"),0,true,negate,done,null);
    }
    private void step(Entry e,JsonNode steps,int i,boolean ok,Runnable negate,Runnable done,Series series){
        if(!alive())return;
        if(i>=steps.size()){done.run();return;}
        JsonNode act=steps.get(i);
        Consumer<Boolean> next=success->step(e,steps,i+1,success,negate,done,series);
        if(!ok&&act.path("ifSuccess").asBoolean()){next.accept(false);return;}
        Side s=e.side(),f=other(s);
        String op=act.path("type").asText();
        int n=act.path("count").asInt();
        if(op.equals("RPS")){
            new Series(e,act,next).open();
            return;
        }
        if(series!=null&&op.equals("CALL_FROM_HAND")){
            var options=handOptions(e,act,()->next.accept(true));
            if(options.isEmpty()){log.accept("コールできる手札がありません");next.accept(false);}
            else ask(s,name(e.source()),"手札からコールするモンスターとエリアを選択",options,"見送る",()->next.accept(false));
            return;
        }
        if(TARGET.contains(op)){
            List<Option> picks=new ArrayList<>();
            for(Ref t:targets(s,op)){
                String label=op.equals("RECOVER")?"ドロップ・"+name(t.card()):describe(s,t);
                picks.add(new Option(label,()->{
                    boolean success=true;
                    switch(op){
                        case "DESTROY" -> success=combat.destroy(t.side(),t.slot());
                        case "BUFF" -> {
                            String stat=act.path("stat").asText();
                            s.boost(t.card(),stat.equals("POWER")?n:0,stat.equals("DEFENSE")?n:0,
                                stat.equals("counterattack"),act.path("duration").asText().equals("battle"));
                            log.accept(name(t.card())+"を強化");
                        }
                        case "RECOVER" -> s.hand.add(s.drop.remove(indexOf(s.drop,t.card())));
                        default -> remove(t,true);
                    }
                    next.accept(success);
                }));
            }
            required(s,name(e.source()),"対象を選択してください。",picks,()->next.accept(false));return;
        }
        boolean success=true;
        switch(op){
            case "DRAW" -> {success=s.pile.size()>=n;draw(s,n);}
            case "GAUGE" -> {success=s.pile.size()>=n;charge(s,n);}
            case "HEAL" -> {s.life+=n;log.accept("ライフ＋"+n);}
            case "DAMAGE" -> {
                int life=f.life;combat.damage(f,n);success=f.life<life;
                if(series!=null)series.damage+=Math.max(0,life-f.life);
            }
            case "DRAIN" -> {int m=Math.min(n,f.gauge);f.gauge-=m;success=m==n;log.accept("ゲージ−"+m);}
            case "MILL","FOE_MILL" -> {
                Side owner=op.equals("MILL")?s:f;
                int m=Math.min(owner.pile.size(),n);
                for(int j=0;j<m;j++)owner.drop.add(owner.pile.removeFirst());
                success=m==n;log.accept("山札から"+m+"枚ドロップ");
            }
            case "NEGATE" -> {if(negate!=null)negate.run();else success=false;}
            default -> success=false;
        }
        next.accept(success);
    }
    // 手札起点の効果は、誘発元と呼び出し先のコストを合計してから候補を公開する。
    private List<Option> handOptions(Entry e){
        return handOptions(e,e.first(),null);
    }
    private List<Option> handOptions(Entry e,JsonNode a,Runnable after){
        Side s=e.side();boolean free=a.path("free").asBoolean();
        String id=a.path("cardId").asText();
        List<Option> out=new ArrayList<>();
        Price price=after==null?price(e,false):new Price(0,0,0);
        for(Piece c:s.hand){
            if(!id.isEmpty()&&!c.id().equals(id))continue;
            int i=indexOf(s.hand,c);
            if(a.path("type").asText().equals("CALL_FROM_HAND")){
                MainPhase.Plan plan=rules.handPlan(s,i,free);
                if(plan==null||!plan.reason().isEmpty()||!plan.op().equals("CALL"))continue;
                JsonNode cost=data(c).path("cost");
                if(!free&&(s.gauge<price.gauge()+cost.path("gauge").asInt()||s.life<=price.life()+cost.path("life").asInt()))continue;
                for(var target:plan.targets()){
                    List<String> names=target.release().stream().map(LABEL::get).toList();
                    for(int soul:plan.soulChoices().isEmpty()?List.of(-1):plan.soulChoices()){
                        var choice=new MainPhase.Choice(plan.targets().indexOf(target),s.at(target.slot())!=null,soul,List.of());
                        String detail=(free?"無料":"通常コスト")+(choice.replace()?"・入れ替え":"")+
                                (names.isEmpty()?"":"・コスト "+String.join("、",names))+(soul<0?"":"・ソウル "+name(s.drop.get(soul)));
                        Runnable call=()->{
                            if(after!=null)queued.addFirst(after);
                            String error=rules.fromHand(s,i,choice,log,combat.flow,free);
                            if(!error.isEmpty())log.accept(error);
                        };
                        out.add(new Option(name(c)+"・"+LABEL.get(target.slot()),detail,
                            after!=null?call:()->pay(e,false,List.of(),call,()->{})));
                    }
                }
            }else{
                var plan=rules.spells.handPlan(s,other(s),c,free);
                if(plan==null||!plan.reason().isEmpty()||plan.discard()!=0||plan.limit()!=0||
                    s.gauge<price.gauge()+plan.gauge()||s.life<=price.life()+plan.life())continue;
                for(int j=plan.targets().isEmpty()?-1:0;j<plan.targets().size();j++){
                    var pick=new SpellPhase.Choice(j,List.of(),List.of());
                    var t=j<0?null:plan.targets().get(j);
                    String target=t==null?"":"・"+(t.own()?"自分":"相手")+LABEL.get(t.slot());
                    out.add(new Option(name(c)+target,free?"無料":"通常コスト",()->pay(e,false,List.of(),()->{
                        String error=rules.spells.fromHand(s,other(s),i,pick,combat,log,free);
                        if(!error.isEmpty())log.accept(error);
                    },()->{})));
                }
            }
        }
        return out;
    }

    // 既存の固有効果も同じ対戦・公開・あいこ処理を通す。武器の打撃力は解決時に固定。
    void weaponDuel(Side owner,Piece card,int amount,Runnable done){
        var a=com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode();
        a.put("mode","ONCE").put("tie","RETRY").put("seconds",30);
        a.putArray("win").addObject().put("type","DAMAGE").put("count",amount);
        a.putArray("loss");
        new Series(new Entry(owner,card,-1,a),a,won->done.run()).open();
    }
    private String reward(JsonNode list){
        List<String> labels=new ArrayList<>();
        for(JsonNode x:list){
            int n=x.path("count").asInt();
            labels.add(switch(x.path("type").asText()){
                case "DAMAGE" -> "相手に"+n+"ダメージ";
                case "DRAW" -> n+"枚引く";
                case "HEAL" -> "ライフ＋"+n;
                case "GAUGE" -> "ゲージ＋"+n;
                case "DRAIN" -> "相手ゲージ−"+n;
                case "MILL" -> "山札から"+n+"枚ドロップ";
                case "FOE_MILL" -> "相手の山札から"+n+"枚ドロップ";
                case "DESTROY" -> "相手1体を破壊";
                case "BOUNCE" -> "相手1体を手札へ";
                case "RETURN" -> "自分1体を手札へ";
                case "RECOVER" -> "ドロップから1体回収";
                case "BUFF" -> (x.path("stat").asText().equals("POWER")?"攻撃力":"防御力")+"＋"+n;
                case "CALL_FROM_HAND" -> "手札から"+(x.path("free").asBoolean()?"無料":"通常")+"コール";
                default -> "";
            });
        }
        return labels.isEmpty()?"なし":String.join(" → ",labels);
    }
    private final class Series {
        final Entry e;
        final JsonNode action;
        final Consumer<Boolean> next;
        final String mode,tie;
        int round,completed,streak,damage,wins;
        Series(Entry e,JsonNode a,Consumer<Boolean> next){
            this.e=e;this.action=a;this.next=next;
            mode=a.path("mode").asText();tie=a.path("tie").asText();
        }
        void open(){
            if(!alive())return;
            ++round;
            String goal=switch(mode){
                case "COUNT" -> "全"+action.path("rounds").asInt()+"回・"+completed+"回終了";
                case "STREAK" -> "負けるまで";
                default -> "1回勝負";
            };
            String info=goal+"　"+streak+"連勝　累計"+damage+"ダメージ\n勝ち　"+reward(action.path("win"))+
                    "\n負け　"+reward(action.path("loss"))+"\nあいこ　"+
                    (tie.equals("RETRY")?"再勝負":tie.equals("END")?"終了":reward(action.path("draw")));
            startDuel(e.side(),e.source(),round,info,action.path("seconds").asInt(),this::resolve);
        }
        void resolve(int result){
            if(result==2||result==0&&tie.equals("END")){finish();return;}
            if(result==0&&tie.equals("RETRY")){open();return;}
            completed++;
            if(result==1){streak++;wins++;}else streak=0;
            JsonNode list=action.path(result==1?"win":result<0?"loss":"draw");
            step(e,list,0,true,null,()->{
                if(mode.equals("STREAK")&&result!=-1||mode.equals("COUNT")&&completed<action.path("rounds").asInt())open();
                else finish();
            },this);
        }
        void finish(){
            log.accept(name(e.source())+"　じゃんけん終了　"+wins+"勝・累計"+damage+"ダメージ");
            next.accept(wins>0);
        }
    }
}
