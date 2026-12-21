package com.example.buddywars.deck;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.example.buddywars.deck.DeckDtos.DeckCardDto;
import com.example.buddywars.deck.DeckDtos.DeckRequest;
import com.example.buddywars.deck.DeckDtos.DeckResponse;
import com.example.buddywars.user.AppUser;
import com.example.buddywars.user.UserRepository;

@Service
public class DeckService {

    // ブラウザ側（index.html）の DECK_SIZE / MAX_COPIES と同じ値
    static final int DECK_SIZE = 50;
    static final int MAX_COPIES = 4;
    static final int MAX_NAME_LENGTH = 30;
    static final int MAX_DECKS_PER_USER = 30;

    private static final Pattern WORLD_DECK_ID = Pattern.compile("^[a-z0-9_]{1,40}$");
    private static final Pattern CARD_ID = Pattern.compile("^[A-Za-z0-9_/\\-]{1,40}$");

    private final UserDeckRepository deckRepository;
    private final UserRepository userRepository;
    private final DeckCatalog deckCatalog;

    public DeckService(UserDeckRepository deckRepository, UserRepository userRepository,
                       DeckCatalog deckCatalog) {
        this.deckRepository = deckRepository;
        this.userRepository = userRepository;
        this.deckCatalog = deckCatalog;
    }

    @Transactional(readOnly = true)
    public List<DeckResponse> list(String username) {
        AppUser user = findUser(username);
        return deckRepository.findByUserIdOrderByUpdatedAtDesc(user.getId()).stream()
            .map(DeckResponse::from)
            .toList();
    }

    @Transactional
    public DeckResponse create(String username, DeckRequest request) {
        AppUser user = findUser(username);
        if (deckRepository.countByUserId(user.getId()) >= MAX_DECKS_PER_USER) {
            throw new ApiException(HttpStatus.CONFLICT,
                "保存できるデッキは" + MAX_DECKS_PER_USER + "個までです。不要なデッキを削除してください");
        }
        UserDeck deck = new UserDeck(user);
        apply(deck, request);
        return DeckResponse.from(deckRepository.save(deck));
    }

    @Transactional
    public DeckResponse update(String username, Long deckId, DeckRequest request) {
        AppUser user = findUser(username);
        UserDeck deck = deckRepository.findByIdAndUserId(deckId, user.getId())
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "デッキが見つかりません"));
        apply(deck, request);
        return DeckResponse.from(deckRepository.save(deck));
    }

    @Transactional
    public void delete(String username, Long deckId) {
        AppUser user = findUser(username);
        UserDeck deck = deckRepository.findByIdAndUserId(deckId, user.getId())
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "デッキが見つかりません"));
        deckRepository.delete(deck);
    }

    private AppUser findUser(String username) {
        return userRepository.findByUsername(username)
            .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "ログインしてください"));
    }

    /**
     * 入力をチェックして、デッキに反映する。
     * カードの所属ワールドは、配信する cards.json / decks.json の定義と照合する。
     * 枚数・重複・バディの既存チェックも維持する。
     */
    private void apply(UserDeck deck, DeckRequest request) {
        var valid = validate(request, false);
        deck.replaceWith(request.name().trim(), request.deckId(), request.buddyCardId(), valid.entries());
    }

    /** 準備時点で本人の保存デッキを再検証。以後の編集は進行中の対戦に反映しない。 */
    public record BattleDeck(Long id, String name, String world, String buddy, List<DeckCardDto> cards) {
        public BattleDeck { cards = List.copyOf(cards); }
    }

    @Transactional(readOnly = true)
    public BattleDeck forBattle(String username, Long deckId) {
        var user = findUser(username);
        var saved = deckRepository.findByIdAndUserId(deckId, user.getId())
            .orElseThrow(() -> bad("使用できるデッキが見つかりません。一覧を更新してください"));
        var d = DeckResponse.from(saved);
        var valid = validate(new DeckRequest(d.name(), d.deckId(), d.buddyCardId(), d.cards()), true);
        return new BattleDeck(d.id(), d.name(), valid.world(), d.buddyCardId(), d.cards());
    }

    private record Validated(String world, List<DeckCardEntry> entries) {}

    private Validated validate(DeckRequest request, boolean battle) {
        if (request == null) {
            throw bad("リクエストの形式が正しくありません");
        }

        String name = request.name() == null ? "" : request.name().trim();
        if (name.isEmpty() || name.length() > MAX_NAME_LENGTH) {
            throw bad("デッキ名は1〜" + MAX_NAME_LENGTH + "文字で入力してください");
        }

        String worldDeckId = request.deckId();
        if (worldDeckId == null || !WORLD_DECK_ID.matcher(worldDeckId).matches()) {
            throw bad("ワールドの指定が正しくありません");
        }

        List<DeckCardDto> cards = request.cards();
        if (cards == null || cards.isEmpty()) {
            throw bad("カードが入っていません");
        }

        DeckCatalog.Snapshot catalog = deckCatalog.load();
        String deckWorld = catalog.deckWorlds().get(worldDeckId);
        if (deckWorld == null) {
            throw bad("ワールドの指定が正しくありません");
        }

        Set<String> seen = new HashSet<>();
        int total = 0;
        List<DeckCardEntry> entries = new java.util.ArrayList<>();
        for (DeckCardDto card : cards) {
            if (card == null || card.id() == null || !CARD_ID.matcher(card.id()).matches()) {
                throw bad("カードIDが正しくありません");
            }
            DeckCatalog.CardDefinition definition = catalog.cards().get(card.id());
            if (definition == null) {
                throw bad("登録されていないカードです：" + card.id());
            }
            if (!DeckCatalog.isCardAllowedForWorld(definition.world(), deckWorld)) {
                throw bad(card.id() + " は " + deckWorld + " のデッキに入れられません");
            }
            if (!seen.add(card.id())) {
                throw bad("同じカードが重複して送られました");
            }
            if (card.count() < 1 || card.count() > MAX_COPIES) {
                throw bad("同じカードは" + MAX_COPIES + "枚までです");
            }
            if (card.secretCount() < 0 || card.secretCount() > card.count()) {
                throw bad("シークレット版の枚数が正しくありません");
            }
            if (battle && card.secretCount() > 0 && !definition.hasSecret()) {
                throw bad(card.id() + " のシークレット版は使えません。デッキ編成を確認してください");
            }
            total += card.count();
            entries.add(new DeckCardEntry(card.id(), card.count(), card.secretCount()));
        }
        if (total != DECK_SIZE) {
            throw bad("デッキは" + DECK_SIZE + "枚ちょうどで保存してください（現在" + total + "枚）");
        }

        String buddy = request.buddyCardId();
        if (buddy == null || !seen.contains(buddy)) {
            throw bad("バディはデッキに入っているカードから選んでください");
        }

        if (!"モンスター".equals(catalog.cards().get(buddy).type())) {
            throw bad("バディにはデッキに入っているモンスターを選んでください");
        }

        return new Validated(deckWorld, entries);
    }

    private static ApiException bad(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, message);
    }
}
