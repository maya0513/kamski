status_is 200 /
body_has "Product Catalog" /
body_has "Stoneware mug" /
status_is 200 /products
body_has "13 products shown" /products
status_is 200 /products/stoneware-mug
body_has "32 in stock" /products/stoneware-mug
body_has "Out of stock" /products/glass-carafe
status_is 200 /images/stoneware-mug-320w.webp
body_has '"total":13' /api/products
body_has '"total":6' "/api/products?category=kitchen&category=lighting"
body_has '"total":3' "/api/products?material=oak"
body_has '"total":11' "/api/products?inStock=true"
body_has '"slug":"stoneware-mug"' /api/products/stoneware-mug
status_is 404 /api/products/teapot
status_is 400 "/api/products?category=outdoor"
status_is 404 /no-such-page
body_has "404 — not in the catalog" /no-such-page
restart_workerd
status_is 200 /products
body_has '"total":13' /api/products
