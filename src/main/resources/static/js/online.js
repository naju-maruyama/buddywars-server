(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const client = window.BuddyLobby;
  const cards = new Map();
  const text = (id,value) => { $(id).textContent = value; };
  const node = (tag,label,cls) => {
    const el = document.createElement(tag);
    if (label != null) el.textContent = label;
    if (cls) el.className=cls;
    return el;
  };
  let state, live=false, lastUpdate=0, joining=false, previousChat="", previousFriends="";
  const fallback = "./image/holy-dragon-idle.png";
  function avatar(card) {
    const img = node("img",null,"portrait");
    img.alt="";
    const art = BuddyCardArt.resolve(cards,card.icon);
    const reset = () => { img.classList.add("default"); img.src=fallback; };
    if (art) {
      img.addEventListener("error",reset,{once:true});
      img.src = art.image;
    } else reset();
    return img;
  }

  function openDialog(join) {
    joining=join;
    $("entryForm").reset();
    $("codeRow").hidden=!join;
    $("code").required=join;
    text("dialogTitle",join?"ルームに参加":"ルームを作成");
    text("submit",join?"参加する":"作成する");
    text("entryError","");
    text("hint",join?"鍵のないルームはパスワードを空欄にしてください。":"招待を承認したフレンドはパスワードなしで参加できます。ゲーム専用の合言葉を使ってください。");
    $("entry").showModal();
    if (join) $("code").focus();
  }
  $("create").onclick=()=>openDialog(false);
  $("join").onclick=()=>openDialog(true);
  $("cancel").onclick=()=>$("entry").close();
  $("entry").onclose=()=>$("entryForm").reset();
  $("entryForm").onsubmit=async e=>{
    e.preventDefault();
    if ($("submit").disabled) return;
    $("submit").disabled=true;
    const ok=await client.send(joining?"JOIN":"CREATE",{code:$("code").value,password:$("password").value});
    $("submit").disabled=false;
    if (ok) $("entry").close();
    else text("entryError",joining?"参加できません。番号・パスワード・空き状況を確認して再試行してください。":"作成できません。接続を確認し、少し待って再試行してください。");
  };

  function friends() {
    const r = state.room;
    const show = !r || (!r.other && !r.invited && r.sync.phase==="WAIT");
    $("friendsPanel").hidden=!show;
    if (!show) { previousFriends=""; return; }
    const signature=JSON.stringify([state.friends,state.visible,live]);
    if(signature===previousFriends)return;
    previousFriends=signature;
    const list=[...state.friends];
    const score={ONLINE:0,ROOM:1,PLAYING:2,OFFLINE:3};
    list.sort((a,b)=>score[a.status]-score[b.status]);
    $("private").hidden=state.visible;
    text("count","オンライン "+list.filter(f=>f.status!=="OFFLINE").length+" / "+list.length);
    const rows=list.map(f=>{
      const line=node("div",null,"friend");
      const profile=node("div");
      profile.append(avatar(f.card),node("b",f.card.name));
      line.append(profile,node("span",client.statuses[f.status],f.status==="ONLINE"?"online":""));
      const btn=node("button","招待");
      btn.disabled=!live || f.status!=="ONLINE" || !state.visible;
      btn.onclick=async()=>{btn.disabled=true;await client.invite(f.id);btn.disabled=!live;};
      line.append(btn);
      return line;
    });
    if (!list.length && state.visible) rows.push(node("p","招待できるフレンドがいません。フレンド管理から追加できます。","empty"));
    $("friends").replaceChildren(...rows);
  }

  function fighter(id,card,me,ready) {
    const box=$(id);
    box.classList.add("fighter");
    if (!card) {
      box.replaceChildren(node("b","参加待ち"),node("small","ルームIDを相手に伝えましょう"));
      return;
    }
    const title=card.title==="beginner"?"駆け出しのファイター":"";
    const role=(id==="a"?"ホスト":"ゲスト")+(me?" ・ 自分":"");
    const badge=state.room.playing?"対戦テスト中":ready?"準備完了":"準備中";
    box.replaceChildren(node("small",role),avatar(card),node("small",title),node("b",card.name),node("span",badge,ready?"green":""));
  }
  function chat(r) {
    $("chat").hidden=!r.other;
    if (!r.other) return;
    if (!$("phrases").children.length) {
      state.phrases.forEach((phrase,i)=>{
        const button=node("button",phrase);
        button.onclick=()=>client.send("CHAT",{phrase:i});
        $("phrases").append(button);
      });
    }
    const key = JSON.stringify([r.sync.id,r.chat]);
    if (previousChat!==key) {
      previousChat=key;
      const lines=r.chat.map(line=>{
        const mine=line.seat===r.sync.seat;
        return node("p",(mine?"自分":r.other.name)+"　"+state.phrases[line.phrase],mine?"mine":"");
      });
      $("history").replaceChildren(...lines);
      $("history").scrollTop=$("history").scrollHeight;
    }
    for (const b of $("phrases").children) b.disabled=!live || r.sync.phase==="PAUSED";
  }

  function clock(){
    const r=state?.room;
    if (!r || !live) return;
    const s=r.sync;
    const seconds=ms=>Math.max(0,Math.ceil((ms-performance.now()+lastUpdate)/1000));
    if (s.phase==="PAUSED") text("secondary","再接続まで "+seconds(s.graceMs)+"秒");
    else if (r.invited) text("secondary","招待期限まで "+seconds(r.inviteMs)+"秒");
    else if (s.phase==="CHOICE") text("secondary","対抗期限まで "+seconds(s.choiceMs)+"秒");
  }

  function showRoom(r) {
    if ($("entry").open) $("entry").close();
    const s=r.sync;
    text("number",s.code);
    $("locked").hidden=!r.locked;
    const mine=s.seat==="A";
    fighter(mine?"a":"b",state.me,true,r.ready);
    fighter(mine?"b":"a",r.other,false,r.otherReady);
    for (const b of $("controls").children) b.hidden=true;
    $("leave").disabled=!live;
    let title="",sub="";
    if (!live) title="接続を確認しています";
    else if (s.phase==="PAUSED") title="相手の再接続を待っています";
    else if (r.invited) {
      title=(state.friends.find(f=>f.id===r.invited)?.card.name || "フレンド")+" さんを招待中";
      $("cancelInvite").hidden=false;
    } else if(!r.other) {
      title="対戦相手を待っています";
      sub=r.locked?"ID参加にはパスワードが必要です。招待した相手は承認だけで参加できます。":"フレンドに招待を送るか、ルームIDを伝えてください。";
    } else if(!r.playing) {
      title=r.ready?"相手の準備を待っています":"対戦相手が揃いました";
      sub="2人の準備が完了すると模擬攻撃に進みます。";
      $("ready").hidden=false;
      text("ready",r.ready?"準備を取り消す":"準備完了");
    } else if (s.phase==="CHOICE") {
      title=s.mine?"攻撃を受けました。対抗しますか？":"相手が対抗を選んでいます";
      $("counter").hidden=$("pass").hidden=!s.mine;
    } else {
      title=s.mine?"あなたの攻撃です":"相手の攻撃を待っています";
      sub=s.result ? "処理 "+s.resolved+"回目 ｜ "+s.result : "攻撃テストでは相手に30秒の対抗時間があります。";
      $("attack").hidden=$("direct").hidden=!s.mine;
    }
    text("status",title);text("secondary",sub);
    clock();chat(r);
  }
  for(const id of ["attack","direct","counter","pass"]) $(id).onclick=()=>client.send(id.toUpperCase());
  $("ready").onclick=()=>client.send(state.room.ready?"UNREADY":"READY");
  $("cancelInvite").onclick=()=>client.send("CANCEL",{target:state.room.invited});
  $("leave").onclick=()=>{
    if (!state.room.other || confirm("退出すると両者のルームが終了します。退出しますか？")) client.send("LEAVE");
  };
  $("copy").onclick=async()=>{
    try {await navigator.clipboard.writeText(state.room.sync.code);client.toast("ルームIDをコピーしました。");}
    catch {client.toast("ルームIDは "+state.room.sync.code+" です。");}
  };
  $("retry").onclick=client.reconnect;

  client.listen((next,connected,stopped)=>{
    state=next;live=connected;lastUpdate=performance.now();
    text("connection",stopped?"別タブで接続中":live?(location.protocol==="https:"?"WSS 接続中":"WS 接続中"):"接続中…");
    $("connection").classList.toggle("live",live);
    $("retry").hidden=!stopped && (live || !state);
    $("create").disabled=$("join").disabled=!live;
    if (!state) return;
    text("myName",state.me.name);
    $("menu").hidden=!!state.room;
    $("room").hidden=!state.room;
    if (state.room) showRoom(state.room);
    friends();
  });
  fetch("./data/cards.json").then(r=>r.json()).then(rows=>{
    rows.forEach(c=>cards.set(c.id,c));
    previousFriends="";
    if (state) {friends();if (state.room) showRoom(state.room);}
  }).catch(()=>{});
  setInterval(clock,250);
})();
