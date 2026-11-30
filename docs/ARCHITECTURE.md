# Architecture

## Overview

```
Device ──HTTPS──► Cloudflare Tunnel (cloudflared) ──► nginx ──► api (Fastify) ──► MongoDB (dedicated DB)
                                                        │
                                                        └─ Angular static files (built in CI)
```

Access is via a Cloudflare Tunnel (`cloudflared` container); the server opens no inbound port.

- **Same origin.** nginx serves the frontend and proxies `/api`: no CORS, and a `SameSite=Strict` cookie.
- **Modular monolith.** Each API module (`health`, `lists`, and whatever comes next) is a Fastify plugin with its own routes, mapper and data access. A new module is a new folder.
- **Shared contracts.** `packages/shared` defines the Zod schemas, from which the TypeScript types are derived. The API validates inputs and serializes outputs with them; Angular imports the types and the parser. It is consumed as source code, with no prior build step.
- **Build off the server.** CI builds two images (`rayrecords-api`, `rayrecords-web`) and publishes them to GHCR. The server only runs `docker compose pull && up -d`.

## Data conventions

| Topic            | Decision                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- |
| Money            | Integer cents (`amountCents`). Never floats. Expenses negative, income positive.                                     |
| Calendar dates   | `YYYY-MM-DD` string (`dueDate`). Avoids time zone drift.                                                             |
| Instants         | `Date` in Mongo, ISO 8601 in the API.                                                                                |
| Transaction date | `Date` at midnight UTC plus a denormalized `month` (`YYYY-MM`) for grouping.                                         |
| Identifiers      | `ObjectId` in Mongo, 24-character hexadecimal string in the API. A category uses its key as `_id`.                   |
| `extra` field    | Only flat scalars with keys `[a-z][a-zA-Z0-9_]*`: no nested objects or `$` keys, so Mongo operators cannot sneak in. |
| Links            | `http(s)` only, so a `javascript:` URL never reaches an `href`.                                                      |

## Collections and indexes

