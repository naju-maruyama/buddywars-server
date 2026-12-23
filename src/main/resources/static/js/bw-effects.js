// BuddyWars 5.2 — plain, declarative card data. No code from cards.json is evaluated.
const SpecialRules=(()=>{
 const catalog={"MILL_BOTH_DESTROY":{"slot":"call","defaults":{"count":0,"race":""}},"SPELL_DISCOUNT":{"slot":"passive","defaults":{"world":"","gauge":0}},"DISCARD_DESTROY":{"slot":"call","defaults":{"discard":0}},"REVEAL_CHARGE_DRAW":{"slot":"call","defaults":{"race":"","count":0}},"FREE_SET":{"slot":"call","defaults":{}},"CHARGE_EXPIRE":{"slot":"call","defaults":{"count":0}},"SIDE_HEAL":{"slot":"call","defaults":{"gauge":0,"heal":0}},"CHARGE":{"slot":"hit","defaults":{"count":0}},"BOOST_ITEM":{"slot":"active","defaults":{"gauge":0,"power":0}},"DROP_NEGATE":{"slot":"defend","defaults":{}},"REST_DAMAGE":{"slot":"active","defaults":{"damage":0}},"REST_DAMAGE_BUFF":{"slot":"active","defaults":{"damage":0,"power":0}},"OVERLAY":{"slot":"active","defaults":{"race":"","gauge":0}},"SOUL_LOAD_FIRE":{"slot":"active","defaults":{"race":"","maxSize":0}},"SOUL_CALL":{"slot":"setActive","defaults":{"lifeMax":0,"race":""}},"REVEAL_SURVIVE":{"slot":"lethal","defaults":{"life":0,"count":0}},"RETURN_RACE":{"slot":"setActive","defaults":{"race":"","gauge":0}},"PAY_HEAL":{"slot":"setActive","defaults":{"gauge":0,"heal":0}},"RACE_POWER":{"slot":"aura","defaults":{"race":"","power":0}},"TEAM_POWER":{"slot":"aura","defaults":{"power":0}},"FREE_HAND_CALL":{"slot":"destroyed","defaults":{"cardId":""}},"PROTECT":{"slot":"passive","defaults":{"reduction":0}},"RECOVER_RACE":{"slot":"cast","defaults":{"race":"","count":0}},"CLEAR_DEFENSE":{"slot":"cast","defaults":{"defenseMax":0}},"DESTROY_FOE":{"slot":"cast","defaults":{}},"DRAW_ONCE":{"slot":"cast","defaults":{"count":0}},"DESTROY_SIZE":{"slot":"cast","defaults":{"size":0}},"DESTROY_ITEM":{"slot":"cast","defaults":{}},"EMPTY_DESTROY":{"slot":"cast","defaults":{}},"RECOVER_MONSTER":{"slot":"cast","defaults":{"race":""}},"BUDDY_CHARGE":{"slot":"cast","defaults":{"count":0,"bonus":0}},"BOUNCE_SIZE":{"slot":"counter","defaults":{"maxSize":0}},"CHARGE_DECK":{"slot":"counter","defaults":{"count":0}},"BATTLE_BOOST":{"slot":"counter","defaults":{"race":"","power":0,"defense":0}},"EMPTY_SHIELD":{"slot":"counter","defaults":{"count":0}},"NEGATE_CALL":{"slot":"counter","defaults":{"maxSize":0}},"REVIVE_RECYCLE":{"slot":"counter","defaults":{"race":"","minimum":0,"count":0,"size":0}},"BREAK_WEAPON":{"slot":"counter","defaults":{"race":""}},"RETURN_TEAM":{"slot":"counter","defaults":{}},"HAND_CALL":{"slot":"counter","defaults":{}},"NEGATE_SPELL":{"slot":"counter","defaults":{}},"TURN_BOOST":{"slot":"counter","defaults":{"race":"","power":0,"racePower":0}},"BOUNCE_ANY":{"slot":"counter","defaults":{}},"BREAK_SET":{"slot":"counter","defaults":{}},"SINGLE_SHIELD":{"slot":"counter","defaults":{}},"POWER_BATTLE":{"slot":"counter","defaults":{"race":"","power":0,"racePower":0}},"BREAK_POWER":{"slot":"counter","defaults":{"powerMax":0}},"EQUIP_TRANSFER":{"slot":"counter","defaults":{"race":""}},"CENTER_DAMAGE":{"slot":"finish","defaults":{"race":"","damage":0}},"DIRECT_DAMAGE":{"slot":"finish","defaults":{"lifeMax":0,"damage":0}},"WIN_ATTACK":{"slot":"finish","defaults":{"race":"","minimum":0,"lifeMax":0}},"ITEM_ATTACK":{"slot":"finish","defaults":{"race":"","power":0,"critical":0}}};
 const slots={call:"登場時",defend:"場からの対抗",passive:"常時",destroyed:"破壊時",active:"起動",hit:"攻撃成功時",aura:"設置中",lethal:"致死ダメージ時",setActive:"設置中の起動",counter:"対抗魔法",cast:"通常魔法",finish:"必殺技"};
 const fields={race:"種族",world:"ワールド",cardId:"コール先",gauge:"ゲージ",power:"攻撃力上昇",defense:"防御力上昇",size:"指定サイズ",maxSize:"最大サイズ",minimum:"必要数",heal:"回復量",damage:"ダメージ",powerMax:"攻撃力上限",defenseMax:"防御力上限",count:"枚数",bonus:"追加枚数",racePower:"種族一致時の上昇値",critical:"打撃力上昇",reduction:"軽減量",lifeMax:"ライフ上限",life:"変更後ライフ",discard:"捨てる枚数"};
 function options(c){
  const allowed=c.type==="モンスター"?["call","defend","passive","destroyed","active"]:c.type==="アイテム"?["active","hit"]:c.type==="必殺技"?["finish"]:c.type==="魔法"?(c.attribute?.includes("set")?["aura","lethal","setActive"]:["counter","cast"]):[];
  return Object.keys(catalog).filter(t=>allowed.includes(catalog[t].slot)&&(catalog[t].slot!=="active"||(["SOUL_LOAD_FIRE","OVERLAY"].includes(t)===(c.type==="モンスター"))));
 }
 const bounds=k=>["size","maxSize"].includes(k)?[0,3]:["power","defense","racePower","defenseMax","powerMax"].includes(k)?[0,99999]:[["gauge","bonus"].includes(k)?0:1,["count","discard"].includes(k)?20:99];
 const dict=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
 function validate(c,fail){
  if(!Object.hasOwn(c,"battleRules"))return;
  const a=c.battleRules;
  if(!dict(a)||!Object.keys(a).length)fail("固有効果の形式が不正です。");
  for(const [k,v] of Object.entries(a)){
   if(!dict(v)||!options(c).includes(v.type)||catalog[v.type].slot!==k)fail("固有効果とカードの種類・設置タグを確認してください。");
   const d=catalog[v.type].defaults;
   if(Object.keys(v).some(p=>p!=="type"&&!Object.hasOwn(d,p)))fail("固有効果に未対応の項目があります。");
   for(const [p,x] of Object.entries(d)){
    const u=v[p],[lo,hi]=bounds(p);
    if(typeof x==="number"?(!Number.isInteger(u)||u<lo||u>hi):typeof u!=="string"||!u.trim()||u!==u.trim()||u.length>80)fail(slots[k]+"　"+fields[p]+(typeof x==="number"?" は "+lo+"～"+hi+" の整数で指定してください。":" を確認してください。"));
   }
  }
  if(a.cast&&a.counter||c.actions?.length&&(a.cast||a.counter||a.finish)||a.call&&c.triggers?.length)fail("同じタイミングの処理を重ねられません。");
  for(const x of [c.effects,c.effectRules])if(Array.isArray(x))for(const r of x){
   const e=r?.event;
   if(a.call&&["CALL","ON_CALL"].includes(e)||a.destroyed&&e==="DESTROYED"||a.hit&&e==="HIT"||(a.active||a.setActive)&&e==="ACTIVATE"||a.aura&&e==="AURA"||(a.cast||a.counter)&&(e==="CAST"||BW51Spec.isCounter(e))||BW51Spec.isCounter(e)&&(a.defend||a.setActive?.type==="SOUL_CALL"||a.active?.type==="BOOST_ITEM"))fail("固有効果と同じタイミングの設定が重複しています。");
  }
 }
 return {validate};
})();
const BW51Spec=(()=>{
 const events={
 CALL:"登場時",ATTACK:"攻撃宣言時（連携を含む）",LINK:"連携攻撃の宣言時",DEFEND:"攻撃対象に選ばれた時",
 HIT:"攻撃でプレイヤーにダメージを与えた時",KILL:"攻撃でモンスターを破壊した時",DESTROYED:"自身が破壊された時",
 START:"自分のターン開始時（ドロー後）",END:"自分のターン終了時",MAIN:"自分のメイン開始時",BATTLE:"自分のアタック開始時",FINAL:"自分のファイナル開始時",START_END:"自分のスタート終了時",MAIN_END:"自分のメイン終了時",BATTLE_END:"自分のアタック終了時",FINAL_END:"自分のファイナル終了時",CAST:"通常魔法の解決時"};
 const checks={TURN_MIN:"指定ターン目以降",LIFE:"自分のライフが以下",FOE_LIFE:"相手のライフが以下",GAUGE:"自分のゲージが以上",HAND:"自分の手札が以上",DROP:"自分のドロップが以上",FIELD:"自分の場のモンスターが以上",FOE_FIELD:"相手の場のモンスターが以上",RACE:"自分の場に指定種族がいる",FOE_RACE:"相手の場に指定種族がいる",EMPTY:"自分のセンターが空",FOE_EMPTY:"相手のセンターが空",WEAPON:"自分が武器を装備中"};
 const actions={DRAW:"自分がドロー",HEAL:"自分のライフを回復",GAUGE:"自分の山札からゲージへ",DAMAGE:"相手にダメージ",DRAIN:"相手のゲージを減らす",MILL:"自分の山札からドロップへ",FOE_MILL:"相手の山札からドロップへ",DESTROY:"相手のモンスター1枚を破壊",BOUNCE:"相手のモンスター1枚を手札へ",RETURN:"自分のモンスター1枚を手札へ",RECOVER:"自分のドロップのモンスター1枚を手札へ"};
 const handActions={CALL_FROM_HAND:"手札からモンスターをコール",CAST_FROM_HAND:"手札から魔法を使用"};
 const isHand=t=>typeof t==="string"&&Object.hasOwn(handActions,t);
 const handEligible=(card,t)=>{
  if(card?.type!==handKind(t))return false;
  if(t!=="CAST_FROM_HAND"||card.attribute?.includes("set"))return true;
  const blocked=["BATTLE_BOOST","EMPTY_SHIELD","NEGATE_CALL","BREAK_WEAPON","HAND_CALL","NEGATE_SPELL","SINGLE_SHIELD","POWER_BATTLE"];
  return !blocked.includes(card.battleRules?.counter?.type)&&
    ![card.effects,card.effectRules].some(list=>Array.isArray(list)&&list.some(r=>isCounter(r?.event)));
 };
 const handKind=t=>t==="CALL_FROM_HAND"?"モンスター":"魔法";
 const single=["DESTROY","BOUNCE","RETURN","RECOVER"];
 const flags=["EMPTY","FOE_EMPTY","WEAPON"];
 const text=["RACE","FOE_RACE"];
 const limits={NONE:"制限なし",COPY:"1ターン1回（この1枚）",ID:"1ターン1回（同じIDで共有）"};
 const exact=(o,ks)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
 const number=(n,min=0,max=99)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
 const known=(set,k)=>typeof k==="string"&&Object.hasOwn(set,k);
 function conditionValid(c){
  return exact(c,["type","value"])&&known(checks,c.type)&&(flags.includes(c.type)?c.value===true:text.includes(c.type)?typeof c.value==="string"&&c.value.trim().length>0&&c.value.length<=80:number(c.value,c.type==="TURN_MIN"?1:0,999));
 }
 const automatic={...events};
 const reactions={COUNTER_ATTACK:"相手の攻撃に対抗",COUNTER_CALL:"相手のコールに対抗",COUNTER_SPELL:"相手の魔法に対抗"};
 Object.assign(events,{ACTIVATE:"起動・自分のメイン",...reactions,AURA:"永続・場にいる間"});
 const scopes={SELF:"このカード",ALL:"自分の全モンスター",OTHERS:"他の自分のモンスター",RACE:"自分の指定種族のモンスター"};
 const boosts={POWER:"攻撃力",DEFENSE:"防御力",CRITICAL:"打撃力"};
 const grants={penetrate:"貫通",counterattack:"反撃",doubleattack:"2回攻撃",move:"移動"};
 const buffs={...boosts,...grants};
 const times={turn:"ターン終了まで",battle:"この戦闘中"};
 const isCounter=e=>known(reactions,e);
 const handCounter=c=>["spell","魔法"].includes(c.type)&&!(c.abilities||c.attribute||[]).includes("set");
 const family=e=>isCounter(e)?"counter":e==="ACTIVATE"?"active":e==="AURA"?"aura":"trigger";
 const allowed=e=>({RPS:"じゃんけん",...actions,...(family(e)==="trigger"?handActions:{}),...(isCounter(e)?{NEGATE:"対抗先を無効にする"}:{}),BUFF:"自分のモンスター1枚を強化"});
 const maximum=k=>known(grants,k)?1:k==="CRITICAL"?20:99999;
 const amount=k=>known(grants,k)?1:k==="CRITICAL"?1:1000;
 const boostOK=a=>known(buffs,a.stat)&&number(a.count,1,maximum(a.stat));
 const free=r=>!r.cost.gauge&&!r.cost.life&&!r.cost.discard;
 const rpsModes={ONCE:"1回勝負",COUNT:"指定回数",STREAK:"負けるまで続ける"};
 const rpsTies={RETRY:"あいこは再勝負",END:"あいこで終了",EFFECT:"あいこ用の効果を実行"};
 const rpsActions={...actions,CALL_FROM_HAND:"手札からコール",BUFF:"攻撃力・防御力を強化"};
 const branchSteps=a=>[...a.win,...a.loss,...a.draw];
 const rpsValid=a=>{
  if(!exact(a,["type","count","mode","rounds","seconds","tie","win","loss","draw","ifSuccess"])||a.count!==1||
   !known(rpsModes,a.mode)||!known(rpsTies,a.tie)||!number(a.rounds,1,a.mode==="COUNT"?20:1)||!number(a.seconds,5,30)||
   ![a.win,a.loss,a.draw].every(v=>Array.isArray(v)&&v.length<=5)||(a.tie==="EFFECT")!==(a.draw.length>0))return false;
  const steps=branchSteps(a);
  return steps.length>0&&steps.every(x=>x&&known(rpsActions,x.type)&&x.ifSuccess===false&&
   (x.type!=="BUFF"||(["POWER","DEFENSE"].includes(x.stat)&&x.duration==="turn"))&&validStep(x,0,{event:"CALL"}));
 };
 const rpsLabel=arr=>arr.length?arr.map(stepText).join(" → "):"なし";
 const rpsText=a=>"じゃんけん（"+(a.mode==="COUNT"?a.rounds+"回":rpsModes[a.mode])+"・"+a.seconds+"秒）　勝ち："+rpsLabel(a.win)+" ／ 負け："+rpsLabel(a.loss)+" ／ "+(a.tie==="EFFECT"?"あいこ："+rpsLabel(a.draw):rpsTies[a.tie]);
 const validStep=(a,i,r)=>{
  if(!a||typeof a!=="object")return false;
  if(r.event==="AURA")return exact(a,["scope","race","stat","count"])&&known(scopes,a.scope)&&boostOK(a)&&
   (a.scope==="RACE"?typeof a.race==="string"&&a.race.trim().length>0&&a.race.length<=80:a.race==="");
  if(typeof a.ifSuccess!=="boolean"||(!i&&a.ifSuccess))return false;
  if(a.type==="RPS")return rpsValid(a);
  if(isHand(a.type))return family(r.event)==="trigger"&&exact(a,["type","count","ifSuccess","cardId","free"])&&
   a.count===1&&typeof a.free==="boolean"&&typeof a.cardId==="string"&&
   (a.cardId===""||a.cardId.length<=36&&/^[A-Z0-9][A-Z0-9_-]*\/[0-9]{4}$/.test(a.cardId));
  if(a.type==="BUFF")return exact(a,["type","stat","count","duration","ifSuccess"])&&boostOK(a)&&
   (a.duration==="turn"||a.duration==="battle"&&r.event==="COUNTER_ATTACK");
  if(!exact(a,["type","count","ifSuccess"]))return false;
  if(a.type==="NEGATE")return isCounter(r.event)&&a.count===1;
  return known(actions,a.type)&&number(a.count,1,single.includes(a.type)?1:20);
 };
 function valid(r){
  return !!(exact(r,["event","optional","limit","cost","conditions","steps"])&&known(events,r.event)&&typeof r.optional==="boolean"&&known(limits,r.limit)
   &&exact(r.cost,["gauge","life","discard"])&&number(r.cost.gauge)&&number(r.cost.life)&&number(r.cost.discard,0,10)
   &&Array.isArray(r.conditions)&&r.conditions.length<=6&&r.conditions.every(conditionValid)
   &&Array.isArray(r.steps)&&r.steps.length>=1&&r.steps.length<=10&&r.steps.every((a,i)=>validStep(a,i,r))
   &&(r.event!=="AURA"||(!r.optional&&r.limit==="NONE"&&free(r)))
   &&(family(r.event)==="trigger"||r.event==="AURA"||r.optional)
   &&!(r.event==="ACTIVATE"&&free(r)&&r.limit==="NONE"));
 }
 function conflict(c,r){
  const tags=c.abilities||c.attribute||[];
  const spell=["spell","魔法"].includes(c.type),item=["item","アイテム"].includes(c.type);
  if(family(r.event)!=="trigger"){
   if(spell&&tags.includes("set")&&(c.battleRules?.cast||c.battleRules?.counter))return "専用処理のある魔法を設置魔法に変更できません。別のIDを使用してください。";
   if(spell&&handCounter(c)){
    if(!isCounter(r.event))return "魔法に起動・永続を設定する場合は「設置」を選択してください。";
    if(!tags.includes("counter"))return "手札から使う対抗魔法には基本能力「対抗」が必要です。";
    if((c.battleRules?.cast||c.battleRules?.counter)||c.actions?.length)return "通常魔法の自動処理や専用処理と重複します。新しい対抗魔法で設定してください。";
   }else if(!spell&&!item&&!["monster","モンスター"].includes(c.type))return "モンスター・アイテム・魔法に対応しています。";
   if(r.event==="AURA"&&r.steps.some(a=>a.scope==="SELF"&&(spell||item&&["DEFENSE","move","counterattack"].includes(a.stat))))return "この種類のカードには自身への強化を付けられません。対象または能力を変更してください。";
   if(isCounter(r.event)&&(c.battleRules?.defend||c.battleRules?.setActive?.type==="SOUL_CALL"||c.battleRules?.active?.type==="BOOST_ITEM"))return "既存の固有対抗と重複します。";
   return "";
  }
  if(r.event==="CAST"){
   if(!["spell","魔法"].includes(c.type)||tags.includes("set")||tags.includes("counter"))return "通常魔法だけに設定できます。";
   if((c.battleRules?.cast||c.battleRules?.counter)||c.actions?.length)return "既存の自動効果または専用処理があります。通常魔法の解決時を重ねられません。";
  }else{
   if(!["monster","モンスター"].includes(c.type))return "モンスターだけに設定できます。";
   if(r.event==="CALL"&&(c.battleRules?.call||c.triggers?.some?.(t=>t?.event==="ON_CALL")))return "従来のコール時効果と重複します。追加効果は別のタイミングを選んでください。";
   if(r.event==="DESTROYED"&&c.battleRules?.destroyed)return "このカードには家族愛の処理があります。";
  }
  return "";
 }
 const boostText=a=>known(grants,a.stat)?grants[a.stat]+"を付与":buffs[a.stat]+"＋"+(a.count??"？");
 const stepText=a=>a.type==="RPS"?(a.ifSuccess?"成功時のみ・":"")+rpsText(a):a.scope?(a.scope==="RACE"?"自分の《"+a.race+"》":scopes[a.scope])+"　"+boostText(a):
   (a.ifSuccess?"成功時のみ・":"")+(isHand(a.type)?handActions[a.type]+"（"+(a.cardId||"自由に選ぶ")+" ／ "+(a.free?"無料":"通常どおり支払う")+"）":a.type==="BUFF"?"自分のモンスター1枚に"+boostText(a)+"（"+times[a.duration]+"）":
    a.type==="NEGATE"?"対抗先を無効化":actions[a.type]+(single.includes(a.type)?"":" "+(a.count??"？")));
 const describe=r=>r.steps.map(stepText).join(r.event==="AURA"?" ／ ":" → ");
 const price=r=>[r.cost.gauge?"ゲージ"+r.cost.gauge:"",r.cost.life?"ライフ"+r.cost.life:"",r.cost.discard?"手札"+r.cost.discard+"枚を捨てる":""].filter(Boolean).join("・")||"コストなし";
 function summary(r){
  const terms=r.conditions.map(c=>c.type==="TURN_MIN"?c.value+"ターン目以降":checks[c.type]+(flags.includes(c.type)?"":" "+c.value)).join("・");
  const mode=family(r.event)==="trigger"?(r.optional?"任意":"自動")+" ／ ":"";
  return "【"+events[r.event]+"】"+(r.event==="AURA"?"":mode+limits[r.limit])+(terms?"\n条件　"+terms:"")+"\n"+(r.event==="AURA"?"":price(r)+" → ")+describe(r);
 }
 return {rpsModes,rpsActions,rpsTies,rpsLabel,rpsText,branchSteps,handActions,isHand,handKind,handEligible,events,checks,actions,limits,flags,text,single,valid,conflict,describe,price,automatic,reactions,scopes,boosts,grants,buffs,times,isCounter,handCounter,family,allowed,maximum,amount,free,stepText,summary};
})();

