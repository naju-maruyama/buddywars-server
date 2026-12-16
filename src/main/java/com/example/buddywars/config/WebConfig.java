package com.example.buddywars.config;

import java.time.Duration;

import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.ViewControllerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class WebConfig implements WebMvcConfigurer {

    /** http://localhost:8080/ を開いたらスタート画面へ。 */
    @Override
    public void addViewControllers(ViewControllerRegistry registry) {
        registry.addRedirectViewController("/", "/start.html");
    }

    /**
     * 個人情報やHTML・JS・カード定義のキャッシュ方針は変更せず、
     * 大容量のゲーム素材だけブラウザに一時保存できるようにする。
     */
    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        CacheControl mediaCache = CacheControl.maxAge(Duration.ofHours(1)).cachePrivate();

        registry.addResourceHandler("/image/**")
            .addResourceLocations("classpath:/static/image/")
            .setCacheControl(mediaCache);
        registry.addResourceHandler("/video/**")
            .addResourceLocations("classpath:/static/video/")
            .setCacheControl(mediaCache);
        registry.addResourceHandler("/audio/**")
            .addResourceLocations("classpath:/static/audio/")
            .setCacheControl(mediaCache);
    }
}
