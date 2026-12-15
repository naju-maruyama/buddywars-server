package com.example.buddywars.config;

import java.io.IOException;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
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
            // 学習用プロトタイプのため、CSRFトークンは使わない。
            // 代わりにセッションCookieを SameSite=Lax にしている（application.properties）。
            // 公開サービスにする段階で、CSRF対策を有効にすること。
            .csrf(csrf -> csrf.disable())

            .authorizeHttpRequests(auth -> auth
                // 登録・ログイン・ログアウトは誰でも呼べる
                .requestMatchers("/api/register", "/api/login", "/api/logout").permitAll()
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
                .logoutSuccessHandler((req, res, auth) ->
                    res.setStatus(HttpServletResponse.SC_OK)))

            // 未ログインでAPIを呼んだら、ログイン画面へ飛ばさず 401 を返す
            .exceptionHandling(ex -> ex
                .authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED)));

        return http.build();
    }

    private static void writeJson(HttpServletResponse res, int status, String json) throws IOException {
        res.setStatus(status);
        res.setContentType("application/json;charset=UTF-8");
        res.getWriter().write(json);
    }
}
