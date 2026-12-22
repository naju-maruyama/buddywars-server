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
    const badge=ready?"準備完了":"準備中";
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

  const board = window.BuddyOpening(cards);
  let roomKey="", decks=[], pending=false, fetching=false, generation=0, loadError="";
  function chosen() {
    return decks.find(d=>String(d.id)===$("myDeck").value);
  }

  function picker(r) {
    $("pick").hidden=!r.other || r.playing;
    if ($("pick").hidden) return;
    const locked=r.ready || pending || fetching || !live || r.sync.phase==="PAUSED";
    $("myDeck").disabled=locked || !decks.length;
    $("refreshDecks").disabled=locked;
    $("ready").disabled=pending || (!r.ready && (!chosen() || fetching));
    const d=r.selected || chosen();
    if (r.selected) {
      if (![...$("myDeck").options].some(o=>o.value===String(d.id)))
        $("myDeck").add(new Option(d.name,d.id));
      $("myDeck").value=String(d.id);
    }
    const help=$("deckHelp");
    help.hidden=!!r.ready || fetching || decks.length>0;
    help.firstElementChild.textContent=loadError || "デッキを保存してから一覧を更新してください。";
    const box=$("deckPreview");
    box.replaceChildren();
    if (!d) return;
    const id=d.buddy || d.buddyCardId;
    const sec=d.secret ?? d.cards?.some(x=>x.id===id && x.secretCount>0);
    const art=BuddyCardArt.resolve(cards,id+(sec?"#sec":""));
    if (art) {
      const img=node("img"); img.alt=""; img.onerror=()=>img.remove(); img.src=art.image;
      box.append(img);
    }
    const info=node("div");
    const label=art?.label || cards.get(id)?.name || id;
    const count=d.cards?.reduce((sum,x)=>sum+x.count,0) ?? 50;
    info.append(node("b","バディ　"+label),node("small",(d.world || worlds.get(d.deckId) || d.deckId)+"　／　"+count+"枚　／　"+(r.ready?"選択確定":"自分だけに表示")));
    box.append(info);
  }
  const worlds=new Map();
  async function loadDecks(keep="") {
    const version=++generation;
    fetching=true;loadError="";decks=[];
    $("myDeck").replaceChildren(new Option("読み込み中…",""));
    picker(state.room);
    try {
      const res=await fetch("/api/decks",{cache:"no-store",redirect:"error"});
      if (!res.ok) throw Error();
      const list=await res.json();
      if (version!==generation) return;
      if (!Array.isArray(list)) throw Error();
      decks=list;
    } catch { if (version===generation) loadError="デッキを取得できません。一覧更新をお試しください。"; }
    if (version!==generation) return;
    fetching=false;
    $("myDeck").replaceChildren(new Option(decks.length?"使用デッキを選択":"デッキなし",""),
      ...decks.map(d=>new Option(d.name+"　／　"+(worlds.get(d.deckId)||d.deckId),d.id)));
    if (decks.some(d=>String(d.id)===keep)) $("myDeck").value=keep;
    if (state.room) picker(state.room);
  }
  $("refreshDecks").onclick=()=>loadDecks($("myDeck").value);
  $("myDeck").onchange=()=>picker(state.room);

  function clock(){
    const r=state?.room;
    if (!r) return;
    const s=r.sync;
    const seconds=ms=>Math.max(0,Math.ceil((ms-performance.now()+lastUpdate)/1000));
    const active=r.board && !r.board.winner;
    $("turnTime").hidden=!active;
    if(active){
      const run=live && s.turnRunning;
      const t=run?seconds(s.turnMs):Math.ceil(s.turnMs/1000);
      const display=Math.floor(t/60)+":"+String(t%60).padStart(2,"0");
      if($("turnTimeValue").textContent!==display)text("turnTimeValue",display);
      $("turnTime").classList.toggle("low",t<=30 && run);
      $("turnTime").classList.toggle("held",!run);
      $("turnTime").title=(s.seat===r.board.active?"自分":"相手")+"のターン残り時間"+(run?"":"（一時停止）");
    }
    if (!live) return;
    if (s.phase==="PAUSED") {
      const remaining="再接続の猶予　残り "+seconds(s.graceMs)+" 秒";
      if(r.board && $("pauseDetail").textContent!==remaining)text("pauseDetail",remaining);
      text(r.board?"matchInfo":"secondary",remaining);
    }
    else if (r.invited) text("secondary","招待期限まで "+seconds(r.inviteMs)+"秒");

  }

  function showRoom(r) {
    if ($("entry").open) $("entry").close();
    const s=r.sync;
    chat(r);
    board.show(state,live,roomKey===s.id);
    if (r.board) { clock(); return; }
    if (r.other && roomKey!==s.id) {
      roomKey=s.id;
      loadDecks();
    }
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
    } else {
      title=r.ready?"相手の準備を待っています":"対戦相手が揃いました";
      sub=r.ready?"デッキを変更するときは準備を取り消してください。":"2人の準備が完了すると、先攻・後攻を抽選します。";
      $("ready").hidden=false;
      text("ready",r.ready?"準備を取り消す":"準備完了");
    }
    text("status",title);text("secondary",sub);
    picker(r);clock();
  }
  $("ready").onclick=async()=>{
    if(pending || !live) return;
    const cancel=state.room.ready, deck=chosen();
    if(!cancel && !deck)return;
    pending=true;
    picker(state.room);
    await client.send(cancel?"UNREADY":"READY",cancel?{}:{deckId:deck.id});
    pending=false;
    if(state.room && !state.room.playing) {
      if(cancel && !state.room.ready) loadDecks($("myDeck").value);
      else picker(state.room);
    }
  };
  $("cancelInvite").onclick=()=>client.send("CANCEL",{target:state.room.invited});
  $("leave").onclick=()=>{
    if (!state?.room || !live) return;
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
    const playing=state.room?.board && !state.room.board.winner;
    const paused=state.room?.sync.phase==="PAUSED";
    $("pauseNotice").hidden=!playing || live && !paused;
    if(!$("pauseNotice").hidden){
      text("pauseTitle",stopped?"別のタブで接続中":live?"相手の再接続を待っています":"サーバーに再接続中…");
      text("pauseDetail",stopped?"このタブで続けるには「再接続」を押してください":live?"":"切断検知から120秒以内に復帰してください");
    }
    text("myName",state.me.name);
    $("menu").hidden=!!state.room;
    $("room").hidden=!state.room;
    if (state.room) showRoom(state.room);
    else {
      board.hide();
      generation++; roomKey=""; decks=[]; fetching=false;
      $("myDeck").replaceChildren();
      $("deckPreview").replaceChildren();
      $("history").replaceChildren(); previousChat="";
    }
    friends();
  });
  const data=name=>fetch("./data/"+name+".json",{cache:"no-cache"}).then(r=>r.json());
  Promise.all([data("cards"),data("decks")]).then(([rows,defs])=>{
    defs.forEach(d=>worlds.set(d.id,d.world));
    for (const opt of $("myDeck").options) {
      const d=decks.find(x=>String(x.id)===opt.value);
      if (d) opt.text=d.name+"　／　"+(worlds.get(d.deckId)||d.deckId);
    }
    rows.forEach(c=>cards.set(c.id,c));
    previousFriends="";
    if (state) {friends();if (state.room) showRoom(state.room);}
  }).catch(()=>client.toast("カード情報を読み込めません。再読み込みしてください。"));
  setInterval(clock,250);
})();