// BW-RULES-5.2
// Dispatch only explicitly registered rules. Nested destruction is queued until the current sequence finishes.
const BW51=(()=>{
 const S=BW51Spec,pending=[];
 let resolving=false;
 function enqueue(owner,card,event){
  if(!card||!Array.isArray(card.effectRules)||gameState.gameOver)return;
  card.effectRules.slice(0,8).forEach((r,i)=>{
   if(r?.event!==event||S.family(event)!=="trigger")return;
   if(!S.valid(r)||S.conflict(card,r)){addLog("「"+card.name+"」の未対応または重複した効果を省略しました。");return;}
   pending.push({owner,card,r,i});
  });
 }
 function field(owner,event){
  for(const e of fieldEntries(owner))enqueue(owner,e.card,event);
 }
 function condition(c,o){
  const f=otherOwner(o),p=gameState.players[o],q=gameState.players[f],n=c.value;
  switch(c.type){
   case "TURN_MIN":return gameState.turnNumber>=n;
   case "LIFE":return p.life<=n;
   case "FOE_LIFE":return q.life<=n;
   case "GAUGE":return p.gauge>=n;
   case "HAND":return p.hand.length>=n;
   case "DROP":return p.drop.length>=n;
   case "FIELD":return fieldEntries(o).length>=n;
   case "FOE_FIELD":return fieldEntries(f).length>=n;
   case "RACE":return fieldEntries(o).some(e=>hasRace(e.card,n));
   case "FOE_RACE":return fieldEntries(f).some(e=>hasRace(e.card,n));
   case "EMPTY":return !p.field.center;
   case "FOE_EMPTY":return !q.field.center;
   case "WEAPON":return hasRace(p.item,"武器");
   default:return false;
  }
 }
 function targets(o,t){
  if(t==="BUFF")return fieldEntries(o);
  if(t==="RECOVER")return gameState.players[o].drop.filter(c=>c.type==="monster").map(card=>({card,owner:o,slot:"drop"}));
  return fieldEntries(t==="RETURN"?o:otherOwner(o)).filter(e=>t==="DESTROY"||!BW55.locked(e.card));
 }
 function possible(o,a,cost){
  if(S.isHand(a.type))return handPlayPool(o,a,cost).length>0;
  if(a.type==="BUFF"||S.single.includes(a.type))return targets(o,a.type).length>0;
  if(a.type==="DRAIN")return gameState.players[otherOwner(o)].gauge>0;
  return true;
 }
 function payable(o,r){return canPay(o,r.cost)&&gameState.players[o].hand.length>=r.cost.discard;}
 async function doStep(o,a,ctx,payment){
  const t=a.type,n=a.count,f=otherOwner(o),p=gameState.players[o],q=gameState.players[f];
  if(S.isHand(t)){
   if(!possible(o,a,payment?.cost)){addLog("使用できる手札がないため処理を省略しました。");return false;}
   const from=pending.length;
   const ok=await playFromHand(o,a,payment);
   // この1枚から生じた登場・魔法解決などの誘発を先に処理する。
   while(pending.length>from&&!gameState.gameOver)await nextEntry(from);
   return ok;
  }
  if(!possible(o,a)){addLog("対象がないため「"+S.actions[t]+"」を省略しました。");return false;}
  if(t==="NEGATE"){
   if(!ctx||ctx.negated)return false;
   ctx.negated=true;addLog("対抗先を無効化しました。");return true;
  }
  if(t==="BUFF"||S.single.includes(t)){
   const entries=targets(o,t);
   const idx=await showChoiceDialog(t==="BUFF"?S.stepText(a):S.actions[t],"対象を1枚選んでください。",entries.map((e,i)=>({
    label:(t==="RECOVER"?"ドロップ":slotLabel(e.slot))+"「"+e.card.name+"」",
    detail:"攻 "+effPower(e.card)+" ／ 防 "+effDefense(e.card)+" ／ 打 "+effCritical(e.card),value:i
   })),false);
   const e=entries[idx];if(!e||gameState.gameOver)return false;
   if(t==="BUFF"){
    const mod=Object.hasOwn(S.grants,a.stat)?{abilities:[a.stat]}:{[a.stat.toLowerCase()]:a.count};
    addTempMod(e.card,{...mod,duration:a.duration});
    addLog("「"+e.card.name+"」を強化 ／ "+S.stepText(a));return true;
   }
   if(t==="DESTROY"){
    const ok=destroyMonster(e.owner,e.slot);
    addLog("「"+e.card.name+"」を"+(ok?"破壊しました。":"破壊できませんでした。"));return ok;
   }
   if(t==="RECOVER"){
    const k=p.drop.indexOf(e.card);if(k<0)return false;
    p.hand.push(...p.drop.splice(k,1));
   }else if(!bounceEntry(e))return false;
   addLog("「"+e.card.name+"」を手札に戻しました。");return true;
  }
  switch(t){
   case "DRAW":return drawCards(o,n)===n;
   case "HEAL":gainLife(o,n);return true;
   case "GAUGE":{const moved=deckTopToGauge(o,n);addLog(ownerLabel(o)+"のゲージ＋"+moved);return moved===n;}
   case "DAMAGE":{const dealt=dealDamage(f,n);addLog(ownerLabel(f)+"に"+dealt+"ダメージ。");return dealt>0;}
   case "DRAIN":{const moved=Math.min(n,q.gauge);q.gauge-=moved;addLog(ownerLabel(f)+"のゲージ−"+moved);return moved===n;}
   case "MILL":return millCards(o,n)===n;
   case "FOE_MILL":return millCards(f,n)===n;
   default:return false;
  }
 }
 // V5.2. Only public, face-up sources are considered for continuous modifiers.
 function sources(o){
  const p=gameState.players[o];
  return [...fieldEntries(o).map(e=>e.card),...(p.setCards||[]),...(p.item?[p.item]:[])];
 }
 function rules(c,event){
  if(!Array.isArray(c?.effectRules))return [];
  return c.effectRules.slice(0,8).flatMap((r,i)=>r?.event===event&&S.valid(r)&&!S.conflict(c,r)?[{card:c,r,i}]:[]);
 }
 function aura(card){
  const out={power:0,defense:0,critical:0,abilities:[]};
  const o=card&&findCardOwner(card);
  if(!o)return out;
  for(const c of sources(o))for(const {r} of rules(c,"AURA")){
   if(!r.conditions.every(k=>condition(k,o)))continue;
   for(const a of r.steps){
    if(a.scope==="SELF"?c!==card:card.type!=="monster"||a.scope==="OTHERS"&&card===c||a.scope==="RACE"&&!hasRace(card,a.race))continue;
    if(Object.hasOwn(S.grants,a.stat))out.abilities.push(a.stat);
    else out[a.stat.toLowerCase()]+=a.count;
   }
  }
  return out;
 }
 const usedInWindow=new WeakMap();
 const usageKey=(o,c,r,i)=>["v51",o,r.limit==="ID"?c.id:c.uid,i].join(":");
 function choices(o,c,event,ctx=null){
  if(gameState.gameOver||!c||ctx?.negated)return [];
  const p=gameState.players[o],hand=S.handCounter(c);
  if(hand?!p.hand.includes(c):!sources(o).includes(c))return [];
  if(event==="ACTIVATE"){
   if(hand||ctx||gameState.currentPlayer!==o||gameState.phaseIndex!==1||gameState.attackResolving||gameState.pendingCounter||gameState.counterHandoff||resolving)return [];
  }else if(!ctx||!S.isCounter(event)||event!=="COUNTER_"+String(ctx.type).toUpperCase()||
    (ctx.type==="attack"?ctx.defenderOwner!==o:ctx.type==="spell"?ctx.spellOwner!==otherOwner(o):ctx.callOwner!==otherOwner(o)))return [];
  return rules(c,event).flatMap(({r,i})=>{
   const key=usageKey(o,c,r,i);
   if(r.limit!=="NONE"&&gameState.oncePerTurn[key]||ctx&&usedInWindow.get(ctx)?.has(key))return [];
   const base=hand?effectiveSpellCost(o,c):{gauge:0,life:0};
   const cost={gauge:base.gauge+r.cost.gauge,life:base.life+r.cost.life,discard:r.cost.discard+(hand?BW55.discard(c):0)};
   if(!r.conditions.every(k=>condition(k,o))||!possible(o,r.steps[0])||!canPay(o,cost)||p.hand.length<cost.discard+Number(hand))return [];
   return [{kind:"rule52",owner:o,card:c,r,i,key,hand,cost,detail:(hand?"合計 ":"")+S.price({cost})+" ／ "+S.describe(r)}];
  });
 }
 const active=(o,c)=>choices(o,c,"ACTIVATE");
 function counters(o,ctx){
  const event="COUNTER_"+String(ctx.type).toUpperCase();
  if(!S.isCounter(event)||ctx.negated)return [];
  return [...gameState.players[o].hand.filter(c=>S.handCounter(c)),...sources(o)].flatMap(c=>choices(o,c,event,ctx));
 }
 const isResponse=c=>S.handCounter(c)&&Array.isArray(c.effectRules)&&c.effectRules.some(r=>S.isCounter(r?.event));
 let manualDepth=0;
 async function play(entry,ctx=null){
  if(!entry||manualDepth&&!ctx||ctx&&!gameState.pendingCounter)return false;
  const {owner:o,card:c,r,i}=entry,p=gameState.players[o];
  const check=()=>choices(o,c,r.event,ctx).find(a=>a.i===i&&a.r===r);
  const ready=check();
  if(!ready||currentViewOwner()!==o)return false;
  manualDepth++;
  try{
   const discarded=[];
   for(let j=0;j<ready.cost.discard;j++){
    const pool=p.hand.filter(h=>h!==c&&!discarded.includes(h));
    const k=await showChoiceDialog(c.name+" ／ 手札コスト","捨てるカードを選択　"+(j+1)+" / "+ready.cost.discard,
     pool.map((h,value)=>({label:h.name,detail:effectOneLine(h),value})),"発動をやめる");
    if(k==null||!pool[k])return false;
    discarded.push(pool[k]);
   }
   const now=check();
   if(!now||now.cost.discard!==discarded.length||!discarded.every(h=>p.hand.includes(h)))return false;
   if(ctx){
    if(!usedInWindow.has(ctx))usedInWindow.set(ctx,new Set());
    usedInWindow.get(ctx).add(now.key);
   }
   if(r.limit!=="NONE")gameState.oncePerTurn[now.key]=true;
   payCost(o,now.cost);discardCards(o,discarded);
   if(now.hand)p.drop.push(...p.hand.splice(p.hand.indexOf(c),1));
   addLog(ownerLabel(o)+"「"+c.name+"」"+S.events[r.event]+" ／ "+S.price(now),{toast:true});
   render();
   if(now.hand&&(ctx.depth||0)<3&&!gameState.gameOver){
    const sub={type:"spell",spellOwner:o,spellCard:c,negated:false,depth:(ctx.depth||0)+1};
    await openCounterWindow(otherOwner(o),sub);
    if(gameState.gameOver)return true;
    await ensureCounterView(o,ctx);
    if(sub.negated){addLog("「"+c.name+"」は無効化されました。");return true;}
   }
   await steps(o,r,ctx,null,c);
   if(pending.length)await flush();
   if(!gameState.attackResolving&&!gameState.pendingCounter&&!gameState.gameOver){
    await flushHandCalls();
   }
   return true;
  }finally{manualDepth--;render();}
 }
 async function activate(o,c,legacy){
  if(manualDepth||currentViewOwner()!==o)return false;
  const list=active(o,c);
  if(!list.length)return legacy?legacy():false;
  const options=list.map((e,value)=>({label:"起動 "+(e.i+1)+"　"+c.name,detail:e.detail,value}));
  if(legacy)options.push({label:"従来の起動効果",detail:effectOneLine(c),value:"old"});
  const pick=await showChoiceDialog(c.name,"起動する能力を選択してください。",options,"やめる");
  if(pick==="old")return legacy();
  if(pick==null)return false;
  return play(list[pick]);
 }
 async function steps(o,r,ctx,payment=null,source=null){
  let success=true;
  for(const a of r.steps){
   if(gameState.gameOver)break;
   if(a.ifSuccess&&!success){addLog("直前の処理が成功しなかったため「"+S.stepText(a)+"」を省略しました。");continue;}
   success=a.type==="RPS"?await playRps61(o,source,a,x=>doStep(o,x,ctx,null)):await doStep(o,a,ctx,payment);
   if(payment&&!payment.paid)return;
   payment=null;render();
  }
 }

 async function resolve({owner:o,card:c,r,i}){
  const key=usageKey(o,c,r,i);
  if(r.limit!=="NONE"&&gameState.oncePerTurn[key])return;
  if(!["DESTROYED","CAST"].includes(r.event)&&!fieldEntries(o).some(e=>e.card===c))return;
  if(!r.conditions.every(cond=>condition(cond,o))||!payable(o,r)||!possible(o,r.steps[0],r.cost))return;
  const viewer=currentViewOwner();
  const interact=r.optional||r.cost.discard>0||r.steps.some(a=>a.type==="RPS"||S.isHand(a.type)||a.type==="BUFF"||S.single.includes(a.type));
  if(interact&&viewer!==o)await ensureCounterView(o,null,{reason:"カード効果を確認"});
  try{
   if(gameState.gameOver)return;
   if(r.optional){
    const answer=await showChoiceDialog(c.name+"　／　"+S.events[r.event],S.describe(r),
     [{label:"発動する",detail:S.price(r),value:true}],"使わない");
    if(!answer)return;
   }
   const first=r.steps[0],defer=S.isHand(first.type),discarded=[];
   for(let j=0;j<r.cost.discard;j++){
    const pool=gameState.players[o].hand.filter(h=>!discarded.includes(h)&&
     (!defer||handPlayPool(o,first,r.cost,[...discarded,h]).length>0));
    if(!pool.length)return;
    const idx=await showChoiceDialog(c.name+"　／　手札コスト","捨てるカードを選択　"+(j+1)+" / "+r.cost.discard,
     pool.map((h,k)=>({label:h.name,detail:effectOneLine(h),value:k})),r.optional?"発動をやめる":false);
    if(idx==null||!pool[idx])return;
    discarded.push(pool[idx]);
   }
   const payment={cost:r.cost,reserved:discarded,paid:false,commit(){
    if(this.paid||gameState.gameOver||!payable(o,r)||!discarded.every(h=>gameState.players[o].hand.includes(h)))return false;
    this.paid=true;
    if(r.limit!=="NONE")gameState.oncePerTurn[key]=true;
    payCost(o,r.cost);discardCards(o,discarded);
    addLog(ownerLabel(o)+"「"+c.name+"」"+S.events[r.event]+" ／ "+S.price(r));
    render();return true;
   }};
   if(!defer&&!payment.commit())return;
   await steps(o,r,null,defer?payment:null,c);
  }finally{
   if(!gameState.gameOver&&currentViewOwner()!==viewer)await ensureCounterView(viewer,null,{reason:"操作を再開"});
  }
 }
 let processed=0;
 async function nextEntry(index){
  if(++processed>128){pending.length=0;addLog("連鎖上限に達したため処理を終了しました。");return;}
  await resolve(pending.splice(index,1)[0]);
 }
 async function flush(){
  if(resolving||!pending.length)return;
  resolving=true;
  try{
   processed=0;
   while(pending.length&&!gameState.gameOver)await nextEntry(0);
  }finally{
   pending.length=0;resolving=false;
   render();
   if(!gameState.attackResolving&&!gameState.pendingCounter&&!gameState.gameOver){
    await flushHandCalls();
   }
  }
 }
 function trigger(o,c,event){enqueue(o,c,event);return flush();}
 return {enqueue,field,flush,trigger,aura,active,counters,play,activate,isResponse,get busy(){return resolving||manualDepth>0;},get pending(){return pending.length>0;}};
})();

