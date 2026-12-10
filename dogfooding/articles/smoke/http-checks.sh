status_is 200 /
body_has "Field Notes" /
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
status_is 200 /sitemap.xml
body_has "https://field-notes.example/articles/reading-a-riverbank" /sitemap.xml
body_has "https://field-notes.example/articles" /sitemap.xml
status_is 200 /style.css
status_is 404 /no-such-page
body_has "404 — off the map" /no-such-page
restart_server
status_is 200 /
body_has "Field Notes" /
status_is 200 /articles.xml
