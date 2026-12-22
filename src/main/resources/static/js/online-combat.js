"use strict";
/* 攻撃元の選択と矢印だけをブラウザで扱う。成否、ライフ、レストは配信を待って反映する。 */
window.BuddyCombat=function({$,text,el,room,playable,showCard,cardOf,label,slotNames,choose,move,controls}) {
  const zones=["left","center","right","item"];
  const board=()=>room()?.board;
  const state=()=>board()?.combat;
  const finishing=()=>!!board()?.self.finish;
  const node=(side,key)=>$(side+"-"+(key==="player"?"player-info":key));
  const piece=(field,k)=>k==="item"?field.item:field.monsters[k]?.card;
  const owns=k=>playable() && state()?.ready.includes(k);
  const linkBtn=$("link-btn"),arrow=$("attack-arrow-svg"),reply=$("retaliation");
  let linked=false,slots=[],drag=null,hover=null,deadline=0,timer=null,flashTimer;
  const selected=()=>slots.length>=(linked?2:1);
  const canTarget=k=>playable() && selected() && state().targets.includes(k);
  const names=()=>slots.map(k=>label(piece(board().self,k))).join(" ＋ ");
  const total=key=>slots.reduce((sum,k)=>{
    const v=cardOf(piece(board().self,k))[key];
    return sum+(v==="∞"?999999:Number(v||0));
  },0);
  function summary(target) {
    if(!linked && !slots.length)return "";
    const f=board().opponent;
    const title=(linked?"連携 "+slots.length+"枚":"攻撃")+"　攻 "+total("power")+"　打 "+total("critical");
    if(target==="player")return title+"\n→ 相手プレイヤー";
    if(f.monsters[target]){
      const p=piece(f,target);
      return title+"\n→ "+label(p)+"　防 "+cardOf(p).defense;
    }
    return title+(f.monsters.center?"\n直接攻撃不可　中央に「"+label(piece(f,"center"))+"」":"\n直接攻撃できます");
  }
  function reset() {
    linked=false;
    slots=[];
    stopDrag();
  }
  function source(key) {
    if(!owns(key))return false;
    showCard(piece(board().self,key));
    if(linked)slots=slots.includes(key)?slots.filter(k=>k!==key):[...slots,key];
    else slots=slots[0]===key?[]:[key];
    hover=null;
    controls();
    return true;
  }
  linkBtn.onclick=()=>{
    if(!playable() || finishing() || state().ready.length<2)return;
    linked=!linked;
    slots=[];
    hover=null;
    controls();
  };
  async function attack(key) {
    if(!canTarget(key))return;
    const {revision,id}=room().sync,attackers=[...slots];
    let payTax;
    if(linked){
      const tax=state().linkTax[key]||0, gauge=board().self.gauge;
      const options=tax ? [
        ...(gauge>=tax?[{label:"ゲージ "+tax+" を払って攻撃",detail:"残り "+(gauge-tax),value:true}]:[]),
        {label:gauge>=tax?"払わない":"ゲージ不足のまま攻撃",detail:"攻撃は無効になり、攻撃回数を消費します",value:false}
      ] : [{label:slots.length+"枚で攻撃する",value:true}];
      const ok=await choose(tax?"サイドチャネル攻撃":"連携攻撃の確認",names()+"\n"+summary(key)+
        (tax?"\nゲージ "+tax+" を払わないと無効になります。":""),options,"選び直す");
      if(ok===null || room()?.sync.id!==id || room().sync.revision!==revision || !canTarget(key))return;
      if(tax)payTax=ok;
    }
    reset();
    move("ATTACK",{attackers,target:key,rev:revision,payTax});
  }
  function select(own,key) {
    if(!playable() || (board().phase!=="ATTACK" && !finishing()))return false;
    if(own)return source(key);
    if(!canTarget(key))return false;
    attack(key);
    return true;
  }
  const direct=node("opp","player");
  direct.onclick=()=>attack("player");
  direct.onkeydown=e=>{
    if((e.key==="Enter" || e.key===" ") && canTarget("player")){e.preventDefault();attack("player");}
  };
  function highlights() {
    for(const k of zones) {
      const src=node("self",k);
      src.classList.toggle("can-attack",!!owns(k));
      src.classList.toggle("attack-source-active",slots.includes(k));
    }
    for(const k of ["left","center","right","player"]) {
      const dst=node("opp",k);
      dst.classList.toggle("attack-target",!!canTarget(k));
      dst.classList.toggle("attack-target-hover",hover===k && !!canTarget(k));
    }
    direct.tabIndex=canTarget("player")?0:-1;
    if(canTarget("player"))direct.setAttribute("role","button");
    else direct.removeAttribute("role");
  }
  function hints() {
    if(linked)return selected()?"攻撃対象を選択 ／ 再クリックで解除":"攻撃するカードを2枚以上選択";
    if(slots.length)return "赤く光っている相手を選んでください";
    const b=board();
    if(finishing())return "必殺技　スタンド中の《"+b.self.finish.race+"》を1枚選んでください";
    if(b.active===b.first && b.turn===1 && state().last)return "先攻1ターン目の攻撃は1回までです";
    if(!state().ready.length)return b.self.item && b.self.monsters.center?
      "自分のセンターにモンスターがいる間は装備で攻撃できません":"攻撃できるカードがありません";
    return "クリックかドラッグで攻撃 ／ 連携は右のボタンから";
  }
  function render(show) {
    if(!state())return;
    highlights();
    const active=show && (board().phase==="ATTACK" || finishing());
    linkBtn.hidden=!active || finishing();
    linkBtn.disabled=!playable() || state().ready.length<2;
    linkBtn.setAttribute("aria-pressed",String(linked));
    linkBtn.textContent=linked?"連携を解除":state().ready.length>=2?"連携攻撃":"連携攻撃（2枚必要）";
    if(active){
      text("action-hint-inline",hints());
      if(linked || slots.length){
        $("battle-context").hidden=false;
        text("matchInfo",summary(hover));
      }
    }
  }

  // クリックとドラッグを8pxで判別。キャンセル・切断・盤面更新時はドラッグも解除。
  function stopDrag() {
    drag=null;hover=null;
    arrow.setAttribute("hidden","");
    window.removeEventListener("pointermove",motion);
    window.removeEventListener("pointerup",release);
    window.removeEventListener("pointercancel",cancel);
    window.removeEventListener("blur",cancel);
  }
  function cancel() {reset();controls();}
  function hit(e) {
    const target=document.elementFromPoint(e.clientX,e.clientY)?.closest(".attack-target");
    const key=target?.dataset.attackTarget || target?.dataset.slot;
    return canTarget(key)?key:null;
  }
  function motion(e) {
    if(!drag || drag.id!==e.pointerId)return;
    const {x,y,ox,oy,key}=drag;
    if(!drag.moved){
      if(Math.hypot(e.clientX-x,e.clientY-y)<8)return;
      if(!owns(key))return cancel();
      drag.moved=true;slots=[key];
      showCard(piece(board().self,key));
      controls();
    }
    const tx=e.clientX,ty=e.clientY;
    const cy=Math.min(oy,ty)-Math.min(80,Math.hypot(tx-ox,ty-oy)*.22);
    $("attack-arrow-start").setAttribute("cx",ox);
    $("attack-arrow-start").setAttribute("cy",oy);
    $("attack-arrow-path").setAttribute("d","M "+ox+" "+oy+" Q "+((ox+tx)/2)+" "+cy+" "+tx+" "+ty);
    arrow.removeAttribute("hidden");
    const next=hit(e);
    if(next!==hover){hover=next;controls();}
  }
  function release(e) {
    if(!drag || drag.id!==e.pointerId)return;
    const moved=drag.moved,key=moved?hit(e):null;
    stopDrag();
    if(!moved)return;
    // タッチ端末の合成クリックで同じ攻撃元を再選択しない。
    const suppress=ev=>{ev.preventDefault();ev.stopImmediatePropagation();};
    window.addEventListener("click",suppress,{once:true,capture:true});
    setTimeout(()=>window.removeEventListener("click",suppress,true),0);
    if(key)attack(key);else cancel();
  }
  for(const key of zones){
    node("self",key).addEventListener("pointerdown",e=>{
      if(e.button!==0 || !e.isPrimary || linked || !owns(key))return;
      const r=e.currentTarget.getBoundingClientRect();
      drag={key,id:e.pointerId,x:e.clientX,y:e.clientY,ox:r.left+r.width/2,oy:r.top+r.height/2,moved:false};
      window.addEventListener("pointermove",motion);
      window.addEventListener("pointerup",release);
      window.addEventListener("pointercancel",cancel);
      window.addEventListener("blur",cancel);
    });
  }
  for(const key of ["left","center","right","player"]){
    const dst=node("opp",key);
    dst.addEventListener("pointerenter",()=>{if(!drag && canTarget(key)){hover=key;controls();}});
    dst.addEventListener("pointerleave",()=>{if(!drag && hover===key){hover=null;controls();}});
  }

  function clearFlash() {
    clearTimeout(flashTimer);
    $("battle").querySelectorAll(".battle-source,.battle-target").forEach(n=>n.classList.remove("battle-source","battle-target"));
  }
  function clock() {
    const seconds=Math.max(0,Math.ceil((deadline-performance.now())/1000));
    if(reply.open)text("retaliation-time","残り "+seconds+"秒　／　時間切れで自動選択");
    else text("matchInfo","相手が反撃対象を選択中　残り "+seconds+"秒");
  }
  reply.oncancel=e=>e.preventDefault();
  function hide() {
    reset();clearFlash();clearInterval(timer);timer=null;
    reply.close();
    $("retaliation-options").replaceChildren();
  }
  function sync(live,changed,previous) {
    const c=state(),b=board();
    if(!c || !live || room().sync.phase==="PAUSED"){hide();return;}
    const mine=room().sync.seat===b.active;
    if(changed){
      clearFlash();
      if(c.last && (c.last.number!==previous?.number || c.last.result!==previous?.result)){
        const last=c.last;
        for(const k of last.sources)node(mine?"self":"opp",k).classList.add("battle-source");
        node(mine?"opp":"self",last.target).classList.add("battle-target");
        flashTimer=setTimeout(clearFlash,980);
        if(!b.winner)BuddyLobby.toast(last.result);
      }
    }
    if(!c.retaliation.length){
      reply.close();clearInterval(timer);timer=null;
      return;
    }
    deadline=performance.now()+c.remainingMs;
    if(!mine && !reply.open){
      for(const id of ["inspect-card","dropViewer","gameChat"])$(id).close();
      $("retaliation-options").replaceChildren(...c.retaliation.map(k=>{
        const btn=el("button","counter-option-btn",slotNames[k]+"「"+label(piece(b.opponent,k))+"」");
        btn.onclick=()=>move("RETALIATE",{target:k});
        return btn;
      }));
      reply.showModal();
    }
    clock();
    if(timer===null)timer=setInterval(clock,250);
  }
  return {select,render,reset,sync,hide};
};
