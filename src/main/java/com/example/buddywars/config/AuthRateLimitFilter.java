package com.example.buddywars.config;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeUnit;

import org.springframework.web.filter.OncePerRequestFilter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/** Small, single-process safety limit. No trust in client-provided IP headers. */
final class AuthRateLimitFilter extends OncePerRequestFilter {
    private static final long WINDOW = TimeUnit.MINUTES.toNanos(1);
    private long start = System.nanoTime();
    private int loginCount;
    private int registrationCount;
    private final Map<String, Integer> byUsername = new HashMap<>();

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        String path = req.getRequestURI();
        boolean login = path.equals(req.getContextPath() + "/api/login");
        boolean register = path.equals(req.getContextPath() + "/api/register");
        if ("POST".equals(req.getMethod()) && (login || register)) {
            String username = login ? req.getParameter("username") : null;
            if (!allow(login, username)) {
                res.setStatus(429);
                res.setHeader("Retry-After", "60");
                res.setHeader("Cache-Control", "no-store");
                res.setContentType("application/json;charset=UTF-8");
                res.getWriter().write("{\"message\":\"試行回数の上限です。1分ほど待ってからお試しください。\"}");
                return;
            }
            if (login) {
                String password = req.getParameter("password");
                // BCrypt input limit; prevent malformed input from becoming an internal error.
                if (password != null && (password.length() > 72 ||
                        password.getBytes(StandardCharsets.UTF_8).length > 72)) {
                    res.setStatus(401);
                    res.setContentType("application/json;charset=UTF-8");
                    res.getWriter().write("{\"message\":\"ユーザー名またはパスワードが違います\"}");
                    return;
                }
            }
        }
        chain.doFilter(req, res);
    }

    private synchronized boolean allow(boolean login, String username) {
        long now = System.nanoTime();
        if (now - start >= WINDOW) {
            start = now;
            loginCount = 0;
            registrationCount = 0;
            byUsername.clear();
        }
        if (!login) {
            if (registrationCount >= 15) return false;
            registrationCount++;
            return true;
        }
        if (loginCount >= 60) return false;
        // Global cap also bounds the number of stored keys.
        String key = username == null || username.length() > 20 ? "" : username.trim().toLowerCase(Locale.ROOT);
        int count = byUsername.getOrDefault(key, 0);
        if (count >= 10) return false;
        loginCount++;
        byUsername.put(key, count + 1);
        return true;
    }
}
