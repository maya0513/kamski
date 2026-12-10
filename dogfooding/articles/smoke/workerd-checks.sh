status_is 200 /
body_has "Field Notes" /
body_has "/images/cover-640w.webp" /
body_has "/assets/client.js" /
status_is 200 /articles
body_has "Walking the ridge line" /articles
status_is 200 /articles/reading-a-riverbank
body_has "The point bar" /articles/reading-a-riverbank
status_is 200 /articles/the-orchard-in-winter
body_has "The pruning rule" /articles/the-orchard-in-winter
status_is 200 /articles.xml
body_has "<rss" /articles.xml
body_has "Night sky over the marsh" /articles.xml
status_is 200 /sitemap.xml
body_has "https://field-notes.example/articles/night-sky-over-the-marsh" /sitemap.xml
status_is 200 /style.css
status_is 404 /no-such-page
body_has "404 — off the map" /no-such-page
restart_workerd
status_is 200 /
body_has "Field Notes" /
status_is 200 /articles
body_has "Reading a riverbank" /articles
