status_is 200 /
body_has "Field Notes" /
body_has "/images/cover-640w.webp" /
body_has "/assets/client.js" /
status_is 200 /articles
body_has "The orchard in winter" /articles
status_is 200 /articles/walking-the-ridge-line
body_has "The wind" /articles/walking-the-ridge-line
status_is 200 /articles/night-sky-over-the-marsh
body_has "What the water reflects" /articles/night-sky-over-the-marsh
status_is 200 /articles.xml
body_has "<rss" /articles.xml
status_is 200 /sitemap.xml
body_has "https://field-notes.example/articles/walking-the-ridge-line" /sitemap.xml
status_is 404 /no-such-page
body_has "404 — off the map" /no-such-page
