# Ready-made parts

The tested code that app sites (e-commerce, booking, restaurant) run. The agent places and styles these parts; it
never writes or edits them (`rules/parts.md`). `src/parts/install.ts` copies them into a client's site.

| Folder | What lives there |
| --- | --- |
| `shared/` | Parts more than one kind of site uses: the Worker core and the client's admin screen, the catalogue, the enquiry inbox, their database migrations and the site script (`js/arke-parts.js`) |
| `ecommerce/` | Parts only e-commerce sites use (cart, orders, payments), as they are built in Plan 2 |
| `booking/`, `restaurant/` | The same for their kinds, when those plans start |

Each folder has the same layout: `app/` (Worker modules), `migrations/` (D1 schema), `site/` (scripts for the pages).

- **Published paths never change with this layout.** Whatever folder a part comes from, it lands at the same place on
  the site: `app/parts/<file>.js`, `app/migrations/<file>.sql`, `site/js/<file>.js`.
  `tests/products/parts-layout.test.ts` checks this.
- **Migrations are numbered once across all folders** (`0005_…`, `0006_…`), because they are applied together from one
  `app/migrations/` folder. A migration is never edited after a release: a change comes as a new file.
- A part in a kind's folder is installed only on that kind of site, even when another kind lists it. A part that turns
  out to be needed by a second kind of site moves to `shared/` (with `git mv`).
