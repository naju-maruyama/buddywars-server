"use strict";
// 設置魔法の公開情報と起動。裏向きのソウルは公開コマンドの応答まで参照しない。
window.BuddySpecial=function({$,el,room,playable,choose,move,showCard,clearSelection,cardOf,label,slotNames}){
  const valid=sync=>playable() && room().sync.id===sync.id && room().sync.revision===sync.revision;
  const soulText=p=>p.soulCount?"（ソウル "+p.soulCount+"）":"";
  function render(side,field){
    const btn=$(side+"-set"), own=side==="self", sets=field.sets;
    btn.replaceChildren("設置魔法"+(sets.length>1?" "+sets.length+"枚":""));
    btn.disabled=!sets.length;
    btn.classList.toggle("has-set-cards",!!sets.length);
    const active=own && (field.revealing>=0 || Object.values(room().board.activations).some(a=>!a.reason));
    btn.classList.toggle("can-activate",active);
    if(!sets.length)btn.append(document.createElement("br"),"なし");
    for(const p of sets)btn.append(el("span","set-label",label(p.card)+soulText(p)));
    btn.title=sets.map(p=>label(p.card)+soulText(p)).join("\n");
    btn.onclick=()=>open(own);
  }
  async function open(own){
    if(!room() || $("costChoice").open)return;
    clearSelection();
    const {board:b,sync}=room(), field=own?b.self:b.opponent;
    if(own && field.revealing>=0 && playable())return resolve();
    const choices=field.sets.map((p,i)=>{
      const a=own?b.activations[i]:null;
      const detail=p.revealed.length?p.revealed.map(label).join("、"):a?.reason || (a?.type==="SOUL_CALL"?"ソウルを公開してコールを選択":
        a?"起動コスト　ゲージ "+a.gauge:"カードの詳細を見る");
      return {value:i,label:label(p.card)+soulText(p),detail};
    });
    const index=choices.length===1 && field.revealing<0?0:await choose(own?"自分の設置魔法":"相手の設置魔法","カードを選んでください。",choices,"閉じる");
    if(index===null || room()?.sync.id!==sync.id || room().sync.revision!==sync.revision)return;
    const p=field.sets[index],title=label(p.card),a=own?b.activations[index]:null;
    showCard(p.card);
    if(!a || !valid(sync))return;
    if(a.reason){BuddyLobby.toast(a.reason);return;}
    const reveal=a.type==="SOUL_CALL";
    const options=a.targets.length?a.targets.map(k=>({value:k,label:slotNames[k]+"「"+label(field.monsters[k].card)+"」",detail:"手札に戻す"})):
      [{value:"",label:reveal?"ソウルを公開する":"ゲージ "+a.gauge+" を払って起動",detail:reveal?"公開後は取り消せません":"ライフを1回復"}];
    const target=await choose(title,reveal?"ソウルを双方に公開し、コールするか選びます。":
      a.targets.length?"ゲージ "+a.gauge+" を払って手札に戻すカードを選んでください。":"このターンに1回だけ起動できます。",options);
    if(target===null || !valid(sync))return;
    await move("ACTIVATE_SET",{rev:sync.revision,setIndex:index,target});
    if(reveal && playable() && room().board.self.revealing>=0)resolve();
  }
  async function resolve(){
    if(!playable() || $("costChoice").open)return;
    const {sync,board:b}=room(),field=b.self,p=field.sets[field.revealing];
    if(!p)return;
    const options=b.soulOptions.map(o=>{
      const c=p.revealed[o.index],d=cardOf(c);
      return {value:o,label:label(c),detail:"ゲージ "+d.cost.gauge+" ／ ライフ "+d.cost.life+" ／ サイズ "+d.size};
    });
    options.push({value:false,label:"コールしない",detail:"設置魔法とソウルをすべてドロップへ"});
    const picked=await choose(label(p.card),"公開したソウル　"+p.revealed.map(label).join("、")+"\n"+
      (b.soulOptions.length?"コールするカードを選んでください。":"コール可能なカードはありません。"),options,"あとで選ぶ");
    if(picked===null || !valid(sync))return;
    let target="";
    if(picked){
      target=await choose(label(p.revealed[picked.index]),"コール先を選んでください。",picked.slots.map(k=>({
        value:k,label:slotNames[k],detail:field.monsters[k]?"「"+label(field.monsters[k].card)+"」と入れ替え":"空き"})),"選び直す");
      if(!valid(sync))return;
      if(target===null)return resolve();
    }
    move("RESOLVE_SOUL",{rev:sync.revision,soulIndex:picked?picked.index:-1,target});
  }
  return {render,resolve};
};
