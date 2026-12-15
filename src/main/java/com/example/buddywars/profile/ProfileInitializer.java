package com.example.buddywars.profile;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;

@Component
public class ProfileInitializer implements ApplicationRunner {
    private final ProfileService service;
    public ProfileInitializer(ProfileService service) { this.service = service; }
    @Override public void run(ApplicationArguments args) { service.initializeExistingUsers(); }
}
