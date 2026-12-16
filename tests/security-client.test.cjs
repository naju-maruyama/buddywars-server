const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const source = fs.readFileSync(require("node:path").join(__dirname,"../src/main/resources/static/js/api-client.js"),"utf8");
const setup = (fail=false) => {
  const calls = [];
  const window = {};
  let n=0;
  vm.runInNewContext(source,{URL,Headers,window,location:{origin:"https://test.invalid"},
    fetch:async (path, options) => {
      calls.push({path,options});
      return path==="/api/csrf" ? {ok:!fail,json:async()=>({headerName:"X-CSRF-TOKEN",token:"token-"+(++n)})} : {ok:true};
    }});
  return {api:window.BuddyApi,calls};
};
test("GET does not fetch a token; all mutations refresh and attach one",async()=>{
  const {api,calls}=setup();
  await api.fetch("/api/me");
  assert.equal(calls.length,1);
  for (const [i,method] of ["POST","PUT","DELETE","PATCH"].entries()) {
    await api.fetch("/api/decks",{method,headers:{"Content-Type":"application/json"}});
    assert.equal(calls[1+i*2].path,"/api/csrf");
    const actual=calls[2+i*2];
    assert.equal(actual.options.headers.get("X-CSRF-TOKEN"),"token-"+(i+1));
    assert.equal(actual.options.headers.get("Content-Type"),"application/json");
    assert.equal(actual.options.credentials,"same-origin");
  }
});
test("login and logout both refresh token",async()=>{
  const {api,calls}=setup();
  await api.fetch("/api/login",{method:"POST"});
  await api.fetch("/api/logout",{method:"POST"});
  assert.equal(calls[1].options.headers.get("X-CSRF-TOKEN"),"token-1");
  assert.equal(calls[3].options.headers.get("X-CSRF-TOKEN"),"token-2");
});
test("do not send mutation if CSRF token fetch fails",async()=>{
  const {api,calls}=setup(true);
  await assert.rejects(api.fetch("/api/decks",{method:"DELETE"}));
  assert.equal(calls.length,1);
});
test("cross-origin requests are rejected without fetching tokens",async()=>{
  const {api,calls}=setup();
  await assert.rejects(api.fetch("https://other.invalid/api/decks",{method:"POST"}));
  assert.equal(calls.length,0);
});
