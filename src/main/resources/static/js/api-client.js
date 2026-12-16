/* Same-origin API client. Never store the CSRF token or session cookie in localStorage. */
(function () {
  "use strict";
  async function apiFetch(path, options = {}) {
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) {
      throw new Error("許可されていないAPIアドレスです。");
    }
    const method = String(options.method || "GET").toUpperCase();
    const headers = new Headers(options.headers);
    if (!["GET", "HEAD", "OPTIONS", "TRACE"].includes(method)) {
      // Obtain a fresh masked token before every mutation, including login and logout.
      const res = await fetch("/api/csrf", {
        credentials: "same-origin", cache: "no-store", redirect: "error"
      });
      if (!res.ok) throw new Error("セキュリティ確認に失敗しました。画面を再読み込みしてください。");
      const csrf = await res.json();
      if (!csrf.token || !csrf.headerName) throw new Error("CSRFトークンを取得できませんでした。");
      headers.set(csrf.headerName, csrf.token);
    }
    return fetch(url.pathname + url.search, {
      ...options, method, headers, credentials: "same-origin", cache: "no-store", redirect: "error"
    });
  }
  window.BuddyApi = Object.freeze({fetch: apiFetch});
})();
