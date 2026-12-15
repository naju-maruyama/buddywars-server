package com.example.buddywars.profile;

import com.example.buddywars.deck.ApiException;
import com.example.buddywars.deck.UserDeckRepository;
import com.example.buddywars.user.AppUser;
import com.example.buddywars.user.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.Instant;
import java.util.Locale;
import java.util.Set;

@Service
public class ProfileService {
    private static final Set<String> WORLDS = Set.of("ドラゴンW", "デンジャーW", "マジックW");
    // 現段階は初期称号のみ。将来はユーザーごとの獲得済み称号を照合する。
    private static final Set<String> TITLES = Set.of("beginner");
    private final UserRepository users;
    private final ProfileRepository profiles;
    private final UserDeckRepository decks;
    private final ProfileCatalog catalog;

    public ProfileService(UserRepository users, ProfileRepository profiles, UserDeckRepository decks, ProfileCatalog catalog) {
        this.users = users; this.profiles = profiles; this.decks = decks; this.catalog = catalog;
    }
    public record UpdateRequest(String playerName, String iconCardId, String buddyCardId,
                                String title, String favoriteWorld, String bio, Boolean discoverable) {}
    // 他人へ返すDTOには認証情報、内部ID、登録日、デッキ情報を含めない。
    public record PublicProfile(String publicId, String playerName, String iconCardId, String buddyCardId,
                                String title, String favoriteWorld, String bio) {}
    public record MyProfile(PublicProfile profile, boolean discoverable, long deckCount, Instant createdAt) {}

    @Transactional
    public void register(String username, String hash) {
        AppUser user = users.save(new AppUser(username, hash));
        profiles.save(new UserProfile(user));
    }
    /** 既存アカウントにも公開IDを付与する。登録済みデータは変更しない。 */
    @Transactional
    public void initializeExistingUsers() {
        for (AppUser user : users.findAll()) {
            if (!profiles.existsById(user.getId())) profiles.save(new UserProfile(user));
        }
    }
    @Transactional(readOnly = true)
    public MyProfile me(String username) {
        AppUser user = findUser(username);
        return mine(user, findProfile(user));
    }
    @Transactional
    public MyProfile update(String username, UpdateRequest req) {
        if (req == null || req.discoverable() == null) throw bad("入力形式が正しくありません");
        String name = req.playerName() == null ? "" : req.playerName().strip();
        String bio = req.bio() == null ? "" : req.bio().strip();
        String icon = optional(req.iconCardId());
        String buddy = optional(req.buddyCardId());
        String world = optional(req.favoriteWorld());
        if (name.isEmpty() || name.length() > 20 || name.codePoints().anyMatch(Character::isISOControl))
            throw bad("プレイヤーネームは1〜20文字で入力してください");
        if (bio.length() > 160 || bio.codePoints().anyMatch(c -> Character.isISOControl(c) && c != 10 && c != 13))
            throw bad("自己紹介は160文字以内で入力してください");
        if (!catalog.validIcon(icon)) throw bad("アイコンのカードが見つかりません");
        if (!catalog.validBuddy(buddy)) throw bad("バディはモンスターカードから選んでください");
        if (world != null && !WORLDS.contains(world)) throw bad("ワールドの指定が正しくありません");
        if (req.title() == null || !TITLES.contains(req.title())) throw bad("選択できない称号です");
        AppUser user = findUser(username);
        UserProfile profile = findProfile(user);
        profile.update(name, icon, buddy, req.title(), world, bio, req.discoverable());
        return mine(user, profile);
    }
    @Transactional(readOnly = true)
    public PublicProfile search(String id) {
        String normalized = id.strip().toUpperCase(Locale.ROOT);
        if (!normalized.matches("BW-[0-9A-F]{16}")) throw bad("プレイヤーIDの形式が正しくありません");
        return profiles.findByPublicIdAndDiscoverableTrue(normalized).map(ProfileService::view)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "公開プロフィールが見つかりません"));
    }
    private AppUser findUser(String username) {
        return users.findByUsername(username).orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "ログインしてください"));
    }
    private UserProfile findProfile(AppUser user) {
        return profiles.findById(user.getId()).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "プロフィールが見つかりません"));
    }
    private MyProfile mine(AppUser user, UserProfile p) {
        return new MyProfile(view(p), p.isDiscoverable(), decks.countByUserId(user.getId()), user.getCreatedAt());
    }
    private static PublicProfile view(UserProfile p) {
        return new PublicProfile(p.getPublicId(), p.getPlayerName(), p.getIconCardId(), p.getBuddyCardId(), p.getTitle(), p.getFavoriteWorld(), p.getBio());
    }
    private static String optional(String s) { return s == null || s.isBlank() ? null : s.strip(); }
    private static ApiException bad(String msg) { return new ApiException(HttpStatus.BAD_REQUEST, msg); }
}
