status_is 200 /
header_has "x-product-catalog: dogfooding" /
header_has "x-product-catalog: dogfooding" /style.css
header_has "block-all-mixed-content" /no-such-page
header_has "block-all-mixed-content" /
header_has "block-all-mixed-content" /index.html
header_has "block-all-mixed-content" /products
body_has "Product Catalog" /
body_has "Stoneware mug" /
status_is 200 /products
body_has "3864 products found, 24 shown" /products
body_has "Page 1 of 161" /products
status_is 200 /products/stoneware-mug
body_has "32 in stock" /products/stoneware-mug
body_has "Out of stock" /products/glass-carafe
status_is 200 /images/stoneware-mug-320w.webp
body_has '"total":3864' /api/products
body_has '"totalPages":161' /api/products
body_has '"slug":"stoneware-mug-amber-plain-small"' "/api/products?page=2"
status_is 400 "/api/products?perPage=101"
body_has '"total":1932' "/api/products?category=kitchen&category=lighting"
body_has '"total":805' "/api/products?material=oak"
body_has '"total":3443' "/api/products?inStock=true"
body_has '"slug":"stoneware-mug"' /api/products/stoneware-mug
status_is 404 /api/products/teapot
status_is 400 "/api/products?category=outdoor"
status_is 404 /no-such-page
body_has "404 — not in the catalog" /no-such-page
status_is 200 /categories/kitchen
body_has "Enamel kettle" /categories/kitchen
body_has "1127 products in this category" /categories/kitchen
body_has "Page 1 of 24" /categories/kitchen
status_is 200 /categories/kitchen/page/24
body_has "Page 24 of 24" /categories/kitchen/page/24
status_is 404 /categories/kitchen/page/25
status_is 200 /categories/tableware
body_has "Ceramic dinner plate" /categories/tableware
status_is 404 /categories/outdoor
body_has '"total":644' "/api/products?subcategory=tableware"
body_has '"total":1010' "/api/products?priceBand=under-5000"
body_has '"total":811' "/api/products?priceBand=20000-plus"
body_has '"slug":"glass-storage-jar-amber-ribbed-small"' "/api/products?sort=price-asc"
body_has '"slug":"oak-wardrobe-charcoal-striped-extra-large"' "/api/products?sort=price-desc"
status_is 400 "/api/products?sort=random"
status_is 301 /catalog
restart_runtime
status_is 200 /products
body_has '"total":3864' /api/products
body_has "Notify me" /products/glass-carafe
status_is 303 /api/products/glass-carafe/stock-alert -X POST -H "sec-fetch-mode: navigate" -H "sec-fetch-dest: document" -H "accept: text/html" -H "content-type: application/x-www-form-urlencoded" --data "email=mina%40example.com"
status_is 404 /api/products/teapot/stock-alert -X POST -H "sec-fetch-mode: navigate" -H "sec-fetch-dest: document" -H "accept: text/html" -H "content-type: application/x-www-form-urlencoded" --data "email=mina%40example.com"
