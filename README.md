# স্বপ্নের বাজার

A responsive Bengali grocery storefront with a searchable, category-filtered MySQL catalog, custom cart quantities, persistent order intake, and a protected admin dashboard.

## Customer order flow

Customers browse the catalog and may enter a whole-number quantity from 1 to 999 for each priced product. The cart updates its subtotal and total immediately. Products whose prices are blank remain visible as “দাম জানতে” but cannot be added to an order. The server rechecks product IDs and current database prices before saving an order.

Checkout requires the customer’s name, phone number and delivery location. The customer can type an address or press the live-location button; the browser asks permission only after that click. If allowed, the page shows an OpenStreetMap preview and saves a map link beside the typed/current location in the existing order address field. The selected coordinates are sent to OpenStreetMap to render the map. Customers can submit without using live location by typing an address.

After an order is saved, the customer can choose WhatsApp or another sharing option. The WhatsApp button opens a chat picker with a prefilled order because no shop WhatsApp number was supplied. Add the shop's number to the `wa.me` URL in `public/app.js` if all customers should message a specific business account. The other share button opens the device's native share sheet where supported; otherwise it copies the message. Sharing is a customer-controlled handoff; it does not send messages automatically.

## Product catalog and imports

The storefront reads the persistent catalog from `/api/products`. The initial seed in `public/products.json` contains only the 90 named products supplied by the shop owner. It preserves the 15 supplied prices, leaves the other 75 prices blank, and does not add the ten names absent from the numbered list. Pack sizes/units were not provided, so these entries say “একক নিশ্চিত করুন.” Unpriced items stay visible but cannot be ordered until an authorized admin assigns a price.

Open `/admin` and sign in with the authorized Manus account. In **পণ্যের তালিকা**, upload a CSV or JSON file with up to 500 products (maximum 2 MB). The import preview lets the admin edit the product ID, Bengali name, verified unit/pack size, optional price, category, image URL, image credit, and image-source URL before importing. A blank price stays pending; name, ID, unit and category must be supplied. Google Images links help find a picture; paste its direct HTTPS image URL to preview it. Check reuse rights and add credit/source metadata when appropriate. If an image URL or price is left blank, the storefront uses its icon or marks the price as pending. Only IDs included in the uploaded list are added or updated; omitted products are left unchanged. The importer uses a transaction, and subsequent price edits affect future order validation, not old saved order lines.

Download the sample schema from the dashboard or use `public/product-import-template.csv`. The CSV/JSON fields are `id`, `name`, `unit`, `price`, `category`, `emoji`, `tint`, `badge`, `imageUrl`, `imageCredit`, and `imageSource`. JSON can be either an array of product objects or `{ "products": [...] }`. Existing IDs update; new IDs add. The public catalog and protected admin catalog share categories and product data. One catalog photo for মুড়ি is credited in the storefront and documented in `image-research.md`.

## Order dashboard

The dashboard lists website and manually entered orders, supports search and status filters, shows customer and item details, and lets authorized admins update status. A saved live location opens from the order details. Orders received in WhatsApp, Messenger, phone, or other external inboxes must be recorded with **সোশ্যাল অর্ডার যোগ করুন**; those private messages are not automatically imported. Only email addresses configured in the protected `ADMIN_EMAILS` setting can see order records or use admin APIs. Do not put the allowlist or database credentials in source files or chat.

## Development

The application uses Node.js, pnpm 10.18.0, and MySQL. The managed database is shared by development and published deployment. Keep migrations in `migrations/` committed with the app. From the project directory:

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm start
```

The Node server listens on port 3000 unless `PORT` is set. At startup it applies the orders migration and the additive catalog migration, seeds the catalog only when `catalog_products` is empty, and checks database readiness through `/api/health`. Platform-provided database and Manus OAuth environment settings must be present in the server environment; the protected `ADMIN_EMAILS` setting is configured through Manus secrets.

The project is configured for hybrid serving: the storefront and static assets are built from `public/`; `/admin` and `/api/*` are handled by the Node server. Auto-publish is off; a checkpoint does not by itself publish the site.
