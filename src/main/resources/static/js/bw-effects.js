// BuddyWars 5.1 — plain, declarative card data. No code from cards.json is evaluated.
const BW51Spec=(()=>{
 const events={
 CALL:"登場時",ATTACK:"攻撃宣言時（連携を含む）",LINK:"連携攻撃の宣言時",DEFEND:"攻撃対象に選ばれた時",
 HIT:"攻撃でプレイヤーにダメージを与えた時",KILL:"攻撃でモンスターを破壊した時",DESTROYED:"自身が破壊された時",
 START:"自分のターン開始時（ドロー後）",END:"自分のターン終了時",MAIN:"自分のメイン開始時",BATTLE:"自分のアタック開始時",FINAL:"自分のファイナル開始時",START_END:"自分のスタート終了時",MAIN_END:"自分のメイン終了時",BATTLE_END:"自分のアタック終了時",FINAL_END:"自分のファイナル終了時",CAST:"通常魔法の解決時"};
 const checks={LIFE:"自分のライフが以下",FOE_LIFE:"相手のライフが以下",GAUGE:"自分のゲージが以上",HAND:"自分の手札が以上",DROP:"自分のドロップが以上",FIELD:"自分の場のモンスターが以上",FOE_FIELD:"相手の場のモンスターが以上",RACE:"自分の場に指定種族がいる",FOE_RACE:"相手の場に指定種族がいる",EMPTY:"自分のセンターが空",FOE_EMPTY:"相手のセンターが空",WEAPON:"自分が武器を装備中"};
 const actions={DRAW:"自分がドロー",HEAL:"自分のライフを回復",GAUGE:"自分の山札からゲージへ",DAMAGE:"相手にダメージ",DRAIN:"相手のゲージを減らす",MILL:"自分の山札からドロップへ",FOE_MILL:"相手の山札からドロップへ",DESTROY:"相手のモンスター1枚を破壊",BOUNCE:"相手のモンスター1枚を手札へ",RETURN:"自分のモンスター1枚を手札へ",RECOVER:"自分のドロップのモンスター1枚を手札へ"};
 const single=["DESTROY","BOUNCE","RETURN","RECOVER"];
 const flags=["EMPTY","FOE_EMPTY","WEAPON"];
 const text=["RACE","FOE_RACE"];
 const limits={NONE:"制限なし",COPY:"1ターン1回（この1枚）",ID:"1ターン1回（同じIDで共有）"};
 const spells=new Set(["BT01/0007", "BT01/0019", "BT01/0022", "BT01/0031", "BT01/0057", "BT01/0070", "BT01/0099", "BT01/0100", "PR/0013", "PR/0014", "ZD01/0008", "ZD01/0023", "ZD01/0024", "BT01/0015", "BT01/0020", "BT01/0023", "BT01/0024", "BT01/0030", "BT01/0033", "BT01/0040", "BT01/0050", "BT01/0058", "BT01/0059", "BT01/0072", "BT01/0087", "BT01/0088", "BT01/0101", "BT01/0102", "ZD01/0009", "ZD01/0025"]);
 const calls=new Set(["BT01/0004", "BT01/0006", "BT01/0009", "BT01/0013", "BT01/0027", "BT01/0051", "BT01/0066", "BT01/0025", "BT01/0032", "BT01/0029", "BT01/0038", "BT01/0062"]);
 const exact=(o,ks)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>Object.hasOwn(o,k));
 const number=(n,min=0,max=99)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
 const known=(set,k)=>typeof k==="string"&&Object.hasOwn(set,k);
 function conditionValid(c){
  return exact(c,["type","value"])&&known(checks,c.type)&&(flags.includes(c.type)?c.value===true:text.includes(c.type)?typeof c.value==="string"&&c.value.trim().length>0&&c.value.length<=80:number(c.value,0,999));
 }
 function valid(r){
  return !!(exact(r,["event","optional","limit","cost","conditions","steps"])&&known(events,r.event)&&typeof r.optional==="boolean"&&known(limits,r.limit)
   &&exact(r.cost,["gauge","life","discard"])&&number(r.cost.gauge)&&number(r.cost.life)&&number(r.cost.discard,0,10)
   &&Array.isArray(r.conditions)&&r.conditions.length<=6&&r.conditions.every(conditionValid)
   &&Array.isArray(r.steps)&&r.steps.length>=1&&r.steps.length<=10&&r.steps.every((a,i)=>exact(a,["type","count","ifSuccess"])&&known(actions,a.type)&&number(a.count,1,single.includes(a.type)?1:20)&&typeof a.ifSuccess==="boolean"&&(i>0||!a.ifSuccess)));
 }
 function conflict(c,r){
  const tags=c.abilities||c.attribute||[];
  if(r.event==="CAST"){
   if(!["spell","魔法"].includes(c.type)||tags.includes("set")||tags.includes("counter"))return "通常魔法だけに設定できます。";
   if(spells.has(c.id)||c.actions?.length)return "既存の自動効果または専用処理があります。通常魔法の解決時を重ねられません。";
  }else{
   if(!["monster","モンスター"].includes(c.type))return "モンスターだけに設定できます。";
   if(r.event==="CALL"&&(calls.has(c.id)||c.triggers?.some?.(t=>t?.event==="ON_CALL")))return "従来のコール時効果と重複します。追加効果は別のタイミングを選んでください。";
   if(r.event==="HIT"&&c.id==="BT01/0014")return "このカードにはダメージ時の固有処理があります。";
   if(r.event==="DESTROYED"&&c.name?.includes("丸山エミリー"))return "このカードには家族愛の処理があります。";
  }
  return "";
 }
 const describe=r=>r.steps.map(a=>(a.ifSuccess?"成功時のみ・":"")+actions[a.type]+(single.includes(a.type)?"":" "+a.count)).join(" → ");
 const price=r=>[r.cost.gauge?"ゲージ"+r.cost.gauge:"",r.cost.life?"ライフ"+r.cost.life:"",r.cost.discard?"手札"+r.cost.discard+"枚を捨てる":""].filter(Boolean).join("・")||"コストなし";
 return {events,checks,actions,limits,flags,text,single,valid,conflict,describe,price};
})();
// BW-RULES-5.1
// Dispatch only explicitly registered rules. Nested destruction is queued until the current sequence finishes.
const BW51=(()=>{
 const S=BW51Spec,pending=[];
 let resolving=false;
 function enqueue(owner,card,event){
  if(!card||!Array.isArray(card.effectRules)||gameState.gameOver)return;
  card.effectRules.slice(0,8).forEach((r,i)=>{
   if(r?.event!==event)return;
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
  if(t==="RECOVER")return gameState.players[o].drop.filter(c=>c.type==="monster").map(card=>({card,owner:o,slot:"drop"}));
  return fieldEntries(t==="RETURN"?o:otherOwner(o)).filter(e=>t==="DESTROY"||e.card.id!=="BT01/0027");
 }
 function possible(o,a){
  if(S.single.includes(a.type))return targets(o,a.type).length>0;
  if(a.type==="DRAIN")return gameState.players[otherOwner(o)].gauge>0;
  return true;
 }
 function payable(o,r){return canPay(o,r.cost)&&gameState.players[o].hand.length>=r.cost.discard;}
 async function doStep(o,a){
  const t=a.type,n=a.count,f=otherOwner(o),p=gameState.players[o],q=gameState.players[f];
  if(!possible(o,a)){addLog("対象がないため「"+S.actions[t]+"」を省略しました。");return false;}
  if(S.single.includes(t)){
   const entries=targets(o,t);
   const idx=await showChoiceDialog(S.actions[t],"対象を1枚選んでください。",entries.map((e,i)=>({
    label:(t==="RECOVER"?"ドロップ":slotLabel(e.slot))+"「"+e.card.name+"」",
    detail:"攻 "+effPower(e.card)+" ／ 防 "+effDefense(e.card)+" ／ 打 "+effCritical(e.card),value:i
   })),false);
   const e=entries[idx];if(!e||gameState.gameOver)return false;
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
 async function resolve({owner:o,card:c,r,i}){
  const key=["v51",o,r.limit==="ID"?c.id:c.uid,i].join(":");
  if(r.limit!=="NONE"&&gameState.oncePerTurn[key])return;
  if(!["DESTROYED","CAST"].includes(r.event)&&!fieldEntries(o).some(e=>e.card===c))return;
  if(!r.conditions.every(cond=>condition(cond,o))||!payable(o,r)||!possible(o,r.steps[0]))return;
  const viewer=currentViewOwner();
  const interact=r.optional||r.cost.discard>0||r.steps.some(a=>S.single.includes(a.type));
  if(interact&&viewer!==o)await ensureCounterView(o,null,{reason:"カード効果を確認"});
  try{
   if(gameState.gameOver)return;
   if(r.optional){
    const answer=await showChoiceDialog(c.name+"　／　"+S.events[r.event],S.describe(r),
     [{label:"発動する",detail:S.price(r),value:true}],"使わない");
    if(!answer)return;
   }
   const discarded=[];
   for(let j=0;j<r.cost.discard;j++){
    const pool=gameState.players[o].hand.filter(h=>!discarded.includes(h));
    const idx=await showChoiceDialog(c.name+"　／　手札コスト","捨てるカードを選択　"+(j+1)+" / "+r.cost.discard,
     pool.map((h,k)=>({label:h.name,detail:effectOneLine(h),value:k})),r.optional?"発動をやめる":false);
    if(idx==null||!pool[idx])return;
    discarded.push(pool[idx]);
   }
   if(gameState.gameOver||!payable(o,r)||!discarded.every(h=>gameState.players[o].hand.includes(h)))return;
   if(r.limit!=="NONE")gameState.oncePerTurn[key]=true;
   payCost(o,r.cost);discardCards(o,discarded);
   addLog(ownerLabel(o)+"「"+c.name+"」"+S.events[r.event]+" ／ "+S.price(r));
   render();
   let success=true;
   for(const action of r.steps){
    if(gameState.gameOver)break;
    if(action.ifSuccess&&!success){addLog("直前の処理が成功しなかったため「"+S.actions[action.type]+"」を省略しました。");continue;}
    success=await doStep(o,action);render();
   }
  }finally{
   if(!gameState.gameOver&&currentViewOwner()!==viewer)await ensureCounterView(viewer,null,{reason:"操作を再開"});
  }
 }
 async function flush(){
  if(resolving||!pending.length)return;
  resolving=true;
  try{
   let count=0;
   while(pending.length&&!gameState.gameOver){
    if(++count>128){addLog("連鎖上限に達したため処理を終了しました。");break;}
    await resolve(pending.shift());
   }
  }finally{
   pending.length=0;resolving=false;
   render();
   if(!gameState.attackResolving&&!gameState.pendingCounter&&!gameState.gameOver){
    for(const owner of pendingFamilyOwners){pendingFamilyOwners.delete(owner);await maybeFamilyCall(owner);}
   }
  }
 }
 function trigger(o,c,event){enqueue(o,c,event);return flush();}
 return {enqueue,field,flush,trigger,get busy(){return resolving;},get pending(){return pending.length>0;}};
})();
