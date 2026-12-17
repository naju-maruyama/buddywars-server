const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const jsRoot = path.join(__dirname, "../src/main/resources/static/js");
const catalog = [
  {id:"BT01/0056",name:"魔王の娘・丸山エミリー",type:"モンスター",image:"./image/BW-01/Monster/BT01_0056.png",secretImage:"./image/SEC_01/BT01_0056_sec.png"},
  {id:"PR/0014",name:"バディブースト",type:"魔法",image:"./normal.png",secretImage:"./image/SEC_01/PR_0014_sec.png"},
  {id:"N/0001",name:"通常のみ",type:"モンスター",image:"./normal2.png"},
  {id:"N/0002",name:"画像なし",type:"モンスター",image:null,secretImage:null}
];
const emily = catalog[0];
const sec = emily.id + "#sec";
const normal = emily.id;
const clone = (obj) => JSON.parse(JSON.stringify(obj));
const response = (obj) => ({ok:true,status:200,json:async()=>clone(obj)});

function createPage(file, initialKey) {
  class Element {
    constructor() {
      this.options=[];this.children=[];this.events={};this.value="";
      this.classList={toggle(){}};
    }
    add(option) {this.options.push(option);}
    addEventListener(event,callback) {this.events[event]=callback;}
    replaceChildren(...children) {this.children=children;}
    append(...children) {this.children.push(...children);}
    setAttribute() {}
    querySelector() {return new Element();}
  }
  const nodes=new Map();
  const get = (id) => {if (!nodes.has(id)) nodes.set(id,new Element());return nodes.get(id);};
  const profile = {publicId:"BW-0000000000000000",playerName:"Test",title:"beginner",iconCardId:initialKey,buddyCardId:initialKey,favoriteWorld:"マジックW",bio:""};
  const mine={profile,discoverable:true,deckCount:0,createdAt:"2026-12-16T00:00:00Z"};
  let sent;
  const context=vm.createContext({
    console, URLSearchParams, Option:class {constructor(text,value){this.text=text;this.value=value;}},
    document:{getElementById:get,createElement:()=>new Element(),querySelectorAll:()=>[]},
    location:{search:"",replace(){},href:""},
    fetch:async()=>response(catalog),
    BuddyApi:{fetch:async(p,o)=>{
      if (o?.method==="PUT"){sent=JSON.parse(o.body);Object.assign(profile,sent);}
      if(p==="/api/friends")return response({friends:[],incoming:[],outgoing:[],blocks:[]});
      return response(mine);
    }}
  });
  context.window=context;
  vm.runInContext(fs.readFileSync(path.join(jsRoot,"card-art.js"),"utf8"),context);
  if(file) vm.runInContext(fs.readFileSync(path.join(jsRoot,file),"utf8"),context);
  return {context,get,sent:()=>sent};
}

(async()=>{
 const page=createPage("mypage.js",normal);
 await new Promise(setImmediate);
 assert.equal(page.get("iconPreview").children[0].src,emily.image);
 assert(page.get("iconCardId").options.some(o=>o.value===sec));
 assert(page.get("iconCardId").options.some(o=>o.value==="PR/0014#sec"));
 assert(!page.get("buddyCardId").options.some(o=>o.value==="PR/0014#sec"));
 assert(!page.get("iconCardId").options.some(o=>o.value==="N/0001#sec"));
 for (const [field,preview] of [["iconCardId","iconPreview"],["buddyCardId","buddyPreview"]]){
   page.get(field).value=sec;page.get(field).events.change();
   assert.equal(page.get(preview).children[0].src,emily.secretImage);
 }
 await page.get("editForm").events.submit({preventDefault(){}});
 assert.equal(page.sent().iconCardId,sec);
 assert.equal(page.sent().buddyCardId,sec);
 assert.equal(page.get("myAvatar").children[0].src,emily.secretImage);
 assert.equal(page.get("myBuddy").children[0].src,emily.secretImage);
 assert.match(page.get("myBuddyName").textContent,/SEC/);
 const reload=createPage("mypage.js",sec);
 await new Promise(setImmediate);
 assert.equal(reload.get("iconCardId").value,sec);
 assert.equal(reload.get("myAvatar").children[0].src,emily.secretImage);
 const friend=createPage("friend.js",secretKey());
 await new Promise(setImmediate);
 const out=vm.runInContext('const demo = node("div"); art(demo,"BT01/0056#sec"); demo.children[0].src',friend.context);
 assert.equal(out,emily.secretImage);
 const same=vm.runInContext('BuddyCardArt.resolve(cards,"N/0001#sec")',friend.context);
 assert.equal(same,null);
 const nonexistent=vm.runInContext('BuddyCardArt.resolve(cards,"https://invalid.example/#sec")',friend.context);
 assert.equal(nonexistent,null);
 console.log("PASS: normal + SEC selection, monster-only buddy, save payload, simulated reload, friend rendering, invalid variants");
 function secretKey(){return sec;}
})().catch(e=>{console.error(e);process.exitCode=1;});
