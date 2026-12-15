package com.example.buddywars.profile;

import org.springframework.security.core.Authentication;
import com.example.buddywars.friend.FriendService;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.MediaType;

@RestController
@RequestMapping("/api/profiles")
public class ProfileController {
    private final ProfileService service;
    private final FriendService friends;
    public ProfileController(ProfileService service, FriendService friends) { this.service = service; this.friends = friends; }

    @GetMapping("/me")
    public ProfileService.MyProfile me(Authentication auth) { return service.me(auth.getName()); }

    // JSONと独自ヘッダーを必須にする。既存の全体CSRF設定は変更しない。
    @PutMapping(value = "/me", consumes = MediaType.APPLICATION_JSON_VALUE, headers = "X-Buddy-Profile=1")
    public ProfileService.MyProfile update(Authentication auth, @RequestBody ProfileService.UpdateRequest request) {
        return service.update(auth.getName(), request);
    }

    @GetMapping("/search")
    public ProfileService.PublicProfile search(Authentication auth, @RequestParam String id) {
        friends.assertSearchAllowed(auth.getName(), id);
        return service.search(id);
    }
}
