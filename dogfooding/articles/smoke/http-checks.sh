status_is 200 /
body_has "Field Notes" /
body_has "Written by Aoi, Mei, Ren, and Sora" /
body_has "著者：あおい、そら、めい、れん" /ja
body_has "The orchard in winter" /
body_has "/images/cover" /
body_has "srcset" /
body_has "/images/cover-640w.webp" /
body_has "/assets/client.js" /
status_is 200 /articles
body_has "Reading a riverbank" /articles
body_has "Night sky over the marsh" /articles
status_is 200 /articles/reading-a-riverbank
body_has "The cut bank" /articles/reading-a-riverbank
status_is 200 /articles/walking-the-ridge-line
body_has "Two valleys at once" /articles/walking-the-ridge-line
status_is 200 /articles/night-sky-over-the-marsh
body_has "Dark adaptation" /articles/night-sky-over-the-marsh
status_is 200 /articles/the-orchard-in-winter
body_has "Reading bare branches" /articles/the-orchard-in-winter
status_is 200 /articles.xml
body_has "<rss" /articles.xml
body_has "https://field-notes.example/articles/the-orchard-in-winter" /articles.xml
status_is 200 /robots.txt
body_has "Disallow: /search" /robots.txt
body_has "Sitemap: https://field-notes.example/sitemap.xml" /robots.txt
status_is 200 /llms.txt
body_has "# Field Notes" /llms.txt
body_has "https://field-notes.example/articles" /llms.txt
header_has "server-timing: app;dur=" /
header_has "x-robots-tag: noindex" /search
status_is 200 /sitemap.xml
body_has "https://field-notes.example/articles/reading-a-riverbank" /sitemap.xml
body_has "https://field-notes.example/articles" /sitemap.xml
status_is 200 /style.css
header_has "cache-control: public, max-age=3600" /style.css
header_has "cache-control: public, max-age=86400" /images/cover-640w.webp
status_is 200 /about
body_has "About Field Notes" /about
body_has "Markdown page" /about
status_is 200 /ja/about
body_has "Field Notes について" /ja/about
status_is 404 /no-such-page
body_has "404 — off the map" /no-such-page
status_is 200 /articles/page/2
body_has "Tide pools at low water" /articles/page/2
body_has "Page 2 of 3" /articles/page/2
status_is 200 /articles/page/3
body_has "Salt marsh in September" /articles/page/3
status_is 200 /tags
body_has "#winter" /tags
status_is 200 /tags/winter
body_has "First frost on the meadow" /tags/winter
status_is 200 /authors
body_has "Sora" /authors
status_is 200 /authors/sora
body_has "Salt marsh in September" /authors/sora
status_is 200 "/search?q=river"
body_has "4 articles match" "/search?q=river"
body_has "Reading a riverbank" "/search?q=river"
body_has "Search by word" /search
status_is 200 /ja
body_has "冬の果樹園" /ja
body_has 'lang="ja"' /ja
body_has 'hreflang="en"' /ja
status_is 200 /ja/articles/reading-a-riverbank
body_has "川岸を読む" /ja/articles/reading-a-riverbank
status_is 200 /ja/articles.xml
body_has "<language>ja</language>" /ja/articles.xml
body_has "https://field-notes.example/ja/articles/the-orchard-in-winter" /ja/articles.xml
body_has "https://field-notes.example/ja/articles/reading-a-riverbank" /sitemap.xml
body_has "検索" "/ja/search?q=%E6%9E%9C%E6%A8%B9%E5%9C%92"
status_is 404 /ja/no-such-page
body_has "見つかりません" /ja/no-such-page
status_is 302 "/search?q=%20river%20"
status_is 301 /home
status_is 301 /feed
restart_server
status_is 200 /
body_has "Field Notes" /
status_is 200 /articles.xml
status_is 200 /og/articles/counting-rings-in-a-fallen-oak.png
header_has "content-type: image/png" /og/articles/counting-rings-in-a-fallen-oak.png
status_is 200 /og/ja/articles/counting-rings-in-a-fallen-oak.png
body_has "https://field-notes.example/og/ja/articles/counting-rings-in-a-fallen-oak.png" /ja/articles/counting-rings-in-a-fallen-oak
body_has 'class="divider" data-level="2"' /about