// BW-RULES-5.7.2  読み込み時のみ変換する。元の cards.json と入力オブジェクトは変更しない。
const BW55 = (() => {
    const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
    const dict = v => !!v && typeof v === "object" && !Array.isArray(v);
    const keys = (v,list) => dict(v) && Object.keys(v).every(k=>list.includes(k));
    const int = (n,lo=1,hi=20) => Number.isSafeInteger(n) && n>=lo && n<=hi;
    const race = s => typeof s==="string" && s.trim()===s && s.length>0 && s.length<=80;
    const extraKeys = ["soulFromDeck","sacrifice","soulFromDropRace","destroyOwnSize"];
    const hasExtras = cost => extraKeys.some(k=>own(cost,k));
    function extras(c) {
        const cost = c.cost || {};
        if(!hasExtras(cost)) return undefined;
        return Object.fromEntries(extraKeys.filter(k=>own(cost,k)).map(k=>[k,cost[k]]));
    }
    const discard = c => c.cost?.discard ?? 0;
    const locked = c => c.cannotBounce ?? false;
    const requirement = c => c.callCondition;
    const setup = c => c.setRules || {};
    // 既存の専用効果と重なる組み合わせは移行前に登録を止める。
    const signatureOf = obj => JSON.stringify(obj, (_,v)=>dict(v)
        ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
    function validate(c) {
        const fail = msg => { throw Error("V5.7.2 "+c.id+"（"+c.name+"） "+msg); };
        const monster = c.type==="モンスター", spell = c.type==="魔法";
        const cost = c.cost ?? {};
        const set = spell && c.attribute?.includes("set");
        if (!keys(cost,["gauge","life","discard",...extraKeys]) ||
            (own(cost,"gauge")&&!int(cost.gauge,0,999999999)) ||
            (own(cost,"life")&&!int(cost.life,0,999999999))) fail("cost の項目・数値を確認してください。");
        if (own(cost,"discard") && (!(spell||c.type==="アイテム")||!int(cost.discard,1,10))) fail("cost.discard は魔法・アイテム用の1～10枚です。");
        if (hasExtras(cost)) {
            const e = extras(c);
            if (!monster || (own(e,"sacrifice")&&e.sacrifice!==1) ||
                (own(e,"soulFromDeck")&&!int(e.soulFromDeck)) ||
                (own(e,"destroyOwnSize")&&!int(e.destroyOwnSize,1,3)) ||
                (own(e,"soulFromDropRace")&&!race(e.soulFromDropRace)) ||
                (e.sacrifice&&e.destroyOwnSize)) fail("追加コールコストの組み合わせ・値が不正です。");
        }
        if (own(c,"cannotBounce") && (!monster||typeof c.cannotBounce!=="boolean")) fail("cannotBounce はモンスター用の真偽値です。");
        if (own(c,"callCondition")) {
            const q=c.callCondition;
            if (!monster||!keys(q,["dropRace","minDistinct"])||!race(q.dropRace)||!int(q.minDistinct,1,99)) fail("callCondition が不正です。");
        }
        if (own(c,"setRules")) {
            const a=c.setRules;
            if (!set || !keys(a,["unique","soulFromDeck","linkKillDamage","linkTax"]) ||
                (own(a,"unique")&&typeof a.unique!=="boolean") ||
                (own(a,"soulFromDeck")&&!int(a.soulFromDeck)) ||
                (own(a,"linkKillDamage")&&!int(a.linkKillDamage)) ||
                (own(a,"linkTax")&&(!keys(a.linkTax,["race","gauge"])||!race(a.linkTax.race)||!int(a.linkTax.gauge,1,99))))
                fail("setRules の内容、または基本能力「設置」を確認してください。");
        }
        SpecialRules.validate(c,fail);
        if (!own(c,"effects")) return;
        if (!Array.isArray(c.attribute) && own(c,"attribute")) fail("基本能力は配列で指定してください。");
        if (!Array.isArray(c.effects)||c.effects.length>8) fail("effects には最大8件を指定できます。");
        if (["effectRules","actions","triggers"].some(k=>own(c,k)&&(!Array.isArray(c[k])||c[k].length)))
            fail("effects と旧形式の効果を同じカードに重ねられません。");
        const outside=c.effects.filter(r=>r?.event==="ON_CALL");
        if (outside.length>1||outside.length&&c.effects.some(r=>r?.event==="CALL")) fail("デッキ外コールと他の登場時効果が重複しています。");
        const signatures = new Set();
        for (const [i,r] of c.effects.entries()) {
            const err = text => fail("effects[" + i + "] " + text);
            if (r?.event==="ON_CALL") {
                const a = r.actions?.[0];
                if (!monster||!keys(r,["event","optional","cost","actions"])||r.optional!==true||
                    !keys(r.cost,["gauge","life"])||!int(r.cost.gauge,0,99)||(own(r.cost,"life")&&!int(r.cost.life,0,99))||
                    !Array.isArray(r.actions)||r.actions.length!==1||
                    !keys(a,["type","cardId","ignoreCallCost","ignoreSizeLimit","returnToHandAtFinalEnd"])||
                    a.type!=="CALL_FROM_OUTSIDE"||a.ignoreCallCost!==true||a.ignoreSizeLimit!==false||
                    typeof a.returnToHandAtFinalEnd!=="boolean"||!race(a.cardId)||c.id===a.cardId)
                    err("デッキ外コールの設定が不正です。");
            } else if (!BW51Spec.valid(r)) err("イベント・支払い・条件・処理の形式が不正です。");
            const signature=signatureOf(r);
            if(signatures.has(signature)) err("同一の効果が重複しています。");
            signatures.add(signature);
            const conflict = BW51Spec.conflict(c,r.event==="ON_CALL"?{event:"CALL"}:r);
            if (conflict) err(conflict);
        }
        if (spell&&!set&&c.effects.some(r=>r.event==="CAST")&&c.effects.some(r=>BW51Spec.isCounter(r.event))) fail("通常魔法と手札対抗は併用できません。");
    }
    function prepare(data, triggerReady=globalThis.BuddyCallTriggers?.version===2) {
        const map = new Map();
        const list = data.map(c=>{
            validate(c);
            if(map.has(c.id)) throw Error("カードIDの重複 "+c.id);
            const copy = {...c,cost:{gauge:0,life:0,...c.cost}};
            if (c.effects) {
                copy.effectRules = c.effects.filter(r=>r.event!=="ON_CALL");
                copy.triggers = c.effects.filter(r=>r.event==="ON_CALL");
            }
            map.set(c.id,copy);
            return copy;
        });
        // 登録順によらず、召喚元を指定した帰還ルールを対象にだけ追加する。
        const edges = new Map();
        for(const c of list) {
            for(const r of Array.isArray(c.effectRules)?c.effectRules:[]){
                for(const a of Array.isArray(r?.steps)?r.steps.flatMap(x=>x?.type==="RPS"?BW51Spec.branchSteps(x):[x]):[]){
                    if(!BW51Spec.isHand(a?.type))continue;
                    if(!BW51Spec.valid(r))throw Error(c.id+" 手札から使う処理の設定が不正です。");
                    if(a.cardId&&!BW51Spec.handEligible(map.get(a.cardId),a.type))
                        throw Error(c.id+" 手札から使うカードのID・種類と、対抗専用かどうかを確認してください "+a.cardId);
                }
            }
            if(c.battleRules?.destroyed && map.get(c.battleRules.destroyed.cardId)?.type!=="モンスター") throw Error(c.id+" 破壊時のコール先を確認してください。");
            if(!c.effects||!c.triggers.length) continue;
            if(!triggerReady) throw Error(c.id+" card-triggers.js v2 が必要です。");
            const a=c.triggers[0].actions[0], target=map.get(a.cardId);
            if(target?.type!=="モンスター") throw Error(c.id+" デッキ外コール先が不正です "+a.cardId);
            edges.set(c.id,a.cardId);
            if(a.returnToHandAtFinalEnd&&locked(target)) throw Error(c.id+" 帰還先のモンスターに手札戻し禁止が設定されています。");
            const returns=target.finalPhaseEffects??[];
            const exists=returns.some(r=>r?.condition?.type==="CALLED_BY_EFFECT_OF"&&r.condition.cardId===c.id&&r.action?.type==="RETURN_SELF_TO_HAND");
            if(exists&&!a.returnToHandAtFinalEnd) throw Error(c.id+" 帰還設定が召喚先と矛盾しています。");
            if(!exists&&a.returnToHandAtFinalEnd)
                target.finalPhaseEffects=[...returns,{condition:{type:"CALLED_BY_EFFECT_OF",cardId:c.id},action:{type:"RETURN_SELF_TO_HAND"}}];
        }
        for(const id of edges.keys()) {
            const seen=new Set();
            for(let next=id;edges.has(next);next=edges.get(next)) {
                if(seen.has(next)) throw Error(id+" デッキ外コール先が循環しています。");
                seen.add(next);
            }
        }
        return list;
    }
    function extraText(c) {
        const a = extras(c)||{}, n=discard(c), q=requirement(c), t=setup(c);
        const lines=[];
        if(q) lines.push("コール条件　ドロップの《"+q.dropRace+"》が"+q.minDistinct+"種類以上");
        if(a.sacrifice) lines.push("追加コスト　自分の場のモンスター1枚をドロップへ");
        if(a.destroyOwnSize) lines.push("追加コスト　自分のモンスターを合計サイズ"+a.destroyOwnSize+"以上破壊");
        if(a.soulFromDeck) lines.push("追加コスト　山札の上から"+a.soulFromDeck+"枚をソウルへ");
        if(a.soulFromDropRace) lines.push("追加コスト　ドロップの《"+a.soulFromDropRace+"》1枚をソウルへ");
        if(n) lines.push("追加コスト　手札を"+n+"枚捨てる");
        if(t.unique) lines.push("自分の場に同じIDを1枚だけ設置可能");
        if(t.soulFromDeck) lines.push("設置時　山札の上から"+t.soulFromDeck+"枚をソウルへ");
        if(t.linkKillDamage) lines.push("連携でモンスターを破壊した時、相手に"+t.linkKillDamage+"ダメージ");
        if(t.linkTax) lines.push("《"+t.linkTax.race+"》への連携攻撃は相手がゲージ"+t.linkTax.gauge+"を払わないと無効");
        if(locked(c)) lines.push("場から手札に戻せない");
        return lines.length ? lines.join("\n")+"\n" : "";
    }
    return {version:"6.2",validate,prepare,extras,discard,locked,requirement,setup,extraText};
})();