| Collection             | Content                                                                                                                                                                                                                                                                                                                                                          | Indexes                                                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `lists`                | Self-describing container: `name`, `slug`, `kind` (source template), `captureAlias`, `fieldDefs[]`, `board.columns[]`, `order` (legacy tiebreak: lists are listed by `updatedAt` desc, which item changes bump too), `archived`                                                                                                                                  | unique `slug` · **partial** unique `captureAlias` (only lists with an alias, archived ones included) · `{archived, order}`               |
| `items`                | `listId`, `title`, `text`, `tags[]`, `dueDate`, `time`, `url`, `extra{}`, `column`, `order`, `doneAt`, `source`                                                                                                                                                                                                                                                  | `{listId, order}` · `{listId, createdAt:-1}` · `tags` (multikey) · **partial** `dueDate` (calendar) · Spanish text index on `title+text` |
| `item_history`         | Internal log of changes to an item (nothing reads it yet): `itemId`, `listId`, `at`, `type` (`created` / `updated` / `moved`), `changes{field: {from, to}}`. Reordering inside a column is not logged; deleting the item deletes its history                                                                                                                     | `{itemId, at:-1}`                                                                                                                        |
| `events`               | An event that lives only in the calendar, with no list: `title`, `date`, `time`, `doneAt`                                                                                                                                                                                                                                                                        | `{date}`                                                                                                                                 |
| `note_cards`           | A note as a canvas card: `text`, `x`, `y`, `w`, `z`, `groupId` (or `null`), `doneAt` (or `null`). With `groupId`, `x`/`y` are relative to the group                                                                                                                                                                                                              | `{groupId}` · `{doneAt}`                                                                                                                 |
| `note_groups`          | Titled frame that groups cards: `title`, `x`, `y`, `w`, `h`                                                                                                                                                                                                                                                                                                      | —                                                                                                                                        |
| `daily_notes`          | **Legacy.** One markdown note per date; kept only to migrate it to cards                                                                                                                                                                                                                                                                                         | unique `date`                                                                                                                            |
| `accounts`             | `name`, `bank`, `type`, `currency`, `openingBalanceCents`, `openingDate`, `archived`. **The balance is not stored**: it is the opening balance plus the sum of transactions                                                                                                                                                                                      | `{archived, name}`                                                                                                                       |
| `transactions`         | `accountId`, `date`, `month`, `amountCents`, `description`, `descriptionNorm`, `balanceAfterCents`, `hash`, `category`, `categorySource` (`rule`/`manual`/`none`), `importBatchId`                                                                                                                                                                               | **unique `{accountId, hash}`** (deduplication) · `{accountId, date:-1}` · `{month, category}` (charts) · partial `importBatchId`         |
| `categories`           | `_id` = key, `name`, and the look `icon`, `color`, `iconColor` (missing on old ones: the default look is shown)                                                                                                                                                                                                                                                  | —                                                                                                                                        |
| `categorization_rules` | `pattern`, `matchType` (`contains`/`startsWith`/`regex`), `categoryKey`, `priority`, `active`                                                                                                                                                                                                                                                                    | `{active, priority:-1}`                                                                                                                  |
| `import_batches`       | Trace of each import (`fileName`, `imported`, `skipped`) so it can be undone                                                                                                                                                                                                                                                                                     | `createdAt:-1`                                                                                                                           |
| `products`             | Stock: `name`, `sku`, `categoryId` (or `null`), `quantity`, `minQuantity` (low-stock threshold, 0 = no warning), `priceCents` (retail price, VAT included), `costCents` (purchase price before VAT; missing on old products, read as 0), `vatRate` (missing on old products, read as 21), `manufacturerId` (or `null`), `notes`                                  | `{name}` · `{categoryId}` · `{manufacturerId}`                                                                                           |
| `stock_categories`     | The user's own stock categories: `name`, `nameKey` (name without accents or capitals) and their look, `icon`, `color` and `iconColor`                                                                                                                                                                                                                            | unique `nameKey`                                                                                                                         |
| `tickets`              | A sale: consecutive `number`, `lines[]` (`productId`, plus the `name`, `sku`, `quantity`, `unitPriceCents`, `vatRate` and `unitCostCents` of the moment; tickets made before costs have no `unitCostCents` and the dashboard uses the product's current cost for them), `totalCents` and, when an invoice was asked for, `customer` (`name`, `taxId`, `address`) | unique `number` · `{createdAt:-1}`                                                                                                       |
| `manufacturers`        | Who the shop buys from ("Proveedores" on screen): `name`, `nameKey`, and optional `contact`, `phone`, `email`, `taxId`, `notes`                                                                                                                                                                                                                                  | unique `nameKey`                                                                                                                         |
| `purchases`            | Goods received: consecutive `number`, `manufacturerId` (or `null`) with the `manufacturerName` of the moment, `date` (`YYYY-MM-DD`), `reference`, `notes`, `lines[]` (`productId`, plus the `name`, `sku`, `quantity`, `unitCostCents` and `vatRate` of the moment) and `baseCents`, `vatCents`, `totalCents`. Recording one adds its units to the stock         | unique `number` · `{date:-1}` · `{manufacturerId}`                                                                                       |

Access: `users` (unique index on `username`), `sessions` (`_id` = sha256 of the token; TTL index on `expiresAt`) and `credentials` (passkeys, unused for now). The seeder does not touch them.

Indexes are created by `ensureIndexes` on every API start (idempotent) and, for a user seen for the first time, when their collections are opened. A migration system is not worth it at this size.

## Users and data isolation

Several users can exist (created from the command line; there is no web sign-up). Each user's data (lists, items, notes, events, accounts, transactions, categories, rules, stock, tickets) lives in collections of their own, and the users and sessions are shared:

- A user has an optional `dataPrefix` (`demo_`). Their collections are named `<prefix><name>` (`demo_lists`) in the same database. The first user has no prefix, so their data stays where it always was and needs no migration.
- The auth guard resolves the session, opens that user's collections (`Database.forUser`: indexes and the default catalog the first time) and runs the rest of the request inside an `AsyncLocalStorage` scope (`db/scope.ts`). Routes read `app.data`, a proxy over the collections of the current request. Outside a signed-in request it throws, so a route cannot fall back to someone else's data or forget a filter.
- Unique indexes, ticket numbers, category keys and list slugs are therefore per user with no change to them.

**Roles.** A user has a `role`: `admin` or `user` (a user document without the field is a `user`, so old accounts need no migration). It travels in `User` (`/auth/login`, `/auth/me`). Only the command line grants it (`set-role`); the seeder's development user is an admin. For now it gates one thing, on the web: the element inspector (a floating button that picks any element of the app and copies its summary or turns it into a task). The inspector only calls endpoints every user already has (create and update items), so the API enforces nothing by role yet; the first admin-only endpoint has to check `request.user.role` on the server.

**Decided**: collections with a prefix instead of a `userId` field on every document (every query and every unique index would need it, and a missed filter would leak data) and instead of a database per user (the production Mongo user is limited to one database).

## Decisions and discarded alternatives

| Decision                                                                                      | Discarded                                  | Reason                                                                                                                                     |
| --------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| pnpm workspaces                                                                               | Nx, Turborepo                              | Overengineering for three packages.                                                                                                        |
| Fastify + Zod                                                                                 | Express                                    | Native schema validation, less memory, better typing.                                                                                      |
| Native MongoDB driver                                                                         | Mongoose                                   | The schemaless `extra` field and aggregations fit better without an ODM; saves memory.                                                     |
| Self-describing lists: each stores its own `fieldDefs`; presets are data copied on creation   | A fixed `type` with code per type          | Creating a new list type means creating data, not code. Each list defines its own capture alias.                                           |
| Calendar as a view over `items` with `dueDate`                                                | Separate `events` collection               | Less code and a single model.                                                                                                              |
| Hash `sha256(account, date, amount, normalized description, balance, repetition no.)`         | Hash without the repetition number         | Two identical coffees on the same day are not lost, and an overlapping statement produces the same hashes.                                 |
| Manual correction with `categorySource: manual` that rules never overwrite                    | Always recategorize                        | Respects the user's corrections.                                                                                                           |
| On-the-fly aggregations (`$group` by month and category)                                      | Materialized views                         | It will be a few thousand transactions a year.                                                                                             |
| Session in a cookie (`httpOnly`, `Secure`, `SameSite=Strict`) stored in Mongo, passkeys later | JWT                                        | It can be revoked and there are no tokens on the client.                                                                                   |
| Cloudflare Tunnel (`cloudflared` container) + nginx on `127.0.0.1`                            | Opening a public port with an IP allowlist | Passkeys and `Secure` cookies require HTTPS, and this way no inbound port is exposed to the internet.                                      |
| The client trusts the `shared` types and does not validate responses with Zod                 | Validating on the client                   | Zod added ~435 kB to the initial bundle (692 → 257 kB). The server already validates and serializes with the same schemas.                 |
| Done notes: hidden on read (`doneAt` > now − 24 h) and the card is kept                       | A cron job that deletes or hides them      | No processes that can fail or lag; finished notes can be recovered and the limit is tested with an injectable clock.                       |
| Group card coordinates relative to the group                                                  | Always absolute coordinates                | Moving or resizing a group is a single write and does not touch its cards.                                                                 |
| Dragging with custom Pointer Events and geometry as pure functions in `shared`                | CDK drag-drop                              | We need to detect which group a card is dropped on and convert coordinates; this way it is tested without a DOM and adds no bundle weight. |
| Canvas constants in a dependency-free module (`note-constants.ts`)                            | Keeping them next to the Zod schemas       | If the client imports a module that calls `z.object`, Zod ends up in the initial bundle even if unused.                                    |
| Abstract `ApiClient` between the screens and the data                                         | `HttpClient` directly in each screen       | Allows a demo build with an in-memory adapter, no backend.                                                                                 |

## Quick capture

The parser (`packages/shared/src/capture`) is a pure function: it receives the text, the reference time, the time zone and the list aliases, and returns a typed result. It never throws because of the content.

| Input                                              | Result                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------ |
| `peli: Dune #scifi`                                | Item in the list with alias `peli`, tag `scifi`                          |
| `compra: Cafetera @hogar 89€ https://tienda.com/p` | Item with category `hogar`, price 8900 cents and link                    |
| `hoy: llamar al dentista` / `mañana: …`            | Item in `tarea` with `dueDate` of today or tomorrow (Europe/Madrid zone) |
| No prefix                                          | New note card, in the first free spot on the canvas                      |
| Unknown prefix (`idea: …`)                         | Note card with the full text, without failing                            |
| `peli:` with no title, or blank input              | Nothing to save (`empty`)                                                |

Rules and edge cases covered by the tests:

- The prefix is case- and accent-insensitive (`Mañana:`, `manana:`), tolerates spaces around the colon and decomposed Unicode text.
- A prefix is a short word: `https://…`, `10:30 llamar` or a long phrase before the colon are **not** treated as a prefix.
- Tags are lowercase and deduplicated; `#1`, `C#` and a `#fragment` inside a URL are not tags.
- Amounts `89€`, `89,50€`, `€89`, `89 eur`, `1.299,99€`. They are recognized only with a euro symbol: `Dune 2` is not a price.
- Only the first category, the first amount and the first link count; the rest stays in the title. An email is not a category.
- In dated tasks, `@category` and amounts are not interpreted: they are plain text.
- List aliases are passed as a parameter (the lists' `captureAlias` values), not hardcoded.
- The date is computed in the given time zone, across DST changes, month end, year end and leap years.

## Next phase

The pending phases, with their tasks, open decisions and blockers, are in [ROADMAP.md](ROADMAP.md). The planned endpoints are in [API.md](API.md).
