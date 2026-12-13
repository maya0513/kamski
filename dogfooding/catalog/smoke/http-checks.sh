status_is 200 /
header_has "block-all-mixed-content" /
body_has "Product Catalog" /
body_has "Stoneware mug" /
body_has "Featured products" /
status_is 200 /products
body_has "24 products shown" /products
body_has "Steel bookend" /products
status_is 200 /products/stoneware-mug
body_has "Stoneware mug" /products/stoneware-mug
body_has "32 in stock" /products/stoneware-mug
body_has "Out of stock" /products/glass-carafe
status_is 200 /images/stoneware-mug-320w.webp
body_has '"total":24' /api/products
body_has '"total":12' "/api/products?category=kitchen&category=lighting"
body_has '"total":5' "/api/products?material=oak"
body_has '"total":5' "/api/products?maxPrice=4000"
body_has '"total":22' "/api/products?inStock=true"
body_has '"total":5' "/api/products?q=LAMP"
body_has '"slug":"stoneware-mug"' /api/products/stoneware-mug
status_is 404 /api/products/teapot
body_has "product_not_found" /api/products/teapot
status_is 400 "/api/products?category=outdoor"
status_is 400 "/api/products?maxPrice=cheap"
status_is 200 /openapi.json
status_is 404 /no-such-page
body_has "404 — not in the catalog" /no-such-page
status_is 200 /categories/kitchen
body_has "Enamel kettle" /categories/kitchen
body_has "7 products in this category" /categories/kitchen
status_is 200 /categories/tableware
body_has "Ceramic dinner plate" /categories/tableware
status_is 404 /categories/outdoor
body_has '"total":4' "/api/products?subcategory=tableware"
body_has '"total":8' "/api/products?priceBand=under-5000"
body_has '"total":4' "/api/products?priceBand=20000-plus"
body_has '"slug":"glass-storage-jar"' "/api/products?sort=price-asc"
body_has '"slug":"oak-wardrobe"' "/api/products?sort=price-desc"
status_is 400 "/api/products?sort=random"
status_is 301 /catalog
restart_server
status_is 200 /products
body_has '"total":24' /api/products
