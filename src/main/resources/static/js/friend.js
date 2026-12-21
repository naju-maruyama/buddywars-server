"use strict";
const $ = id => document.getElementById(id);
let data = {friends:[],incoming:[],outgoing:[],blocks:[]}, me, selected = null, busy = false;
const cards = new Map();
const titles = {beginner:"駆け出しのファイター"};
const worlds = {"ドラゴンW":"ドラゴンワールド","デンジャーW":"デンジャーワールド","マジックW":"マジックワールド"};
const msg = (id,text,error=false) => {$(id).textContent=text;$(id).classList.toggle("error",error);};
async function api(path,method="GET",body) {
  const headers = {"X-Buddy-Friend":"1"};
  const options={method,headers,credentials:"same-origin",cache:"no-store"};
  if(body!==undefined){headers["Content-Type"]="application/json";options.body=JSON.stringify(body);}
  const res=await BuddyApi.fetch(path,options);
  if(res.status===401){location.replace("./login.html?next=friend.html");throw new Error("ログインしてください");}
  if(!res.ok){const j=await res.json().catch(()=>({}));throw new Error(j.message||`通信エラー (${res.status})`);}
  if(method!=="GET")return;
  return res.json();
}
function node(tag,text,cls) {const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;}
function art(box,id) {
  const artwork=BuddyCardArt.resolve(cards,id);
  if(!artwork){box.textContent="未設定";return;}
  const img=node("img");img.src=artwork.image;img.alt=artwork.label;img.addEventListener("error",()=>{box.textContent="画像なし";},{once:true});box.append(img);
}
function switchTab(name) {
  document.querySelectorAll("[data-tab]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.tab===name)));
  document.querySelectorAll("[data-panel]").forEach(p=>p.hidden=p.dataset.panel!==name);
}
function button(label,handler,cls="chip") {
  const b=node("button",label,cls);b.type="button";b.addEventListener("click",handler);return b;
}
function player(profile) {
  const row=node("article",undefined,"friend-row");
  const identity=node("div",undefined,"identity");
  const avatar=node("div",undefined,"avatar");art(avatar,profile?.iconCardId);
  const info=node("div",undefined,"identity-text");
  info.append(node("p",profile?(titles[profile.title]||""):"プロフィール非公開","eyebrow"),
      node("h3",profile?.playerName||"非公開プレイヤー"));
  if(profile)info.append(node("p",profile.publicId,"muted"));
  identity.append(avatar,info);row.append(identity);
  if(profile) {
    const details=node("details",undefined,"friend-details");
    details.append(node("summary","プロフィールを見る"));
    const buddy=node("div",undefined,"card-art");art(buddy,profile.buddyCardId);details.append(buddy);
    details.append(node("p",`バディ：${BuddyCardArt.resolve(cards,profile.buddyCardId)?.label||"未設定"}`),node("p",`ワールド：${worlds[profile.favoriteWorld]||"未設定"}`),node("p",profile.bio||"自己紹介なし","bio"));
    row.append(details);
  }
  const actions=node("div",undefined,"friend-actions");row.append(actions);
  return {row,actions};
}
async function refresh() {
  data=await api("/api/friends");
  $("totalFriends").textContent=data.friends.length;
  $("totalIncoming").textContent=data.incoming.length;
  $("totalOutgoing").textContent=data.outgoing.length;
  renderList("friends",data.friends,["remove","block"]);
  renderList("incoming",data.incoming,["accept","decline","block"]);
  renderList("outgoing",data.outgoing,["cancel","block"]);
  renderList("blocks",data.blocks,["unblock"]);
  renderSearch();
}
const labels={accept:"承認",decline:"拒否",cancel:"取り消し",remove:"フレンド解除",block:"ブロック",unblock:"ブロック解除"};
function renderList(id,items,actions) {
  const box=$(id);box.replaceChildren();
  if(!items.length){box.append(node("p","該当するプレイヤーはいません。","muted"));return;}
  for(const item of items) {
    const card=player(item.profile);
    if(id==="friends" && item.profile && window.BuddyLobby) {
      const slot=node("span",undefined,"bw-friend-invite");
      slot.dataset.friendId=item.profile.publicId;
      card.actions.append(slot);
      window.BuddyLobby.attach(slot);
    }
    for(const action of actions)card.actions.append(button(labels[action],()=>{
      if(["remove","block","unblock","decline","cancel"].includes(action)&&!confirm(`${labels[action]}しますか？`))return;
      mutate(action==="unblock"?`/api/friends/blocks/${item.id}`:`/api/friends/relations/${item.id}/${action}`,
        action==="unblock"?"DELETE":"POST",undefined,`${labels[action]}しました。`);
    },action==="accept"?"primary":action==="block"||action==="remove"?"chip friend-danger":"chip"));
    box.append(card.row);
  }
}
async function mutate(path,method,body,success) {
  if(busy)return;busy=true;msg("friendStatus","処理中…");
  const disabled=[...document.querySelectorAll("#friendContent button:not(:disabled)")];disabled.forEach(b=>b.disabled=true);
  try {
    await api(path,method,body);
    if(path.endsWith("/blocks")||path.endsWith("/block")){selected=null;$("result").replaceChildren();}
    try {await refresh();window.BuddyLobby?.refresh();msg("friendStatus",success);}
    catch(err){msg("friendStatus",`${success} 一覧の更新に失敗しました：${err.message}`,true);}
  } catch(err){msg("friendStatus",err.message,true);}
  finally{busy=false;disabled.forEach(b=>b.disabled=false);}
}
function renderSearch(){
  const box=$("result");box.replaceChildren();
  if(!selected)return;
  const card=player(selected);
  const relation=[...data.friends,...data.incoming,...data.outgoing].find(e=>e.profile?.publicId===selected.publicId);
  if(relation)card.actions.append(node("span",{FRIEND:"フレンド登録済み",INCOMING:"受信した申請あり（申請管理へ）",OUTGOING:"申請中"}[relation.state],"muted"));
  else if(!me?.discoverable)card.actions.append(node("p","申請するにはマイページで自分のプロフィールを公開してください。","muted"));
  else card.actions.append(button("フレンド申請",()=>mutate("/api/friends/requests","POST",{publicId:selected.publicId},"フレンド申請を送信しました。"),"primary"));
  card.actions.append(button("ブロック",()=>{
    if(confirm("このプレイヤーをブロックしますか？"))mutate("/api/friends/blocks","POST",{publicId:selected.publicId},"ブロックしました。");
  },"chip friend-danger"));
  box.append(card.row);
}
async function search() {
  if(busy)return;busy=true;selected=null;renderSearch();
  const submit=$("friendSearch").querySelector("button");submit.disabled=true;msg("searchMessage","検索中…");
  try{
    const id=$("searchId").value.trim().toUpperCase();
    if(id===me?.profile.publicId){msg("searchMessage","自分のプレイヤーIDです。");return;}
    selected=await api("/api/profiles/search?id="+encodeURIComponent(id));renderSearch();msg("searchMessage","");
  }catch(err){msg("searchMessage",err.message,true);}
  finally{busy=false;submit.disabled=false;}
}
document.querySelectorAll("[data-tab]").forEach(b=>b.addEventListener("click",()=>switchTab(b.dataset.tab)));
$("friendSearch").addEventListener("submit",e=>{e.preventDefault();search();});
$("refresh").addEventListener("click",async()=>{
  if(busy)return;busy=true;$("refresh").disabled=true;
  try{selected=null;me=await api("/api/profiles/me");await refresh();window.BuddyLobby?.refresh();msg("friendStatus","一覧を更新しました。");}
  catch(e){msg("friendStatus",e.message,true);}finally{busy=false;$("refresh").disabled=false;}
});
(async()=>{
  try{
    me=await api("/api/profiles/me");
    try{const res=await fetch("./data/cards.json");if(res.ok)for(const c of await res.json())cards.set(c.id,c);}catch{}
    await refresh();$("friendContent").hidden=false;msg("friendStatus","");
    const id=new URLSearchParams(location.search).get("id");
    if(id&&/^BW-[0-9A-F]{16}$/i.test(id)){switchTab("search");$("searchId").value=id;await search();}
  }catch(e){msg("friendStatus",e.message,true);}
})();
