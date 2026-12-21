package com.example.buddywars.deck;

import java.util.*;
import com.example.buddywars.user.AppUser;
import com.example.buddywars.user.UserRepository;
import org.junit.jupiter.api.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class BattleDeckTest {
    final UserDeckRepository repo = mock(UserDeckRepository.class);
    final UserRepository people = mock(UserRepository.class);
    final DeckCatalog catalog = mock(DeckCatalog.class);
    final DeckService service = new DeckService(repo,people,catalog);
    final UserDeck saved = mock(UserDeck.class);
    final List<DeckCardEntry> entries = new ArrayList<>();

    @BeforeEach void prepare() {
        var user = mock(AppUser.class);
        when(user.getId()).thenReturn(42L);
        when(people.findByUsername("a")).thenReturn(Optional.of(user));
        when(repo.findByIdAndUserId(7L,42L)).thenReturn(Optional.of(saved));
        when(saved.getId()).thenReturn(7L);
        when(saved.getName()).thenReturn("My Deck");
        when(saved.getWorldDeckId()).thenReturn("magic_deck");
        when(saved.getBuddyCardId()).thenReturn("C0");
        Map<String,DeckCatalog.CardDefinition> defs = new HashMap<>();
        for(int i=0;i<13;i++) {
            entries.add(new DeckCardEntry("C"+i,i==12?2:4,i==0?1:0));
            defs.put("C"+i,new DeckCatalog.CardDefinition(i==0?"ドラゴンW / マジックW":"ジェネリック",
                    i==0?"モンスター":"魔法",i==0));
        }
        defs.put("OUT",new DeckCatalog.CardDefinition("ドラゴンW","モンスター",false));
        when(catalog.load()).thenReturn(new DeckCatalog.Snapshot(Map.of("magic_deck","マジックW"),defs));
        when(saved.getCards()).thenReturn(entries);
    }

    @Test void onlyOwnSavedDeckAndImmutableSnapshot() {
        var result=service.forBattle("a",7L);
        entries.clear();
        assertEquals(13,result.cards().size());
        assertEquals("マジックW",result.world());
        assertThrows(ApiException.class,()->service.forBattle("a",9L));
        verify(repo).findByIdAndUserId(9L,42L);
    }

    @Test void revalidatesSavedDeck() {
        for(var bad:List.of(new DeckCardEntry("C1",3,0),new DeckCardEntry("C1",5,0),
                new DeckCardEntry("C1",4,1),new DeckCardEntry("C1",4,-1),new DeckCardEntry("C2",4,0),
                new DeckCardEntry("OUT",4,0),new DeckCardEntry("UNKNOWN",4,0))) {
            entries.set(1,bad);
            assertThrows(ApiException.class,()->service.forBattle("a",7L));
        }
        entries.set(1,new DeckCardEntry("C1",4,0));
        when(saved.getBuddyCardId()).thenReturn("C1");
        assertThrows(ApiException.class,()->service.forBattle("a",7L));
    }
}
