# Restaurant module: concept

A sketch of a restaurant variant of the business area (`/gestion`), next to the shop one. Nothing here is built; it is the idea, what it is missing and an order to build it in.

## The idea in one paragraph

The shop sells **products it buys**. A restaurant sells **dishes it makes** and serves them at **tables over time**. So three things change: the stock holds ingredients instead of what is sold, a sale stays open for an hour instead of closing at once, and the room (tables, reservations) becomes a resource to manage. Everything else (categories, tickets, dashboard) is shared.

## What is reused and what is new

| Today (shop)                           | Restaurant                                                             |
| -------------------------------------- | ---------------------------------------------------------------------- |
| `products`: sold as bought             | Split in two: **ingredients** (stock, cost) and **menu items** (price) |
| `costCents` typed by hand              | Cost **computed** from the recipe                                      |
| Ticket = instant sale from a cart      | **Order** open on a table; the ticket is issued when it is paid        |
| Stock drops per unit sold              | Stock drops per recipe (1 burger = 150 g meat, 1 bun...)               |
| Dashboard: sales, margin, best sellers | Same, plus food cost, table turnover, sales by hour                    |
| Notes canvas (free drag and position)  | Same interaction for the **floor plan**                                |

## The four pieces asked for

**1. Floor plan.** Areas (room, terrace, bar) and tables on a canvas: position, shape, minimum and maximum seats, and which tables **can be joined** with which. Two modes: edit (move furniture) and service (see state: free, reserved, seated, waiting for the bill).

**2. Menu.** Menu items with category, price, tax rate and availability ("sold out today"). Needs **modifiers** (no onion, extra cheese, rare) and **combos** (set menu: starter + main + dessert at one price). Without these two a real menu cannot be entered.

**3. Recipe costing (escandallo).** A recipe is a list of ingredient + quantity + unit. What makes it useful:

- **Yield / waste**: 1 kg of fish bought is 600 g served. Cost uses the usable weight.
- **Sub-recipes**: a sauce is a recipe used inside other recipes.
- **Purchase unit vs. use unit**: bought by the 5 kg sack, used by the gram.
- Output: cost per portion, **food cost %**, margin, and a suggested price for a target food cost (usually 28 to 35 %).
- When an ingredient price changes, every dish cost changes with it. That is the whole value.

**4. Reservations and table optimizer.** A reservation: date, time, party size, expected duration, name and phone, notes, state (pending, confirmed, seated, no-show, cancelled). The optimizer has two levels; build the first, think later about the second:

- **Assignment** (build this): given a fixed floor plan and the reservations of a service, decide which table (or joined tables) each one gets. Goals in order: seat everyone, waste the fewest seats, join the fewest tables, keep large tables free for large parties, respect the area asked for. A greedy pass (largest parties first, best-fitting table) plus backtracking is enough: a restaurant has 10 to 40 tables, not thousands.
- **Layout** (later): propose how to move and join tables for tonight. Same problem with more freedom; it only makes sense once joinable tables exist.

The result is always a **proposal** the user accepts and can correct by hand, and it must explain what it could not seat. It also answers the question that matters on the phone: "is there room for 6 at 21:30?".

## Essentials not yet in the picture

Ordered by how much they block a real business.

1. **Business and staff, not one user.** Today each user owns their data. A business needs an account with several people, roles (owner, manager, waiter, kitchen), a quick PIN per waiter and a record of who did what. This is the largest architectural change and comes first: everything else hangs from it.
2. **Fiscal rules.** Legal tickets (simplified invoices) with gapless numbering, tax breakdown per rate, **no editing after issue**: a mistake is fixed with a corrective ticket. In Spain, invoicing software must also comply with **VeriFactu** (chained, tamper-evident records; check the dates in force) or TicketBAI in the Basque Country. This is the wall between a personal tool and software that can be sold.
3. **Open orders.** Add lines during the meal, courses (starters first, mains later), send to kitchen, move or merge tables, **split the bill**, discounts and items on the house. The current cart does none of this.
4. **Payments and cash.** Payment method per ticket, mixed payments, tips, voids and refunds (already pending in the roadmap) and the **end-of-day cash count** (expected vs. counted).
5. **Allergens.** Declaring the 14 EU allergens is mandatory. It comes almost free from the recipe: mark them on ingredients and each dish inherits them.
6. **Several devices at once.** A tablet per waiter and a screen in the kitchen need live updates and conflict handling. And the room cannot stop when the wifi fails: at least take orders offline and sync later.
7. **Kitchen output.** Ticket printers (ESC/POS) or a kitchen display, routed by station (bar, grill, cold).
8. **Purchasing.** Suppliers, deliveries that add stock and update the cost (weighted average), periodic stock counts and a waste log. Without real purchase prices the costing is a guess, and without counts the theoretical stock drifts from the real one.
9. **Customer data.** Reservations hold names and phones: privacy rules apply (purpose, retention, deletion). No-show control: reminders, and a history per customer.
10. **Operations.** Public access (today it is Tailscale only), tested backups, opening hours and services (lunch, dinner) and price lists per area or time (terrace surcharge).

Nice later, not essential: online booking page, QR menu, delivery integrations, staff shifts.

## How to fit it in the current design

- **A business has a type** (`shop` or `restaurant`) that turns modules on. One codebase, shared core: catalogue, order, ticket, payments, dashboard.
- **Generalise instead of duplicating**: a shop sale is an order with no table that is paid at once. A shop product is a menu item whose recipe is "one unit of itself". With that, shop and restaurant share the same sale and stock code.
- **Stock moves as a ledger** (`stock_movements`: sale, delivery, waste, count adjustment) instead of only overwriting `quantity`. Needed for purchases, voids and the theoretical vs. real comparison.
- **Pure logic in `shared`** with tests, as with the capture parser: recipe cost, table assignment and tax breakdown are functions with no database.

New collections, roughly: `businesses`, `members`, `ingredients`, `recipes`, `menu_items`, `modifier_groups`, `areas`, `tables`, `reservations`, `orders`, `payments`, `stock_movements`, `suppliers`, `deliveries`, `cash_sessions`.

## Suggested order

1. **Foundations**: business + members + roles; stock ledger; ticket voids. The shop benefits too.
2. **Menu and costing**: ingredients, recipes, menu items, allergens. Useful alone, even without tables: it already tells an owner what each dish earns.
3. **Floor plan and orders**: tables, open orders, split bill, payments, cash count.
4. **Reservations and assignment optimizer.**
5. **Live and kitchen**: several devices, kitchen display or printers, offline orders.
6. **Fiscal compliance and public access**, before any real customer issues a ticket.

## Open questions

- Who is it for? A tool for one known business can skip a lot; a product sold to strangers cannot skip points 1, 2 and 10.
- One country first? Fiscal rules differ per country and even per region.
- Does the personal area (notes, lists, expenses) stay in the same app as the business one, or do they split into two products that share code?
