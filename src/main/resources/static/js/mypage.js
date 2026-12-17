"use strict";
const $ = id => document.getElementById(id);
const cards = new Map();
const titles = {beginner: "駆け出しのファイター"};
const worlds = {"ドラゴンW":"ドラゴンワールド","デンジャーW":"デンジャーワールド","マジックW":"マジックワールド"};
let own;
function message(id, text, error = false) {
  $(id).textContent = text;
  $(id).classList.toggle("error", error);
}
async function api(path, options = {}) {
  const res = await BuddyApi.fetch(path, {credentials:"same-origin", cache:"no-store", ...options});
  if (res.status === 401) {
    location.replace("./login.html?next=mypage.html");
    throw new Error("ログインが必要です");
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.message || `通信エラー (${res.status})`);
  }
  return res.json();
}
function art(id, cardId) {
  const box = $(id), artwork = BuddyCardArt.resolve(cards, cardId);
  box.replaceChildren();
  if (!artwork) { box.textContent = "未設定"; return; }
  const img = document.createElement("img");
  img.src = artwork.image; img.alt = artwork.label;
  img.addEventListener("error", () => {box.textContent = "画像なし";}, {once:true});
  box.append(img);
}
function text(id, value) { $(id).textContent = value || "未設定"; }
function render(prefix, p) {
  text(prefix+"Title", titles[p.title] || "未設定"); text(prefix+"Name", p.playerName);
  text(prefix+"Id", p.publicId); text(prefix+"BuddyName", BuddyCardArt.resolve(cards, p.buddyCardId)?.label);
  text(prefix+"World", worlds[p.favoriteWorld]); text(prefix+"Bio", p.bio);
  art(prefix+"Avatar", p.iconCardId); art(prefix+"Buddy", p.buddyCardId);
}
function renderOwn(data) {
  own = data; const p = data.profile;
  render("my",p); text("myVisibility",data.discoverable ? "ID検索で公開中" : "非公開");
  $("myDeckCount").textContent = `${data.deckCount} 件`;
  $("myCreated").textContent = new Date(data.createdAt).toLocaleDateString("ja-JP");
  for (const key of ["playerName","title","iconCardId","buddyCardId","favoriteWorld","bio"]) $(key).value = p[key] || "";
  $("discoverable").checked = data.discoverable;
  art("iconPreview",p.iconCardId); art("buddyPreview",p.buddyCardId);
}
function options(id, filter) {
  const select = $(id); select.add(new Option("未設定", ""));
  BuddyCardArt.choices(cards, filter).forEach(art => {
    const label = art.secret ? art.label : art.card.secretImage ? art.label + "（通常）" : art.label;
    select.add(new Option(`${label} (${art.card.id})`, art.key));
  });
}
async function init() {
  try {
    const data = await api("/api/profiles/me");
    const catalog = await fetch("./data/cards.json", {cache:"no-store"});
    if (!catalog.ok) throw new Error("カード一覧を読み込めませんでした");
    for (const card of await catalog.json()) cards.set(card.id, card);
    options("iconCardId", () => true);
    options("buddyCardId", c => c.type === "モンスター");
    renderOwn(data); $("content").hidden = false; message("status", "");
  } catch (err) { message("status", err.message, true); }
}
$("iconCardId").addEventListener("change", () => art("iconPreview",$("iconCardId").value));
$("buddyCardId").addEventListener("change", () => art("buddyPreview",$("buddyCardId").value));
$("editForm").addEventListener("submit", async e => {
  e.preventDefault(); $("save").disabled = true; message("saveStatus","保存中…");
  const payload = Object.fromEntries(["playerName","title","iconCardId","buddyCardId","favoriteWorld","bio"].map(k => [k,$(k).value]));
  payload.discoverable = $("discoverable").checked;
  try {
    renderOwn(await api("/api/profiles/me",{method:"PUT",headers:{"Content-Type":"application/json","X-Buddy-Profile":"1"},body:JSON.stringify(payload)}));
    message("saveStatus","プロフィールを保存しました。");
  } catch(err) {message("saveStatus",err.message,true);}
  finally {$("save").disabled = false;}
});
$("copyId").addEventListener("click",async () => {
  if (!own) return;
  try {await navigator.clipboard.writeText(own.profile.publicId);message("status","プレイヤーIDをコピーしました。");}
  catch {message("status","コピーできませんでした。表示されたIDを手動でコピーしてください。",true);}
});
$("searchForm").addEventListener("submit",async e => {
  e.preventDefault(); $("searchResult").hidden = true; $("searchButton").disabled = true; message("searchStatus","検索中…");
  try {
    const id = $("searchId").value.trim().toUpperCase();
    if (id === own?.profile.publicId) {message("searchStatus","自分のプレイヤーIDです。"); return;}
    const profile = await api("/api/profiles/search?id="+encodeURIComponent(id));
    render("other",profile); $("friendLink").href = "./friend.html?id=" + encodeURIComponent(profile.publicId); $("searchResult").hidden = false; message("searchStatus","");
  } catch(err) {message("searchStatus",err.message,true);}
  finally {$("searchButton").disabled = false;}
});
$("logout").addEventListener("click",async () => {
  try {const res = await BuddyApi.fetch("/api/logout",{method:"POST",credentials:"same-origin"});if(!res.ok) throw new Error("ログアウトに失敗しました");location.href="./login.html";}
  catch(err){message("status",err.message,true);}
});
init();
