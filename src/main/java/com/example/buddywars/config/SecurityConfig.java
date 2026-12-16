package com.example.buddywars.config;

import java.io.IOException;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;

import jakarta.servlet.http.HttpServletResponse;

@Configuration
public class SecurityConfig {

    /** パスワードはBCryptでハッシュ化して保存する（平文では保存しない）。 */
    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    @Bean
    public SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
        http
            // セッションに紐付くCSRFトークンを、変更系リクエストすべてに要求する。
            .csrf(Customizer.withDefaults())
            .sessionManagement(session -> session.sessionFixation(fixation -> fixation.changeSessionId()))
            .requestCache(cache -> cache.disable())
            .headers(headers -> headers
                .referrerPolicy(referrer -> referrer.policy(ReferrerPolicy.SAME_ORIGIN))
                // 既存のインラインJSは維持。次の段階で外部JSに移し unsafe-inline を除去する。
                .contentSecurityPolicy(csp -> csp.policyDirectives(
                    "script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; " +
                    "frame-ancestors 'none'; form-action 'self'; connect-src 'self'")))
            .addFilterBefore(new AuthRateLimitFilter(), UsernamePasswordAuthenticationFilter.class)

            .authorizeHttpRequests(auth -> auth
                // トークン取得はログイン前にも必要。登録とログインはPOSTのみ許可。
                .requestMatchers(HttpMethod.GET, "/api/csrf").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/register", "/api/login", "/api/logout").permitAll()
                // それ以外のAPIはログイン必須（今後のデッキ保存などもここに入る）
                .requestMatchers("/api/**").authenticated()
                // HTML・CSS・JS・画像・カードJSONなどは今まで通り誰でも見られる
                .anyRequest().permitAll())

            // ログイン: POST /api/login （username, password をフォーム形式で送る）
            .formLogin(form -> form
                .loginPage("/login.html")
                .loginProcessingUrl("/api/login")
                .successHandler((req, res, auth) ->
                    writeJson(res, HttpServletResponse.SC_OK, "{\"ok\":true}"))
                .failureHandler((req, res, ex) ->
                    writeJson(res, HttpServletResponse.SC_UNAUTHORIZED,
                        "{\"message\":\"ユーザー名またはパスワードが違います\"}")))

            // ログアウト: POST /api/logout
            .logout(logout -> logout
                .logoutUrl("/api/logout")
                .deleteCookies("JSESSIONID")
                .logoutSuccessHandler((req, res, auth) ->
                    res.setStatus(HttpServletResponse.SC_OK)))

            // 未ログインでAPIを呼んだら、ログイン画面へ飛ばさず 401 を返す
            .exceptionHandling(ex -> ex
                .authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED))
                .accessDeniedHandler((req, res, ex2) ->
                    writeJson(res, HttpServletResponse.SC_FORBIDDEN,
                        "{\"message\":\"セキュリティ確認に失敗しました。画面を再読み込みしてお試しください。\"}")));

        return http.build();
    }

    private static void writeJson(HttpServletResponse res, int status, String json) throws IOException {
        res.setStatus(status);
        res.setContentType("application/json;charset=UTF-8");
        res.getWriter().write(json);
    }
}
