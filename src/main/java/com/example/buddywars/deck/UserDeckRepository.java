package com.example.buddywars.deck;

import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;

public interface UserDeckRepository extends JpaRepository<UserDeck, Long> {

    List<UserDeck> findByUserIdOrderByUpdatedAtDesc(Long userId);

    Optional<UserDeck> findByIdAndUserId(Long id, Long userId);

    long countByUserId(Long userId);
}
