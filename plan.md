# স্বপ্নের বাজার — Storefront and inventory improvements

## Scope and behavior

Extend the existing Bengali grocery storefront with direct numeric cart quantity editing (1–999 per item), a protected product-catalog management area with CSV/JSON import, category organization and per-product image search/URL preview, and checkout that requires the customer's name, phone number, and delivery location. Customers may type a delivery address or use the browser's consent-based live geolocation button; a map preview and shareable map link are shown for GPS locations. Preserve the existing protected order-management dashboard, social-share flow and persistent order records.

Add a separate, protected admin panel for adding one product at a time: enter its name, category and unit, optionally enter a confirmed price, select and preview a product photo, and post the new product to the persistent catalog. Uploaded photos are stored durably in project storage and the new item appears in the storefront without replacing other products.

The owner supplied a Bengali product list in chat. Use only its 90 explicitly named products, assign the categories shown there, and preserve the 15 supplied prices exactly. Leave the other 75 prices blank and mark those products as price-pending and not orderable; do not invent prices, units, or the 10 products missing from the numbered list even though some stated category counts are larger than the names provided. The supplied list does not state pack sizes, so show a clear per-item/unit confirmation note for the shop to update.

## Implementation and serving

Keep the existing dependency-light Node HTTP application, Manus OAuth administrator authorization, MySQL database and single storefront/admin deployment. Add an additive `catalog_products` table migration and a migration-history record; seed the supplied catalog only when the new table is empty, preserving admin changes on later starts. Serve the public catalog from a JSON API and use that database catalog for server-side order validation. Add an allowlisted-admin product-import API that validates and transactionally upserts bounded CSV/JSON imports. Browser preview rows allow category edits and image URL entry; each row has a web image-search link and HTTPS image preview, and storefront cards render available images with the existing emoji as fallback. Keep product names/categories dynamically grouped and searchable.

Add an allowlisted-admin single-product create API that validates product fields and a bounded JPEG, PNG or WebP upload, generates a server-side product ID, transfers the photo to Manus project storage using server-only credentials, and inserts a new catalog row. Keep the storage key as a stable `/manus-storage/...` URL; do not expose credentials or temporary upload URLs to the browser. The admin form shows a local image preview and reports upload/publish errors without changing existing products. No new database migration is required because the catalog already stores image URLs.

Add a number input to each cart quantity control, accepting integers 1–999. Extend checkout so name and phone remain required and either a typed delivery location or GPS-selected location is required. Use the browser Geolocation API only after the shopper presses the live-location control; show an OpenStreetMap preview and persist the selected coordinates/map link with the order's existing delivery-address field. Keep typed addresses editable and orders reviewable in the existing admin dashboard. No Google Maps API key, automated outbound messages, or payment integration is required.

## Design

Reuse the existing warm paper, leaf-green and Bengali Hind Siliguri visual system. Keep customer browsing calm and direct; make catalog import, category adjustment and picture selection clear on small screens. Preserve responsive layouts, keyboard/accessibility labels, explicit location-permission feedback and the existing order-management style. Style the new product form as a distinct, responsive admin card with an accessible image picker, preview and clear publish feedback.

## Project structure

- `public/index.html`, `public/styles.css`, `public/app.js`: Bengali catalog, dynamic category/search display, product images, cart quantity entry, required checkout and live map capture.
- `public/products.json`: initial seed for the 90 named products only; blank prices remain unorderable and supplied entries are not treated as fully verified pack sizes.
- `public/admin.html`, `public/admin.css`, `public/admin.js`: authenticated order dashboard, CSV/JSON product import, category/image preview and template download, plus the manual product-and-photo publishing panel.
- `migrations/001_orders.sql`, `migrations/002_catalog_products.sql`: additive, repeatable schema setup.
- `server.mjs`: static server, migration history, public product endpoint, admin-only transactional catalog import and single-product create/image-storage API, database-backed product/price validation, and existing OAuth/order APIs.
- `public/manus-routes.json`: storefront and admin page route declarations.
- `README.md`, `TODO.md`: operator import format and feature progress.
