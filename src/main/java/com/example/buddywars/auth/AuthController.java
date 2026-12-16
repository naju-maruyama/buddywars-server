package com.example.buddywars.auth;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.regex.Pattern;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.CacheControl;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.example.buddywars.profile.ProfileService;
import com.example.buddywars.user.UserRepository;

@RestController
@RequestMapping("/api")
public class AuthController {

    /** ユーザー名: 2〜20文字の、文字（日本語可）・数字・アンダースコア。 */
    private static final Pattern USERNAME = Pattern.compile("^[\\p{L}\\p{N}_]{2,20}$");

    private static final int PASSWORD_MIN_LENGTH = 8;
    /** BCryptは先頭72バイトまでしか見ないため、それ以上は受け付けない。 */
    private static final int PASSWORD_MAX_BYTES = 72;

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final ProfileService profileService;

    public AuthController(UserRepository userRepository, PasswordEncoder passwordEncoder, ProfileService profileService) {
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.profileService = profileService;
    }

    public record RegisterRequest(String username, String password) {
    }

    /** 静的HTMLから使うCSRFトークン。認証前にも取得でき、キャッシュしない。 */
    @GetMapping("/csrf")
    public ResponseEntity<Map<String, String>> csrf(CsrfToken csrfToken) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(Map.of("headerName", csrfToken.getHeaderName(), "token", csrfToken.getToken()));
    }

    /** 新規登録。 */
    @PostMapping("/register")
    public ResponseEntity<Map<String, String>> register(@RequestBody RegisterRequest req) {
        String username = req.username() == null ? "" : req.username().trim();
        String password = req.password() == null ? "" : req.password();

        if (!USERNAME.matcher(username).matches()) {
            return error(HttpStatus.BAD_REQUEST,
                "ユーザー名は2〜20文字の、文字・数字・_ で入力してください");
        }
        if (password.length() < PASSWORD_MIN_LENGTH) {
            return error(HttpStatus.BAD_REQUEST, "パスワードは8文字以上で入力してください");
        }
        if (password.getBytes(StandardCharsets.UTF_8).length > PASSWORD_MAX_BYTES) {
            return error(HttpStatus.BAD_REQUEST, "パスワードが長すぎます（半角英数なら72文字まで）");
        }
        if (userRepository.existsByUsernameIgnoreCase(username)) {
            return error(HttpStatus.CONFLICT, "そのユーザー名はすでに使われています");
        }

        try {
            profileService.register(username, passwordEncoder.encode(password));
        } catch (DataIntegrityViolationException e) {
            // 同時登録などで、確認後に同名が入った場合
            return error(HttpStatus.CONFLICT, "そのユーザー名はすでに使われています");
        }
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("username", username));
    }

    /** いまログインしているユーザー。未ログインなら Spring Security が 401 を返す。 */
    @GetMapping("/me")
    public Map<String, String> me(Authentication authentication) {
        return Map.of("username", authentication.getName());
    }

    private static ResponseEntity<Map<String, String>> error(HttpStatus status, String message) {
        return ResponseEntity.status(status).body(Map.of("message", message));
    }
}
