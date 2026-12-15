package com.example.buddywars.profile;

import com.example.buddywars.user.AppUser;
import jakarta.persistence.*;
import java.util.Locale;
import java.util.UUID;

@Entity
@Table(name = "user_profiles")
public class UserProfile {
    @Id private Long userId;
    @MapsId @OneToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id") private AppUser user;
    @Column(nullable = false, unique = true, updatable = false, length = 19)
    private String publicId;
    @Column(nullable = false, length = 20) private String playerName = "ファイター";
    @Column(length = 40) private String iconCardId;
    @Column(length = 40) private String buddyCardId;
    @Column(nullable = false, length = 30) private String title = "beginner";
    @Column(length = 30) private String favoriteWorld;
    @Column(nullable = false, length = 160) private String bio = "";
    @Column(nullable = false) private boolean discoverable = false;

    protected UserProfile() {}
    UserProfile(AppUser user) {
        this.user = user;
        this.publicId = "BW-" + UUID.randomUUID().toString().replace("-", "")
            .substring(0, 16).toUpperCase(Locale.ROOT);
    }
    public String getPublicId() { return publicId; }
    public String getPlayerName() { return playerName; }
    public String getIconCardId() { return iconCardId; }
    public String getBuddyCardId() { return buddyCardId; }
    public String getTitle() { return title; }
    public String getFavoriteWorld() { return favoriteWorld; }
    public String getBio() { return bio; }
    public boolean isDiscoverable() { return discoverable; }
    void update(String name, String icon, String buddy, String title, String world, String bio, boolean discoverable) {
        this.playerName = name; this.iconCardId = icon; this.buddyCardId = buddy;
        this.title = title; this.favoriteWorld = world; this.bio = bio; this.discoverable = discoverable;
    }
}
