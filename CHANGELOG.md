# Reactor — Changelog

## December 20, 2026

### Fixes

**Bulk sale split ignored quantity, misallocating revenue across lines**
- The sticker price is **per card**, but `final_price_input` is the **line total** — it's submitted as `sale_price` for the whole line, and the row label divides it by quantity. The Discount % / Final Total multiplier mixed the two: it summed per-card stickers as if every line were a single card, then wrote that per-card result straight into the line total. A multi-card lot counted once in the basis and received one card's share of the money.
- A $30 sale of Yveltal (1 @ $10) plus a Legacy lot (6 @ $3) split **$23.08 / $6.92** against a $13 basis. It should split **$10.71 / $19.29** against the real $28. The sale total was right either way, which is why it looked harmless, but recorded per-card revenue was off by ~2x in both directions, corrupting per-card profit and cost-basis matching on those lines. The Discount % path was wrong for the same reason — 10% off computed a final total of $11.70 instead of $25.20.
- Both the basis and each line's final now carry quantity.
- **No recorded sale was affected.** The multiplier only rewrites a line total when a sticker price is set, and 24 of 25 multi-quantity card-show sale lines in prod have no sticker — those totals were typed by hand, so the buggy path never ran. The fix is preventive.

**Bulk sale totals could be a cent off what was typed**
- Each line ran its own `.toFixed(2)`, so the per-line roundings didn't have to add back up: a typed **$15.00** recorded as **$15.01**, and three equal lines splitting $10 recorded $9.99. Pre-existing, but more visible now that every line carries quantity weight.
- Shares are now allocated in whole cents against a single target, so the lines always sum to the typed total exactly.
- The leftover is spread one cent at a time, largest fractional remainder first, rather than lumped onto the first row the way the eBay paths do. Flooring costs each line up to a cent, so on an 85-card show cart the lump approach would pile ~50¢ onto one line; spreading caps any line's distortion below a single cent. Verified on carts of 3, 7 and 85 lines: exact totals, worst-case distortion 0.67¢.

**Bulk sale counted lines instead of cards**
- A 6-card lot plus a single card read as "2 cards". The Review footer now sums quantity (7). Display only — the line-count variable still drives the eBay even-split math and is unchanged.
- The **Confirm** step had the same bug in its own code: `Sale Summary → Cards` showed the line count, and the line list printed only a total with no indication a row covered more than one card, so a 2-card lot was indistinguishable from a single card on the last screen before the sale is written. Cards now sums quantity, and rows carry the `×N` chip and per-card figure that Review already had.
- The confirm button showed the row count (`Record 3 Sales`), which is accurate — one `sales` row is written per cart line, and that's what Sales history lists — but read as a contradiction against the `Cards` figure above it. It now shows both (`Record 3 Sales · 4 cards`), with the card suffix appearing only when the two differ.

**Part # generator could produce a set-less or empty part number**
- Reported as "the generator worked but it didn't save the part number." `autoSku` assembled the SKU with `.filter(Boolean)`, so an empty set code wasn't an error — it was silently dropped. Typing a card number without picking a set code produced `PKMN-EN-524-1ED`, which *looks* valid but has no set segment. With the card also unnumbered it returned `''`, which saved as a **NULL** sku and left the Part # blank everywhere downstream.
- A set code is now mandatory: the generator returns nothing without one, the Part # field explains why, and both the **Add Part** button and `handleSubmit` block the save. The `+ Add new game` handler was hand-rolling its own SKU with the same `.filter(Boolean)` and bypassing the guard entirely — it now routes through `autoSku`.
- Found in prod: 26 catalog rows with no set code or a NULL sku, 24 of them from one user. Those rows are untouched by this change; cleanup is a separate pass.

**Set Name and Set Code were only half-linked**
- Picking from either dropdown filled both fields. *Typing* filled only the field being typed into, so entering a known set name by hand left the code empty and the part # blank, with nothing on screen indicating anything was missing. This is the mechanism behind the Pokémon-side codeless rows.
- Typing either field now resolves its counterpart against the same option list the dropdown uses, case-insensitively. Only the *other* field is written, so the caret and the user's own casing survive. The Set Name path now recomputes the SKU, which it never did.
- Resolution requires a **unique** match. "Base Set" (EN) maps to two codes; silently picking the first would mislink the part, so an ambiguous name fills nothing and the required-field block stops the save until it's disambiguated.

**Nothing caught a set name and set code that referred to different sets**
- Auto-linking only fires on an exact match, so a typo'd name beside a real code (`Obsidian Flame` + `SV3`) saved as a mismatched row.
- The pair is now validated: a known code requires the name to be one of *its* names (primary or any alias); an unknown code paired with a name that uniquely belongs to another code is also flagged; two unknowns are allowed, since that's a genuinely new set. Conflicts render a red panel naming the real set with a one-click fix, and block the save.
- `SetOption` gained a `names[]` array carrying the primary plus every alias — `useMergedSets` was keeping only `names[0]`, so validating against it would have rejected every legitimate alias. Checked against all 383 aliases across 234 set codes in prod: zero false positives.

**A picked catalog row was never invalidated when the card's identity changed**
- `catalogMatch` / `catalogId` were cleared only by the X button. Editing the card number after picking a part left the card linked to the **old** catalog row while the green chip still showed its SKU — displayed and saved silently diverged. Applies to Add Card, Add Slab and Intake; Grading already handled its own auto-fill case.
- The identity is now snapshotted when a row is picked, and the match clears when the card number or language drifts from that snapshot. Card *name* is deliberately excluded: `card_name_override` is meant to differ from the catalog name (it holds full PSA labels), so comparing it would clear every legitimate match. The snapshot is also taken on the auto-fill path, or AI-matched parts would never invalidate.

**SKU no longer disagrees with its own card_number**
- The client built the SKU from raw input while the server normalized the column, producing rows like `PKMN-EN-30C-142/128` with `card_number = '142'`. The generator now runs `normalizeCardNumber` first, so a typed `142/128` yields `PKMN-EN-30C-142`.

### Known gap

**`card_catalog` is not audited**
- `audit_log` has zero rows for it, ever, while `card_instances`, `sales`, `trades` and `raw_purchases` are all logged. Catalog creates and edits can't be reconstructed after the fact, which is why diagnosing the above took inference from instance-level records rather than a single query.

## December 10, 2026

### Features

**Set codes — added JP M7 (Aura Seeker)**
- Its English counterpart is **Flowing Fists**, but that set's EN code hasn't been announced, so there's no `EN_SETS` entry yet — left as a TODO in the file.
- The English name is deliberately **not** an alias on the Japanese entry. A separate English release isn't the same thing as PSA translating a Japanese set name onto a Japanese slab, which is what the aliases below are.

### Fixes

**Set codes — two PSA set names resolved to nothing**
- Found by pulling the set name out of every PSA label in the catalog and checking whether it resolved by name alone. Two didn't, and were matching only by accident via the bare code prefix:
  - **M3** — PSA prints `NULLIFYING ZERO`; we only had the romanized `nihil zero`.
  - **SV6** — PSA prints `TRANSFORMATION MASK` (変幻の仮面); we only had the English localization `mask of change`.
- Japanese entries keep the romanized Japanese name as `names[0]`, with PSA's rendering as an alias.

**Set codes — `en` / `jp` suffixes were leaking into display names**
- `30C` and `M6a` led with `30th celebration en` / `30th celebration jp`. The two arrays are already keyed by language, so the suffix was never needed for matching — but `names[0]` seeds straight into `set_codes.set_name`, so it would have shown in the UI as "30th celebration en". Suffixes moved to aliases.

**Card shows — multi-day date ranges lost a day east of UTC**
- Reported from Japan: a 2-day show starting 01/09/2027 showed an end date of 01/09/2027. `computeEndDate` parsed the start at **local** midnight and then serialized with `toISOString()`, which converts to UTC — from JST (UTC+9) that lands at 15:00 the previous day, so the date truncated back one. A 2-day show always collapsed to a single date and a 3-day show showed two. Date arithmetic is now entirely in UTC (`T00:00:00Z` + `setUTCDate`), which also fixes month and leap-year rollovers that were landing a day early.
- US-based users never saw this: zones behind UTC round the other way. It reproduces for every user ahead of UTC, on every multi-day show.

**Card shows — "today" was the UTC day, computed once at page load**
- `isCurrent` / `isUpcoming` compared plain calendar dates against `new Date().toISOString()`, which is the UTC day. Between midnight and 09:00 JST that's *yesterday*, so a show happening today sorted under Upcoming. It was also a module-level `const`, so a tab left open overnight never rolled over to the new day.
- Replaced with a `todayLocal()` built from the viewer's local year/month/day and called per render.

### Known gap

**New set codes don't reach already-seeded users**
- `seedIfNeeded` only runs for a user with **zero** rows. That's deliberate — it's what stops a deliberately deleted set (e.g. bogus JP BW10) from being silently restored — but it means codes added to the static arrays never reach existing users. M6, M6a and M7 are in the arrays and absent from `set_codes` for all 7 users.
- Backfilled by a one-off script with an explicit allowlist, which refuses any code already present for any user, so it can't resurrect a delete.

## November 17, 2026

### Features

**Card Show Pick List — see what's already on the list before adding it again**
- Reported from an 85-card list: *"i added that gulpin card like 4 times because i didnt know it was already on the list near the top."* The list is sorted by cert, which scatters copies of one card far apart, so an earlier pick is off-screen by the time you search for the same card again. Nothing on the Add-cards row said it was already picked.
- Both modes now carry an indigo **`on list ×N`** badge, matching the existing amber `@show ×N` chip. **Add cards** shows it for any existing copy, so you see it before adding another. **Review picks** shows it only when the count is above one, so it flags duplicates without labelling all 85 rows.
- Identity is catalog card + grade + company — the same notion `at_show_count` already uses. A PSA 9 and a PSA 10 of the same card don't count against each other, because they aren't interchangeable stock.
- The picked-slab query was `enabled` only in review mode. It now runs whenever the modal is open: add-mode results are search-filtered and paged, so counting from them would have been wrong. Reconciliation stays review-only, already guarded in its own effect.

**Card Show Pick List — printable pull sheet**
- *"a quick list that I can print while i find the physical copies."* The modal is dark, scrollable and full of controls, so printing the screen is useless.
- **Print list** (review mode) opens a clean light-background document and goes straight to the print dialog: a tick box, then **Cert · Grade · Card** in that order, with set and company beneath the name and the suggested price at the right. Sorted numerically ascending by cert (`#9` before `#100`), with blank or non-numeric certs falling to the end.

### Fixes

**Record Sale — split orders had two editing surfaces and could stamp one order # across separate orders**
- Reported as *"if split order is clicked, we still see the ebay order links on top... top should be disabled if we select that."* Checking **eBay split this order** left the shared order link and order # fully editable above the per-cert overrides.
- The deeper problem was the fallback. The shared pair still rode along in the payload, so a per-cert row left blank inherited it — stamping a single order number onto certs that eBay had split into *separate* orders. That records something that never happened.
- With split on, the shared fields are now disabled **and withheld from the payload**, and every per-cert row requires its own order # and URL. Review & Confirm blocks with the offending card names, and empty fields carry an amber border so the gap is visible before clicking.
- Order metadata is now required with split **off** too, for Combined Order and eBay Set alike — eBay Set had no such check at all, and a recorded sale with no order link can't be traced back to the order it came from.

**Record Sale — per-cert order URL didn't fill in the order #**
- The shared pair has always run the eBay link through `parseEbayOrderId` to pull `?orderid=`; the per-cert override rows never did, so the number had to be retyped per card.
- They do now, with the same guard — only fills when that row's order # is still empty, so a hand-typed value is never clobbered. In practice pasting the URL satisfies both newly-required fields.

## November 10, 2026

### Fixes

**Sub Returns — returned slabs inherited a wrong catalog link and went missing from listings**
- Reported as *"unable to find these marshadow cards when trying to add to listings."* The add-cert picker groups by catalog card, and 11 freshly returned Marshadow slabs were linked to `PKMN-JP-M1S-069` — which is **Inteleon** (Mega Symphonia 069), a different card — while the listing sat on `PKMN-JP-M1L-069` (Mega Brave 069, Marshadow). Different catalog rows, so the slabs were invisible to it.
- Not the return matcher. The **source raw card** was already pointed at the Inteleon row before the sub shipped, and `processReturn` only re-resolved the catalog when the link was missing or legacy, so the slab inherited it. `lookupSetCode` resolves that label to `M1L` correctly — it was simply never consulted.
- PSA's label states the set code and position of the slab actually in hand. `processReturn` now treats that as authoritative: when the label names a set code that disagrees with the inherited link, it re-resolves instead of trusting a link made before the card was ever graded. Labels that state no code (`2025 POKEMON TARUKA PIKACHU`, `...SHINY STAR V 021 RESHIRAM`) yield nothing and leave the existing link alone.
- Promo codes carry their own hyphen, so `SV-P PROMO` is matched ahead of the general rule — otherwise every `SV-P` / `XY-P` label truncates to `SV` / `XY` and reads as a disagreement. That single mistake accounted for 260 of 389 apparent mismatches in the first audit pass.


## November 3, 2026

### Fixes

**Sub Returns — CSV import looked like it reordered rows, and mis-matched some cards**
- Reported as *"the line items being shown aren't in order of that sub by line item"* after importing a PSA CSV. The rows aren't reordered — `setSlots` maps over the previous array and nothing sorts it. What changes is the **title**: [SubReturns.tsx:659](client/src/pages/SubReturns.tsx#L659) overwrites each slot's displayed name with the matched CSV row's subject, while the LINE number and the `set · #number` subtitle keep showing the original batch item. A wrong match therefore looks identical to a reorder.
- Storing PSA's label is correct — `card_name_override` is meant to hold the full PSA label. But it erased the only on-screen evidence of what the slot actually was. **The disagreement is now flagged on the Remap cell**, which already prints the sub line's name, set and number in full — so the warning lands where the submitted name already lives instead of stacking a third name under the title.
- Comparison is normalised before flagging. Our names are Title Case and PSA's are ALL CAPS, so a raw string compare marked **every** matched row as a disagreement — noise on 100% of rows rather than a signal. Only substantive differences highlight now.
- Column headers now say which side each name comes from: **Returned Card** (PSA's label, from the CSV) and **Remap (to original sub entries)** (the name you entered when building the sub). Reviewing a return is checking those two agree, and the header makes it obvious they're different sources rather than the same field twice.

**Sub Returns — PSA certs landed on the wrong sub lines after import**
- Reported as *"once we import, it's mismatching the certs and line items."* The rows were never reordered — LINE renders `item.line_item_num` in untouched array order. What was wrong was **which cert landed on which line**, and because import overwrites the row title with PSA's label, a wrong match reads as a shuffled row. Reproduced against the real submission: scanning the cert column in sequence gave lines `101, 112, 106, 122, 105, 102, 107, 108, 109` — **10 of 48 rows on the wrong slab**.
- Two causes, both triggered by near-identical lines:
  - **A proper substring scored the same as an exact match.** Sub line `2025 Pokemon Taruka Pikachu` is a prefix of `...PIKACHU 1ST PLACE-ROUND 1` and seven sibling labels, so it took the full +4 name bonus against all eight — tying with each row's rightful owner. Only normalised equality is decisive now (+5); a proper substring scores 2.5, with the containment/Jaccard fallback still applied via `Math.max` so terse catalog names keep scoring well against verbose labels.
  - **`extractCardNumFromText` read the round number as a card number.** For `...1ST PLACE-ROUND 1` it returned `"1"`. Sub lines here carry numbers 1–8, so line 101 (`#1`) got **+3** against every `ROUND 1` row while line 102 (`#2`) got **−3** against its own correct row — an inversion, not just noise: the right pairing scored 2.0 (weak), wrong ones 8.0 (strong). A card number must now look like a set position (3+ digits, or zero-padded), matching how PSA actually writes them (`...REVIVING LEGENDS 063 ENTEI...`). Also fixes `NEO 4 181 DARK AMPHAROS`, which used to return `4` instead of `181`.
- Greedy assignment then broke the resulting pile of exact ties by array insertion order, so the earliest slot took the cert and everything downstream cascaded. Ties now break toward the pairing that keeps slots and CSV rows in the same relative position; it never overrides a real score difference, so PSA's local drift still resolves on score.
- Verified against the reported submission: **all 48 Taruka/Legend rows now land on their own cert**, 10 mismatches → 0. The two that remain are genuine data disagreements, not matcher errors — the sub lists six Reviving Legends as *1st Edition* where PSA's CSV has only two, and line 122 `Sinistea` has no counterpart in the CSV at all. Both show the `submitted as …` line, so they're caught in review.

**Sub Returns — remapping onto a full line drove inventory negative**
- `remapSlot` took the lowest unused `copy_index` with no capacity check, and `processReturn` subtracts one from the source per entry with **no floor** (`original.quantity - totalConsumed`). Remapping a second slab onto a quantity-1 line therefore left that `card_instance` at **quantity −1** on confirm, breaking cost basis for the lot.
- It was also invisible: the `·1` / `·2` copy suffix only renders when `quantity > 1`, so both rows displayed the same bare line number.
- Remap now **swaps** with the slab already sitting on a full line instead of piling on — remaps are almost always a correction of two rows that traded places, and a swap keeps every line's count exactly as submitted. The server refuses an over-booked line up-front with the line number and both counts, rather than trusting the client.

**Sub Returns — unmatched PSA certs disappeared silently**
- CSV rows that matched no slot were parsed, stashed for the AI-assist pool, and then never rendered. A cert PSA returned that matched nothing simply vanished with nothing on screen to review — the one failure the per-row `submitted as` line can't surface, because there is no row.
- Added a panel above the table listing every unclaimed cert with its description and grade, alongside a count of lines still expecting a slab. The two usually pair up, which points straight at the remap that fixes both.
- The count is **disposition-aware**: only `graded` slots with no cert are flagged. A line already explained as `not_submitted` — listed on the sub but never actually shipped, so PSA was never going to return a cert for it — is accounted for and doesn't read as a gap. Same for `lost` and `not_graded`.

**Sub Returns — the grade breakdown was only reachable by an unmarked click**
- The Grade Summary (grade / count / %) existed only in `ViewReturnModal`, opened by clicking a row in the Returned list — a `<tr>` with `onClick` and `cursor-pointer` but nothing in the markup saying so. After confirming a return you were dropped on the bare batch list, so the distribution you actually want the moment a sub comes back looked like it didn't exist.
- The same breakdown now renders **beside the review table before you confirm**, built from the pending slots instead of stored slabs — so you can see how the sub graded while the return is still editable, not only once it's committed.
- Confirming a return now lands on the completed return's view instead of the batch list, so the after-the-fact summary shows up on its own.

**Sub Returns — card #30 matched #130, #8 matched #108**
- `scoreMatch` compared card numbers with `a.endsWith(b) || b.endsWith(a)` to absorb zero padding (`30` vs `030`). It also accepted any suffix, so genuinely different cards scored a full **+3**: `#30` matched `#130` and `#230`, `#8` matched `#108`. On a 389-card submission with numbers into the hundreds that is a steady source of wrong matches.
- Now strips leading zeros and compares exactly. The `-3` penalty only applies when both sides are plainly numeric — a catalog number carrying a set prefix (`sv107` vs PSA's bare `107`) is a formatting difference, not evidence of a different card, so those stay neutral rather than being ruled out.

**Sub Returns — short catalog names scored almost nothing against PSA labels**
- Name similarity used token Jaccard, which divides by the union. Catalog names are terse (`Lugia Legend`) while PSA labels are verbose (`2009 POKEMON JAPANESE SOULSILVER COLLECTION 030 LUGIA LEGEND-HOLO 1ST EDITION`), so a *perfect* name match was punished for the label's length and landed at or below the weak threshold — contributing as little as +1 out of a possible 4.
- Added a containment measure alongside it: what fraction of the **shorter** name appears in the longer. Every token present now scores 3.5, most tokens 2.5, with Jaccard retained as the fallback. Measured on real rows from the reported submission: `Lugia Legend (Unlimited)` 1 → 2.5, `Kyogre Groudon Legend` 1 → 3.5, `Ampharos` unchanged at 4 (already an exact substring).
- **Still unfixed:** `Ho Oh Legend` scores 0 on name because the tokenizer drops tokens shorter than 3 characters, so `ho` and `oh` are discarded and only `legend` survives. That is why those rows import as *Weak (4.8)*. Lowering the token floor would affect every match and needs testing against a real CSV before changing.

## November 2, 2026

### Features

**Trades — per-card intake value is now editable, and market value is finally stored**
- From user feedback: *"I've been fudging numbers in the trade value. The numbers auto calculate 80% but we had a trade where half of the stuff was 80% and half was 75%."*
- `trades.trade_percent` is a single rate applied to every incoming card, and the added-cards list rendered each card's market value and credit as **read-only text**. Changing one card's rate meant deleting it and re-adding it under a different percent — or hand-editing the numbers until the balance line went green. Both are the fudging.
- Incoming rows now have an editable credit field. Editing one leaves the others alone; the existing balance warning and accept-discrepancy toggle already handle whatever that does to the totals. Each row also shows its **implied rate** next to the market value (`mkt $120.00 · 75.0%`), highlighted amber when it differs from the trade's headline percent — so a deliberately mixed trade reads as deliberate rather than as a mistake.
- `trade_percent` keeps storing the rate you *entered*, as intent. The effective rate is derivable per row and across the trade from `purchase_cost ÷ market_value`.

**Trades — outgoing sale values are now allocated instead of hand-typed**
- From the same feedback: *"I like the way you can input the overall sale price for a bulk sale and it'll distribute the percentage across the cards. Can that be implemented to purchases and trades?"*
- Outgoing cards had a single hand-typed `value` and no anchor to distribute by. The server comments were explicit that this was deliberate — *"the cash is conceptually already inside the value the user typed, so we do NOT distribute"* — i.e. the arithmetic was the user's job.
- `OutEntry` gains a **market value**, seeded from the slab's current list price where one exists. The outgoing total is no longer a free choice; the balance equation fixes it:
  ```
  outTotal + cash_to_customer = inTotal + cash_from_customer
  →  outTotal = inTotal + cash_in − cash_out
  ```
  Each card takes a share proportional to its market value. **Cash received flows into the outgoing side automatically**, which is what it represents — proceeds for the cards going out.
- Any row is still overridable. Typing a value **pins** it (amber border, click `pinned` to release).
- **Auto-rebalance toggle**, off by default. Off: a pinned row leaves the others alone and the trade goes out of balance, which the submit confirmation then surfaces. On: untouched rows absorb the slack so the total holds. Over-pinning beyond the available total is blocked with an explicit error rather than silently allocating negative shares.
- A live line reports the state: `Allocating $600.00 across 3 outgoing cards · 1 pinned · incoming at 80.0%`.
- Verified against the maths: no cash splits `$600` as `100/200/300`; `$100` cash in raises proceeds to `$700` (`116.67/233.33/350`); `$100` out drops them to `$500`; pinning one row at `$150` yields `$650` unbalanced with the toggle off and `150/180/270` balanced with it on.

**Market value persisted — migration 065**
- `TradeCardForm` has always asked for a market value, used it to compute the credit, posted it to the server as `market_value_cents`, and `trades.service.ts` declared it on `CreateTradeInput` — but it was **never written to any column**. The anchor was discarded and only the derived credit survived, so "what did we think this was worth versus what did we pay" was unanswerable after the fact.
- Added `card_instances.market_value` (cents, nullable) and persisted it on trade intake. It rides along on the existing `trade_id` update rather than widening `createCard`'s signature, since it only applies to trade intake.
- Nullable deliberately: every existing row predates collection, and cards acquired outside a trade may have no researched value.

**Trades — unbalanced trades now require approval at submit, not a checkbox that goes stale**
- The old gate was an inline *"Accept differential and proceed"* checkbox that unlocked the submit button. It could be ticked while the gap was $2, and stayed ticked while you carried on editing to a $200 gap — so what you approved and what you recorded could be entirely different numbers.
- Replaced with a confirmation at submit that reads the figures at the moment of submission. It quotes the gap in **both dollars and percent** (`Off by $13.00 (3.2%)`), the two sides side by side, and the **effective rate the incoming cards are actually being taken in at** against their market value — flagging it when it differs from the rate you entered. That last number is the decision being made: *"we took this lot in at 90%"* is the thing to approve, not an abstract dollar gap.
- The live amber warning stays for in-flight awareness, now saying you'll be asked to confirm. Modal rather than `window.confirm`, per CLAUDE.md.

**Trades — existing trades can now have their per-card values corrected**
- The edit modal said it plainly: *"Only trade details can be edited. To change cards or values, delete and re-record the trade."* Correcting one mis-keyed number meant unwinding the whole trade — which also reverses the outgoing sales and deletes the incoming cards.
- Outgoing sale values and incoming market value / credit are now editable in place, with the implied rate shown per incoming row as in the add flow. Cards still can't be added or removed; that remains a re-record.
- Server: `PATCH /trades/:id` accepts `outgoing[{ sale_id, sale_price }]` and `incoming[{ card_instance_id, purchase_cost, market_value }]`. Every id is re-scoped to the trade being edited before anything is written, so a caller can't reach another trade's rows by guessing ids. Each row change is audit-logged individually.
- Raw intake mirrors its credit onto the generated `raw_purchase`, so a corrected cost updates both — otherwise the lot and the card disagree.
- `in_cards` now returns `market_value_cents` so the edit form can show the anchor it was allocated from.

**Why this mattered, from the data:** across 36 trades on the reporting account, `trade_percent` holds eight distinct values — 80% (21 trades), 100% (5), 75% (4), 70% (2), 60%, 85%, 50%, and **79.97%**. Nobody chooses 79.97%; that's a rate back-solved until the balance line went green. The single-rate model never matched how trades actually get done.

### Fixes

**Trades — balance tolerance widened from 1c to 5c**
- Allocating a total across rows by market-value share produces values like `$33.47`, and the rounded parts routinely sum a cent or two off the total. At a 1c tolerance that surfaced as an unbalanced-trade warning. A real discrepancy is dollars, not pennies.

## October 6, 2026

### Removals

**Image and receipt storage removed — parsing kept**
- The app could store card photos and receipt images on a Railway volume at `/app/uploads`. In production it never did: `card_instances.image_front_url` / `image_back_url` (0 of 8419), `expenses.receipt_url` (0 of 137), `raw_purchases.receipt_url` (0 of 1007) and all three `card_catalog.image_url*` columns (0 of 1566) are **entirely empty**. The volume held four orphaned receipt JPEGs, 769KB, referenced by nothing.
- Meanwhile the card detail modal rendered two permanently-blank dashed placeholders with an Upload button on every card, and Expenses and Intake each carried a Receipt column that never showed anything.
- **What stays — the whole point of the feature.** All three vision endpoints are untouched: `POST /cards/scan-image` (identify a card), `POST /expenses/parse-receipt` and `POST /agent/parse-receipt`. These read `req.file.buffer` in memory, send it to Claude, and return JSON. The extracted data flows into the database through the normal create paths exactly as before, and the file pickers that feed them remain.
- **Removed** — three upload routes (`/cards/:id/image`, `/expenses/:id/receipt`, `/raw-purchases/:id/receipt`) and their handlers; `utils/save-receipt.ts`; the `saveReceiptUrl` service functions in both expenses and raw-purchases; the agent's `save_images` tool (definition, handler, `saveImageToCards`, system-prompt instruction and mutation-map entry); and the static `/uploads` route in `app.ts`. Client-side: the card image boxes and upload control, and the stored-receipt columns in Expenses and Intake.
- **`pendingImages` deliberately kept.** It looked like image-saving machinery but is load-bearing for *parsing* — it re-attaches an uploaded image on follow-up turns so the agent can answer "parse the cert" without a re-upload.
- **Database columns left in place.** All seven are empty and harmless; dropping them is irreversible and buys nothing. Easy to drop later, impossible to undo.
- Side effect: with nothing reading or writing `/app/uploads`, the Railway volume mount can be removed from the service — which also clears the deploy failure that had been blocking releases since Oct 6.

## October 5, 2026

### UX

**Listings — rows holding several independent listings now expand on click**
- Clicking any graded row opened the group modal. For a row aggregating several *independent* listings that modal can only report that the listings differ and point back at the table — while the sub-rows directly beneath already carry each listing's own URL, price and click-to-edit. Reaching them required hitting the 11px chevron.
- Those rows now expand on click. Clicking a sub-row opens the modal scoped to that single listing, which is where its URL and price can actually be edited.
- **Gated on distinct URLs, not cert count.** A multi-qty listing holds several certs under one URL and is still a single listing, so it keeps opening the modal — that's where Add cert, End listing and the shared URL/price edit live, and expanding would just show N rows pointing at the same place. On production this splits 8 rows to expand-on-click and 206 to modal-on-click, including every multi-qty row.
- The parent's **Listing** column no longer shows a link when the row spans several listings. The aggregation hands the parent one arbitrary `ebay_listing_url`, so that icon was sending users to whichever listing happened to be picked — it now reads `N links` with a hint to expand.

### Fixes

**Combined Order — "Already-listed only" toggle could make FIFO recommend an unsellable cert**
- The toggle appeared only in Combined Order and defaulted on. Unticking it widened the search to all unsold eBay inventory — 704 slabs with no active listing. Every one of them was already guaranteed to fail: the submit step rejects any cert without a live listing, because the order's net total is split across certs **in proportion to `list_price`**, so a cert with no list price has no basis for allocation. The widened state could only ever end in *"Missing listed price: X. Combined Order needs each cert to have a live listing"* after the Order Net Total had been filled in.
- **The sharper problem was FIFO.** Identity groups collapse to a single row whose head is the lowest cert number. With unlisted copies in the pool, that head can be an unsellable cert while the sellable one is hidden behind the collapse. In production **93** identity groups hold both listed and unlisted copies, and in **26** of them the unlisted cert sorts first — so the picker would have recommended the wrong cert outright, not merely offered a bad one alongside good ones. FIFO's candidate pool has to *be* the sellable pool or it answers the wrong question.
- Removed the toggle; Combined Order now always filters to `is_listed: 'yes'`, replaced by a line of explanatory text. Git history shows the toggle was added 2026-08-30, a month *after* the submit guard landed on 2026-07-26 — so its widened state never worked in any released version.
- The submit guard is unchanged and correct. It is the protection against recording a sale for something that was never listed; this change just stops the search from offering cards it will refuse.

**Edit Listing could flatten several independent listings into one URL and price**
- The parent row in the Listings table aggregates every active listing for a (card + grade + company). Those can be **either** one multi-qty listing holding several certs under a shared URL, **or** several independent solo listings of the same card, each with its own URL and price. The modal showed a single `eBay Listing URL` and `List Price` for both cases, prefilled from whichever listing happened to be first.
- Saving routed to `PATCH /listings/group`, and [`updateListingsByGroup`](server/src/services/listings.service.ts) writes the submitted values to **every** listing matching the group key. So opening the parent row for a card with 7 separate listings and clicking Save Changes — without editing anything — would overwrite all 7 with one URL and one price, collapsing 6 distinct URLs and 6 distinct prices. Audit-logged per row, so recoverable, but silent. The inline comment asserted "which targets the one underlying listing in this case"; that assumption only holds when the group really is a single listing.
- The modal now compares the group's per-cert URLs and prices. When they diverge it replaces the two fields with an explanation and hides Save. Genuine multi-qty groups are untouched and still edit as one.
- Each cert row in that state gains its own affordances rather than just a warning: an **external-link icon** opening that cert's own eBay listing, and an **Edit** action that re-scopes the modal to that single listing — where the URL and price fields return and Save patches `PATCH /listings/{id}`, touching nothing else. The per-row link is withheld on true multi-qty groups, where every cert shares the URL already shown above and repeating it per row would be noise.
- The modal is keyed on the scoped cert so it remounts when scoping changes; it seeds `localCerts`, `ebayUrl` and `price` from props through `useState`, which would otherwise hold stale values from the group-level view.
- Measured on production: of 63 listing groups holding more than one active listing, **12** are independent listings (**27** listings that could have been flattened) and 51 are true multi-qty where blanket editing remains correct.

**Listings — raw purchase lot and cert number rendered as two identifiers for one card**
- A slab bought raw and later graded keeps its `raw_purchase_id`, so it has both a lot label and a cert number. The cert list rendered both in the same mono indigo with no separator, so a row read as `2025R8 #141640158` — two IDs for what is one card, and easy to misread as a raw item mixed into a graded listing.
- The lot label now shows only when there is no cert number. For a graded cert the cert is the identity; the lot is provenance and already appears on the slab detail view.

**Pasting a multi-qty listing URL silently dropped every copy but one**
- Two different kinds of eBay listing put several cards under one URL. A **set listing** holds different cards sold together; a **multi-qty listing** holds N copies of the same card. `handleBulkUrlLookup` deduped to one card per identity, which is right for a set and wrong for multi-qty — four identical copies looked like duplicates, so it kept one and discarded the rest with no indication. Selling 3 of a 4-qty listing and pasting the URL produced a one-card cart, under-recording the sale and leaving the other two showing as in stock.
- The URL cannot say how many sold, so the fix is to ask. When every row collapses to a single identity, an inline amber prompt now appears — *"4 copies of this card on one listing · How many sold?"* — defaulting to all of them, with Enter-to-confirm. Rows are pre-sorted cert-ascending via `compareCertAsc`, so answering "2" takes the two oldest certs. Set listings are unaffected and still add one of each without a prompt.
- **Identity key corrected at the same time.** It matched on `card_name` + `grade_label`, both of which fragment — `grade_label` because PSA 10 appears under four label strings, `card_name` because overrides differ in casing between import sources. Now keys on part number + numeric grade + company, matching the pricing and `@show` queries. This required adding `cc.sku` to [`buildByUrlQuery`](server/src/routes/listings.routes.ts#L48).
- Measured on production: of 69 active multi-cert URLs, the prompt now fires on **52** and the set path handles **17**. Under the old key the split was 49/20 — three listings were misclassified as sets because label or casing variants made identical copies look like different cards. **56 certs are now reachable** that the dedup previously discarded.

**Card-show sticker prices rejected `$45` and `1,200` as invalid**
- The Pick List's CS Price field had its own `parseCents` living inside [PickListModal.tsx](client/src/components/card-shows/PickListModal.tsx), separate from the shared `parseDollars` / `toCents` in [lib/utils.ts](client/src/lib/utils.ts). The shared pair strips non-numeric characters before parsing — its comment says exactly why: *"parseFloat on `$38.58` returns NaN, which then propagates… The fix is to strip everything that isn't a digit or decimal point."* That fix never reached the local copy, which called `Number(trimmed)` directly.
- Consequence: typing `$45` into a CS Price turned the field red with *"Invalid price"*, and so did `1,200` — so any four-figure card entered with a thousands separator was silently refused. Every other money field in the app accepts both.
- Replaced with `parsePositiveCents` in `lib/utils.ts`, built on `toCents` so it inherits the stripping. It keeps the strict contract the Pick List needs — null for empty, non-numeric, zero or negative, so "nothing entered" stays distinguishable from "legitimately zero" and an unpriced row still can't be committed. A leading minus is rejected explicitly rather than stripped, since `parseDollars` would otherwise read `-5` as `5`, and in a price field that is a typo to surface rather than a value to accept.
- Verified against the old implementation across 22 inputs. Five differ: `$45`, `$45.00`, `1,200` and `1,200.50` now parse where they previously returned null, and `4.5e2` now reads as `$4.52` rather than `$450` — scientific notation loses to text-stripping, which is already true of every other money field, so this makes the Pick List consistent rather than newly wrong.

**Build break from the `apiErrorMessage` sweep — two failed production deploys**
- `ActionLog.tsx`'s revert handler read `err?.response?.data?.message`. The conversion regex only matched `.data?.error`, so this callsite kept its raw property access — but the follow-up pass that stripped `: any` from catch blocks was a blanket regex and hit it anyway. `err` became `unknown`, the property access stopped compiling, and the Railway build failed twice.
- Converted properly, which also repairs dead code: the server's error handler emits `{ error }`, never `{ message }`, so `.data?.message` was always `undefined` and that toast has only ever shown its generic fallback. It now surfaces the real server message.
- Root cause of the miss: the pre-commit check ran `tsc --noEmit`, which on this client checks **zero files** — see the tooling note below. The codemod lesson stands on its own though: a pass that strips type annotations must be gated on the sites the conversion actually touched, not applied as a blanket regex.

### Tooling

**`tsc --noEmit` silently checks nothing in `client/` — use the build**
- `client/tsconfig.json` is solution-style: `"files": []` with only `references` to `tsconfig.app.json` and `tsconfig.node.json`. A bare `tsc --noEmit` therefore type-checks **zero files** and exits 0 regardless of what is broken. Confirm with `npx tsc --noEmit --listFiles | wc -l`, which returns `0`. Only build mode (`tsc -b`) follows project references.
- This let a real type error reach `main` and fail two production deploys while local checks reported clean. [CLAUDE.md](CLAUDE.md) now names `npm run build` (or `npx tsc -b`) as the only valid client typecheck, with the detection command so the claim is falsifiable rather than taken on faith. The server's `tsc --noEmit` is fine — ordinary config, real file list.

### Refactors

**Pick List — uses the shared paging hook instead of its own `useInfiniteQuery`**
- The Add-mode search hand-rolled a second `useInfiniteQuery` with its own `getNextPageParam`, page flattening and total extraction, duplicating `usePagedOrInfinite`. Replaced; the hook's derivations are identical line for line, so behavior is unchanged.
- The original audit note claimed consolidating here "would complicate the hook for its two main callers" because the modal needs an `IntersectionObserver` scoped to its own scroll container. That was wrong — the hook never owned the observer. `usePagedOrInfinite` returns `{ data, hasMore, loadMore, … }` and a *separate* `useInfiniteSentinel` wires the observer, so the two concerns were already decoupled. The modal keeps its local sentinel (the shared one watches the document viewport with a fixed 800px margin and takes no `root`) and just calls `loadMore`.
- `mode` is pinned to `'infinite'` and `page` is inert, since a modal has no URL state to hang a pagination toggle from. The query key gains the hook's `'__infinite'` suffix, so the first open after deploy refetches rather than reading a stale entry under the old key.

**Listings — one card-picker hook instead of two copies, and the copies had drifted**
- Both Listings flows — the single-card listing builder and the per-slot picker inside a set listing — ran their own two-phase search: find a card by name, then fetch that card's copies and narrow them to what can be listed. The queries were byte-identical and so was most of the post-processing.
- **They had already diverged**, in a way nothing surfaced: the phase-1 grouping used `''` as the fallback display name in one and `'Unknown'` in the other, so a card with no name rendered blank in the set-slot picker and `Unknown` in the single picker. One also carried a `k &&` truthiness guard on a key that `slabDedupeKey` never returns empty — dead code. Unified on `'Unknown'`; guard dropped.
- New `useListingCardPicker` owns both queries, the dedupe-to-one-entry-per-card grouping, the `!is_listed && !is_personal_collection` filter, and the card-show-last ordering. Each caller keeps what's genuinely its own: grade tabs and qty-based FIFO for the single picker, manual per-cert selection for the slot picker.
- The FIFO line in the single picker lost its own `is_card_show` sort — the hook already orders that way and `.filter()` preserves order, so the re-sort was a stable no-op and the last duplicate of that rule.
- Query keys are now shared rather than per-caller. Several set-listing slots searching the same term previously keyed on `['set-slot-search', index, term]` and fetched once per slot; they now hit a single cache entry.

**`apiErrorMessage` adopted at the remaining 39 callsites — and 40 dead lint suppressions fell out**
- The September sweep converted 39 callsites to the shared helper but left 42 behind, so nine files carried both patterns at once (Listings had 8 raw alongside 3 converted, Grading 8 alongside 2). Two conventions inside one file is worse than either one used consistently.
- All 39 remaining `x?.response?.data?.error ?? 'fallback'` expressions now call `apiErrorMessage(x, 'fallback')` across Expenses, Grading, Import, JoinOrg, Listings, Sales, SubReturns, Team and Trades.
- **Why the September sweep missed them.** They typed the handler parameter as `(e: any)` or `catch (err: any)` rather than casting inside the body. `no-explicit-any` does fire on that — but all 40 sites carried an `eslint-disable-next-line` comment to silence it. The rule was never the gap; the suppressions were. With the bodies converted, the `any` annotations became unnecessary (26 `catch` blocks, 13 `onError` handlers — none used the caught value for anything beyond the toast), and removing them turned all 40 disable comments into dead directives that `eslint --fix` then swept.
- Net effect is a precisely symmetric 110-line diff with no behavior change, and the error-handling convention is now uniform across the client.
- Three callsites deliberately untouched: `AgentPanel.tsx` ×2 and `MobileAgent.tsx` read `response.data.data.reply`, which is an agent reply payload rather than an error string. Different shape, different meaning — `apiErrorMessage` would be the wrong tool.

**Cert-ordering comparator consolidated into one shared helper**
- The "sort by cert number ascending" rule was written out twice — [PickListModal.tsx](client/src/components/card-shows/PickListModal.tsx) and [Sales.tsx](client/src/pages/Sales.tsx) — and the two copies had already drifted: identical for 7 lines, differing on the final tiebreak. Both happened to be correct for their own context, but that's the copy-paste-then-diverge pattern that produced the Combined Order FIFO gap, so it gets one home.
- New `compareCertAsc` in [lib/utils.ts](client/src/lib/utils.ts), beside `formatCertNumber`. It handles the shared part — numeric compare so 9 sorts before 10, non-numeric and missing certs to the end — and returns 0 when certs tie so the caller chains its own tiebreak: `rows.sort((a, b) => compareCertAsc(a, b) || myTiebreak(a, b))`.
- The tiebreak stays with the caller because the useful one genuinely differs. The Pick List spans many cards, so it groups stragglers by `card_name`. The Sales picker runs after rows are narrowed to one identity, where every `card_name` already matches and only the cert string can separate two entries. The `|| tiebreak` idiom makes that difference explicit instead of burying it on line 9 of two near-identical blocks.
- **One behavior change, verified by exhaustive pair comparison** (1600 pairs across numeric, zero-padded, empty, null and alphabetic certs): the only divergence is when two certs parse to the *same* number. Previously that returned 0 and left the pair in input order; now it falls through to the tiebreak. Production holds 3 such cert values, each on 2 slabs. Sales is unaffected (identical cert strings compare equal anyway); the Pick List now orders those pairs by card name instead of insertion order, which is deterministic where it previously wasn't.

### Features

**Card-show pricing suggestions rebuilt as two explicit tiers**
- The feature's intent: when adding a card to a show, suggest the price you already put on the same card at the same grade so the table doesn't carry two prices for one thing — and when nothing comparable is on the table, fall back to what that card has actually sold for at past shows. The old query implemented neither tier cleanly. It pooled live and sold stock together with no status filter, and read the stale `card_show_price` left on sold slabs rather than their realized sale price. Because `latest` ranked by `updated_at` and recording a sale bumps that column, **58% of suggestions were won by a slab that was already sold.**
- Now two tiers in [grading.service.ts](server/src/services/grading.service.ts):
  - **Tier 1 `at_show`** — same-identity copies *currently* at a show with a price set (`status NOT IN ('sold','lost_damaged')`). The primary case.
  - **Tier 2 `past_show`** — the sticker those copies carried at an earlier show, read off slabs that have since sold. Consulted only when tier 1 is empty. Filtered to `card_show_price > 0`; zero/blank stickers exist on older rows and a `$0.00` suggestion is worse than none because it reads as real and can be committed straight through.
- **Both tiers read `card_show_price`, never a realized sale price.** The question the feature answers is "what do I tag this at", and a sale price is a different number — it can be haggled down, and for a bulk or combined card-show sale it is a lump sum split proportionally across certs. Measured on production where tier 2 fires and both figures exist, they disagree on **17 of 19** rows, and the sale side is consistently the wrong one to copy: sticker `$275` vs sale `$200`, sticker `$80` vs sale `$75`, sticker `$25` vs sale `$19.87`, and worst, sticker `$65` vs sale `$169.44` from a bulk allocation. Stickers are round numbers you'd actually write on a card; sale prices are not.
- The response now carries `source: 'at_show' | 'past_show' | null`, and the Pick List labels the count accordingly — *"3 at show now"* vs *"19 previously at show"*. The old bare *"N samples"* was ambiguous precisely when it mattered, sitting next to an `@show ×N` chip that counted a different pool.
- **Identity fixed on three axes.** Matching now keys on part number + company + **numeric** grade:
  - `cc.sku` instead of the display name — `card_name_override` varies by import source and casing, so a name match split one card several ways.
  - `sd.grade` instead of `sd.grade_label` — PSA grade `10.0` carries **four** distinct label strings across **5084** slabs (`10`, `10 GEM MINT`, `GEM MINT 10`, `GEM MT`); a label match fragmented a single PSA 10 four ways. 16 `(company, grade)` pairs were affected in total. `grade` is NULL on 1 slab of 6790.
  - `LEGACY` SKUs excluded — that bucket is a catch-all holding genuinely different cards under one part number, so it must never pool prices. 62 card-show sales sat under one.
- Measured on production over 400 pick-list-eligible slabs: **27%** now get a suggestion (88 from tier 1, 19 from tier 2). Tier 1 carries most of the weight, which is the intended shape — the primary job is keeping one card at one price on the table, and the historical fallback is genuinely a fallback.

**Pick List — `@show ×N` chip and Suggested price now agree**
- The chip and the price beneath it used two different definitions of "same card": the chip keyed on `catalog_id` + company + numeric grade, the price on display-name string + company + `grade_label`. Two numbers on one row describing different sets of cards.
- Both now key on part number + company + numeric grade. Moving the chip off `catalog_id` also fixes a blind spot of its own — duplicate catalog rows for one card (import-name variants, and in one case a `Tohoku's` / `Tokohu's` typo pair) have different `catalog_id`s but the same SKU, so the chip previously under-counted them.

**Part numbers — set-code casing drift split one card across two SKUs**
- Set codes are identity, not display text: `m2a`, `M2a`, `M2A` and `m2A` are the same set. But [`generatePartNumber`](server/src/utils/set-codes.ts#L516) embedded the code verbatim, so a code arriving in two casings minted two part numbers for one card — and `idx_card_catalog_sku` is `UNIQUE (user_id, sku)`, so the two never reconciled.
- **Two sources fed the drift.** [catalog.service.ts:279-307](server/src/services/catalog.service.ts#L279) probes TCGdex with five casing variants of the set code and adopts whichever one the API accepted as `matchedSetCode`, which then goes straight into the SKU — a third-party API's URL tolerance was deciding our canonical identity. Separately [AddPartModal.tsx:171](client/src/components/catalog/AddPartModal.tsx#L171) and [Intake.tsx:35](client/src/pages/Intake.tsx#L35) uppercase the code before sending.
- Fixed at the choke point: new `canonicalizeSetCode` resolves any casing to the seed lists' form and is called **inside** `generatePartNumber`, so no caller can mint a non-canonical part number regardless of what it passes in. The TCGdex probe may still try variants to *find* a card; it no longer names it.
- **Suffix letters stay significant.** JP subsets are named that way — `M2` (Inferno X) and `M2a` (Mega Dream), `S12` (Paradigm Trigger) and `S12a` (VSTAR Universe) are different sets and must not collapse. That falls out of keying the map on the full uppercased code (`M2` and `M2A` are different keys). Deliberately an exact map lookup and never `lookupSetCode`, whose substring matching would fold `M2` into `M2a`.
- Registered `25th` and `25th-P` in `JP_SETS`. Both are live user-defined codes absent from the registry (`S8a` covers the official Celebrations set); without entries they'd canonicalize to `25TH` and churn ~20 SKUs, where with them the dominant lowercase form is preserved.
- Dropped the duplicated `generatePartNumber` in [backfill-catalog-skus.ts](server/src/scripts/backfill-catalog-skus.ts) in favor of importing the real one. That copy had already missed the canonicalization, so a backfill run would have re-minted the exact split part numbers it exists to repair — the same copy-paste drift this audit set out to find.

**Catalog — 25th Anniversary Golden Box filed under the promo set code**
- The Golden Box is a distinct product from the 25th Anniversary promos, but its cards sat under `25th-P`. Both products number this card `002`, so a Pokeball (Golden Box) and a Venusaur (promos) both resolved to `PKMN-JP-25th-P-002` — kept apart in production only by a casing accident in the stored SKU, which the canonicalization above removes.
- Registered `25th-G` so they separate by identity rather than luck: `PKMN-JP-25th-G-002` vs `PKMN-JP-25th-P-002`. Aliases ordered so `lookupSetCode`'s longest-first matching routes "25th anniversary golden box" to `25th-G` instead of letting the shorter "25th anniversary" alias swallow it.
- Caught while preparing a merge of the casing-split rows. The two rows looked like a duplicate pair by SKU, but every instance under one was named `Pokeball` and under the other `…002 Venusaur-Ho…` — merging them would have conflated two different cards. Verifying instance names before merging is what surfaced it.

## October 4, 2026

### Fixes

**Listings — grade tabs merged copies from different grading companies**
- The multi-qty cert picker grouped a card's unlisted copies by `grade_label` alone ([Listings.tsx:365](client/src/pages/Listings.tsx#L365)). Two copies of the same card graded by different companies collapse into one tab whenever their label strings match, and the FIFO auto-pick then draws from that merged pool — so building a PSA listing could pull a CGC cert into it, priced as a PSA.
- Keyed on `company + grade_label` instead, matching what the individual-sale picker in [Sales.tsx:663](client/src/pages/Sales.tsx#L663) has always done. A colliding pair now shows as two tabs (`PSA 10`, `CGC 10`) rather than one merged `10`.
- **Dormant at time of fix, not theoretical.** Production check found zero live collisions — no single SKU currently holds two companies at the same label. But 150 of 1469 unsold slabs (10%) carry a bare numeric label (`10`, `9`, `9.5`, `8`) with no company information in it, and 92 of those sit at `10` across PSA, BGS, and CGC. The one existing two-company SKU (`PKMN-JP-SV-P-098`) is safe only because ARS wrote `ARS10+` where PSA wrote `NEAR MINT 7`. One import of a CGC or BGS copy of a card already held in PSA at a bare numeric grade would have triggered it.
- Scoped deliberately. The `is_card_show` sort at [:374](client/src/pages/Listings.tsx#L374) is **not** a competing FIFO definition and was left alone — `Array.prototype.sort` is stable and the server already returns `cert_number asc`, so it reads as "prefer not-at-a-show, then oldest cert," a superset of FIFO. Listings also doesn't need Sales' set-member exclusion, since `availableCopies` already drops anything `is_listed` and every set member is listed by definition. The set-listing slot picker at [:166](client/src/pages/Listings.tsx#L166) is a manual per-cert picker with no auto-select, so it has no bucket to get wrong.

**Bulk sale — multi-qty listings were being treated as set listings and dumped every copy into the cart**
- Clicking a single search result for a card with 3 copies on one eBay listing added all 3 certs at once with a "Added 3 cards from set listing" toast — but the listing is a **multi-qty single listing**, not a set. The Listings page correctly shows it as `MULTI`, not a set.
- The bulk auto-pull gated on `bulkIsEbay && r.listing_url`, then fetched every active listing sharing that URL. Multi-qty copies all share one URL, so they looked identical to a set to that check. The server already computes the right signal — `is_set_listing` is true only when a sibling under the same URL belongs to a **different** card identity — and the individual-sale flow has used it since it shipped ([Sales.tsx:680](client/src/pages/Sales.tsx#L680)). The bulk path just never consulted it.
- Gate is now `bulkIsEbay && r.is_set_listing && r.listing_url`. Genuine set listings still auto-pull every member on one click; multi-qty listings fall through to the normal single-card add, so each click adds exactly one cert (FIFO, per the grouping change below).
- Pre-existing bug, not a regression from the FIFO grouping — but the grouping made it visible, since a collapsed row sets the expectation that one click adds one cert.

**Combined Order search now collapses duplicate certs and offers FIFO, matching the individual-sale picker**
- Searching a card with multiple listed copies (e.g. "scragg" → three identical `SV11W-WHITE FLARE 136 SCRAGGY ART RARE` PSA 10s at $94.49) rendered one row per cert. The seller had to know which cert number to click — but that's precisely the decision FIFO is supposed to make for them, and the individual-sale flow already does it: Phase 1 dedupes to card names, Phase 2 sorts copies by cert ascending and auto-selects the earliest non-set copy. Combined Order skipped both steps and dumped every cert flat.
- Combined Order graded results are now grouped by identity (`card_name` + `company` + `grade_label`). Each group renders a single row whose displayed cert is the **FIFO head** — the lowest cert number not already in the cart. Clicking adds that cert; clicking again advances to the next one, so a buyer who genuinely combined two copies of the same card still works without hunting for cert numbers.
- Row shows a `×N` count chip and an amber `· FIFO` marker on the cert line whenever a group holds more than one available copy, so it's clear the row stands for several certs rather than one. The row disables only once every cert in its group is in the cart (previously it disabled per-cert).
- Scoped to Combined Order deliberately. **Set Listing** auto-pulls every sibling under a listing URL on click, so collapsing there would hide members of the set the user needs to see; **card-show bulk** is a separate workflow with its own picker semantics. Both keep flat per-cert rows — `gradedDisplayRows` falls through to the unmodified `bulkSearchRows` and `groupRemaining` stays empty, so their behavior is byte-identical to before.
- Cert ordering uses a numeric comparator (not string sort), with non-numeric or missing certs falling to the end — same approach as the Card Show Pick List review sort.

## September 30, 2026

### Content

**Set-code seed refresh — 2 JP + 8 EN Mega-era sets**
- [set-codes.ts](server/src/utils/set-codes.ts) had drifted behind the last few releases; imports of newer slabs were falling through to the unlinked-resolution modal because no alias matched.
- **JP** added: `M6` Storm Emeralda, `M6a` 30th Celebration (JP variant tagged `30th celebration jp` alongside the bare name for language-aware matching).
- **EN** added (new Mega Evolution era): `MEG` Mega Evolution, `PEL` Phantasmal Flames, `POR` Perfect Order, `ASC` Ascended Heroes, `CRI` Chaos Rising, `PBL` Pitch Black, `30C` 30th Celebration (EN variant tagged `30th celebration en` + bare name), `DLR` Delta Reign.
- Bare `30th celebration` alias intentionally lives in both `EN_SETS` and `JP_SETS`; `lookupSetCode(language, text)` picks the correct list from the `language` arg, matching the existing pattern (e.g. `forbidden light jp` vs `forbidden light`).

## September 11, 2026

### Fixes

**Card Show Pick List — silent price loss when Found is toggled off**
- User reported after a commit: 13 straggler rows still ticked Found but with empty CS Price fields, despite having entered values before committing. Root cause was in [card-show-picks.ts:151](client/src/lib/card-show-picks.ts#L151) — `updateReviewEntry` intentionally wiped the price whenever a `found: false` patch came through. The rationale was "don't accidentally commit a stale price if the user re-Founds later," but the commit flow already gates on `found && parseCents(price) !== null` so a stale price on an un-Found row is inert. In practice the wipe caused visible data loss when Found got toggled by any means — an accidental double-click on the checkbox, or (before this morning's `slab_ids` fix) an earlier reconciliation flipping state under the user.
- Removed the wipe. Now un-Founding preserves the entered price; re-Founding brings it right back into the input. Commit behavior unchanged because the gate on the mutation side already handles the "found: false + price present" case correctly.

### UX

**Card Show Pick List — Review rows tightened (~30% shorter)**
- Rows still felt too tall on longer pick lists. Consolidated:
  - `p-3` → `px-3 py-2` and outer `space-y-2` → `space-y-1` on the row container. Shaves ~8px per row from padding alone.
  - Cost / Listed / Suggested / Use merged into a **single** meta line under the set·cert·grade line. Previously "Cost $X.XX" and "Suggested $Y.YY · N samples · [Use]" were separate rows — dropping a whole line for every row that had a suggestion (which is most of them).
  - Right column's Found checkbox and CS $ input moved onto one line via `flex items-center gap-3`. Stacked Remove above it, so the right col is now two rows instead of three.
- Net: left column stays three lines (name, meta, cost-with-suggested); right column drops from three lines to two. Rows now consistently land around 62px tall instead of ~90px, so ~50% more rows fit on screen without scrolling.
- Suggested/Use is still inline with the cost line, keeping the "context on the item" placement while collapsing its vertical footprint.

**Card Show Pick List — Review list now sorted by cert number ascending**
- Review rows previously appeared in whatever order the picks landed in localStorage (alphabetical string order of UUIDs, effectively random from the user's perspective). The Add-mode table already defaults to `sort_by=cert_number asc` because low-to-high cert matches how storage boxes are physically ordered — Review needs the same order or the pull sequence doesn't match the box. Sorted `reviewRows` by `Number(cert_number)` ascending; non-numeric or missing cert numbers fall to the end and secondary-sort by card name so any oddballs still group together predictably.

**Card Show Pick List — Review rows compacted via 70/30 grid + red two-click Remove**
- Found + CS Price used to sit on a second line below the card info — at typical pick-list sizes that doubled every row's height for two controls that could easily fit inline. Rebuilt each row as a two-column grid (`col-span-7` / `col-span-3`): card name/set/cert/cost on the left, `Remove` → `Found` → `CS $` stacked at the right edge. Same content, ~40% less vertical space per row, so 2× as many rows fit on screen without scrolling.
- **Remove is now destructive-visible.** Was muted zinc that fired instantly on click — no confirm despite dropping in-progress review state. Now red text (`text-red-400 hover:text-red-300`) by default, and clicking it arms an inline "Confirm remove | Cancel" pair; the drop only happens on the second click. Matches CLAUDE.md's no-`window.confirm` pattern. Armed state is a local `Set<string>` in `ReviewMode`, cleared on confirm or cancel.
- CS Price input narrowed from `max-w-[9rem]` → `w-24` to fit the right column, and now right-aligned + `tabular-nums` so prices line up column-wise across rows — easier to scan for typos.
- Suggested-price and Propagate lines had a `pl-6` that was aligning them to the old left-side checkbox column. Removed — they now sit at the row's left edge under the card info, reading as context on the item itself rather than as annotations on a control that no longer sits there.

### Fixes

**Card Show Pick List — Review mode only showed a fraction of picks when the user's slab inventory exceeded ~100**
- User reported "50 cards selected but cannot review" — the badge said 50 picks, but only 2 rows rendered in Review mode. Root cause: the review query fetched the first page of `/grading/slabs?status=unsold&is_card_show=no` (limit 100) and then filtered client-side to picked IDs. That worked only when *the entire eligible universe* fit in that first page — the moment the user's unsold non-card-show slab count exceeded 100, most pick IDs fell outside the window and silently vanished from Review. Reconciliation then correctly identified them as "no longer eligible" (from the query's point of view) but the user hadn't actually done anything wrong.
- Fixed by adding a bulk-by-ID filter to the slabs list endpoint:
  - **Server** — new `slab_ids` CSV query param on [grading.controller.ts](server/src/controllers/grading.controller.ts) → threaded through [grading.service.ts](server/src/services/grading.service.ts) `listSlabs` as `slabIds?: string[]`. When set, adds `AND ci.id IN (...)` to both the count and the rows query. Empty array behaves like other filters (matches nothing) so a broken caller can't accidentally omit the filter.
  - **Client** — [PickListModal.tsx](client/src/components/card-shows/PickListModal.tsx) review query now sends `slab_ids: pickedIds.join(',')` with `limit: Math.min(Math.max(pickedIds.length, 1), 200)`. Every picked slab that still exists comes back regardless of inventory size. Reconciliation still works — a pick whose slab has since gone to sold/card-show/personal_collection is filtered out by the status/flag clauses and correctly dropped from localStorage with a toast.
- Also bumped the `/grading/card-show-pricing-suggestions` endpoint cap from 25 → 200 (matches the slabs page-limit ceiling). At 50 picks the previous cap would have 400'd the pricing query even after the shape-mismatch fix earlier today — the endpoint scales linearly per slab_id (no combinatorial blowup) so 200 is safe.

**Card Show Pick List — Review mode crashed with "object is not iterable" when there were picks**
- Root cause was a client shape mismatch, not a server bug. The pricing-suggestions query at [PickListModal.tsx:157-162](client/src/components/card-shows/PickListModal.tsx#L157-L162) was unwrapping the axios response with `.then(r => r.data)`, but the endpoint returns `{ data: PricingSuggestion[] }` — so the query cached the wrapper object rather than the array. Then `for (const s of suggestionsQuery.data ?? [])` tried to iterate an object → `Symbol.iterator` error → whole modal blew up in Review mode. Fixed by typing the call as `api.post<{ data: PricingSuggestion[] }>` and unwrapping `.data.data`.

**Card Show Pick List — long card names now wrap instead of truncating**
- Add-mode table (Card column) and Review-mode cards were both using `truncate` on card_name, so long PSA labels ("2023 POKEMON JAPANESE CLK-TRADING CARD GAME CLASSIC BLASTOISE & SUICUNE ex DECK 008 LAPRAS") got cut off mid-word and users couldn't tell what they'd picked. Replaced with `whitespace-normal break-words` on both surfaces. Chips (`eBay`, `@show ×N`) now sit inline via `flex-wrap` + `mt-0.5` so they float to the end of the last wrapped line instead of colliding. Every `<td>` in the row got `align-top` so cert / grade / company / cost / listed line up cleanly with the top of a wrapping name.

**Server error handler — Zod validation failures now return 400, not 500**
- [errorHandler.ts](server/src/middleware/errorHandler.ts) fell through to `console.error` + generic 500 for anything that wasn't an `AppError`. Zod's `ZodError` was landing in that catch-all, so bad request payloads looked like server crashes both in the browser console and in the server logs.
- Added a `ZodError` branch: extract the first issue's `path` and `message`, return `400 { error: "path: message", code: "validation_error" }`. Two payoffs: (a) clients get a real, actionable message they can toast instead of "Internal server error"; (b) any 500 we see going forward is a real bug worth investigating, not schema noise. This unmasks a subtle real 500 that would otherwise have been misdiagnosed for months.

### Fixes

**Listings — per-cert remove now works on the last cert of a multi-qty group**
- The trash icon in the Listings edit modal was gated on `localCerts.length > 1`, which meant the last cert of a persisting **multi-qty listing** couldn't be removed. That's exactly wrong for the shape's whole point: multi-qty listings are supposed to drain down to zero and stay open so you can add certs back later.
- Fix at [Listings.tsx:1352](client/src/pages/Listings.tsx#L1352) — swapped the guard from `localCerts.length > 1` to `effectiveMultiQty` (the per-cert-vs-aggregate multi-qty flag already computed in the same component). Result:
  - **Multi-qty listing** → trash icon on every cert regardless of remaining count. Removing the last one drains the group to 0 but keeps the listing structure alive.
  - **Non-multi-qty (solo) listing** → no per-cert button. The existing End listing action handles the "delete the whole thing" case — nothing to remove per-cert since there's only ever one cert.
- Toast copy corrected. Previously "All listings cancelled" always fired when the group drained to zero, which was wrong for multi-qty. Now:
  - Multi-qty drained to zero → *"Cert removed — listing is now drained"* + **modal stays open** (add more certs)
  - Non-multi-qty solo listing → *"Listing cancelled"* + modal closes
  - Any other single-cert remove → *"Cert removed"*
- Also swept the two `err as any` catches in the same file over to the shared `apiErrorMessage` helper per the new pre-commit lint rule.

### Features

**Mobile Agent — Quick Sale (sale-by-text subagent)**
- New button at the top of the MobileAgent suggestions row opens a two-phase modal ([QuickSaleModal.tsx](client/src/components/mobile/QuickSaleModal.tsx)). Phase 1 is a single input field with placeholder examples ("sold Charizard PSA 10 to John for 200"); phase 2 is a confirm view with a candidate picker and every parsed field editable before commit.
- Server subagent: [parse-sale.service.ts](server/src/services/ai/parse-sale.service.ts) — Haiku 4.5 (`claude-haiku-4-5-20251001`) with cached system prompt. Parses one sentence into `{ card_query, company, grade, cert_number, price, quantity, buyer, platform, sold_at, confidence, notes }`. Defensive JSON cleanup + type-guarded field mapping in case the model slips.
- Endpoint: `POST /sales/quick-parse` ([sales.controller.ts](server/src/controllers/sales.controller.ts)) — takes free text, runs the parser, then executes an inventory search (cert-number preferred, card_query fallback) and returns `{ parsed, candidates }`. Candidate list is refined by grade + company when the parser knows them.
- Confirmation is required by design — nothing writes until the user taps Confirm sale. Phone keyboard's built-in mic button handles voice-to-text (no custom speech recognition).
- Why a subagent instead of a chat-agent tool call: Haiku is ~60× cheaper than the chat agent's Sonnet, and this flow replaces 5–6 conversational turns with a single dictate + confirm — the natural pattern for a booth clerk processing sales in a queue.

**Anomaly review — deterministic data-hygiene checks, surfaced through Action Items**
- New [anomalies.service.ts](server/src/services/anomalies.service.ts) runs six correlated SQL checks over recent sales + inventory:
  - `sold_but_listed` (high) — sold slabs with an active eBay listing still open
  - `cost_outlier` (medium) — raw purchase cost > $10,000, likely a decimal typo
  - `orphan_show_sale` (low) — `platform=card_show` sale without a linked `card_show_id`
  - `personal_sold` (low) — `is_personal_collection=true` slabs that were sold anyway
  - `duplicate_listing` (medium) — same `card_instance_id` with >1 active listing
  - `heavy_loss` (low) — recent sale price < 50% of cost basis (>$5 cost threshold to skip trivia)
- Wired into the existing Action Items aggregator ([action-items.routes.ts](server/src/routes/action-items.routes.ts)) as a second source in parallel with `legacy_variants`. Runs in one `Promise.all`; both readers use the same auth gate.
- Client renderer: new `AnomaliesResolver` in [ActionItems.tsx](client/src/components/dashboard/ActionItems.tsx) — read-only for now (no inline fixers), color-coded severity chip + count strip (`3 high · 5 medium · 12 low`). The pill on the Dashboard picks the count up automatically since it already sums across all sources.
- No AI in this pass — deterministic checks catch the high-signal cases cheaply. The Haiku layer is a follow-up for pattern-shaped anomalies that SQL can't easily express.

### Refactors

**Client-wide lint sweep — 0 errors, 0 warnings from 17E/9W**
- Historical debt from months of unchecked commits: 12 `no-explicit-any` errors (mostly `(err as any)?.response?.data?.error` in mutation handlers), 2 `set-state-in-effect` errors, 1 `react-refresh/only-export-components`, 1 missing-deps warning, plus 8 stale `eslint-disable` directives from lint rules that had since been renamed or removed.
- New shared helper [apiErrorMessage(err, fallback)](client/src/lib/api.ts) — properly typed via `axios.isAxiosError` + `AxiosError<{ error?: string }>`. Falls through to `Error.message` for non-axios throws, then to the caller's fallback string. Adopted at **13 callsites across 9 files** (PickListModal, AddPartModal, VariantCodeSelect, AddSlabForm, SlabDetailModal, CardGameSelect, Grading, Inspection, Intake, InspectionPanel, SubReturns, InventorySummary, QuickSaleModal).
- **New file [use-merged-sets.ts](client/src/components/catalog/use-merged-sets.ts)** — extracted the `useMergedSets` hook + `SetOption` type out of [SetCombobox.tsx](client/src/components/catalog/SetCombobox.tsx) so that file only exports the component. This is required by `react-refresh/only-export-components` — mixing hooks and components in the same module breaks HMR. Two callers (AddPartModal, Intake) updated to import the hook from the new module directly.
- **[use-paged-or-infinite.ts](client/src/lib/use-paged-or-infinite.ts):** the "write ref during render" pattern (`loadMoreRef.current = loadMore`) moved into a no-dep `useEffect`. Same behavior, lint-clean.
- **[PartNumberField.tsx](client/src/components/catalog/PartNumberField.tsx) + [Sales.tsx](client/src/pages/Sales.tsx):** targeted `eslint-disable-next-line` with a comment explaining why for two genuinely-legit exceptions (sync-with-external-state effect reset; mount-only paste listener with inline callback in closure).
- **Zod resolver `as any` in AddCardForm + AddSlabForm** — known react-hook-form ↔ zod type incompatibility. Kept the cast; moved the eslint-disable to the exact line where `any` appears (was stale-positioned above the wrong line before).
- **Intake.tsx `setFStatus(s.val as any)`** — defensive noise from a TS widening quirk that no longer exists. Removed cleanly.
- All 8 stale directives auto-removed via `eslint --fix` at the end.

### Working preferences

**`npm run lint` added to the standard pre-commit gate** ([CLAUDE.md](CLAUDE.md))
- Historically only `git status` + `tsc --noEmit` were being run pre-commit. Lint was ad-hoc. Debt accumulated silently — the 17-error backlog above happened over months of unchecked commits.
- CLAUDE.md now names lint as a commit blocker: 0 errors AND 0 warnings expected; fix new hits in the same commit; use `apiErrorMessage` instead of `(err as any)?.response?.data?.error`; use targeted `eslint-disable-next-line <rule>` with a comment for genuinely-unavoidable exceptions (never file-wide disables).

### UX

**Dashboard — Revenue window default flipped from `Today` to `7D`**
- `Today` set as the initial window ~year ago when daily sales were routine. Sales are lumpier now — most days there are none, so opening the dashboard to an all-zero P/L card wasn't answering the actual question ("how am I doing lately?"). Single-line change in [Dashboard.tsx:663](client/src/pages/Dashboard.tsx#L663): `useState<SalesWindow>('today')` → `useState<SalesWindow>('7d')`. Every downstream tile (P/L, expenses breakdown, 3-donut pie subrow, Sales-by-channel) already keys off `salesWindow`, so the flip cascades automatically. `Today` pill stays clickable — it's just no longer the default.

### Features

**Card Show Inventory — new "Prep Next Show" pick list for staging card-show inventory**
- Replicates the spreadsheet workflow of marking a "Move" column on unsold slabs, filtering by it, and physically pulling those cards before a show. Prior to this, users either had to click Add to Card Show one slab at a time or track picks in an external spreadsheet.
- New button in the Card Show Inventory header ([Overall.tsx](client/src/pages/Overall.tsx) in `cardShowMode`) with a live count badge showing how many cards are queued for the next commit. Badge reads from localStorage, updates instantly via `useSyncExternalStore`. Sits alongside the existing "Add to Card Show" button so both the "one-shot add + price" and "build a pick list over time then commit" flows share the same page context.
- Two-phase modal ([PickListModal.tsx](client/src/components/card-shows/PickListModal.tsx)):
  - **Add mode** — tabular layout mirroring the Card Show Inventory / Graded Overall tables: `Cert · Card · Grade · Company · Cost · Listed`. Sticky header, row-click OR checkbox toggles the pick, picked rows tinted indigo. Same visual vocabulary as the main inventory tables so scanning candidates feels identical to browsing your Graded page. Search scoped to unsold, non-card-show slab inventory (`/grading/slabs?status=unsold&is_card_show=no`). Persists across sessions via localStorage.
  - **Review mode** — the current pick list with a per-row `Found` checkbox and a CS Price input. Price input is disabled until Found is ticked; commit refuses rows without a positive price. Footer shows Ready count and running sticker total.
- **eBay-listed indicator** — small sky-blue `eBay` chip renders inline with the card name in both Add and Review modes when `is_listed=true`. Same visual language as the Sales page Combined Order search. Lets you spot at a glance which picks already have an active listing you might want to end (or price the show sticker against) before bringing them to the booth.
- **Commit** posts to the existing `POST /card-shows/add-inventory` endpoint — no new server code, no new DB migration. Cards get `is_card_show=true`, `card_show_added_at=NOW()`, `card_show_price`, and a card-show location (auto-assigned by `ensureCardShowLocation`, same as the existing Add to Card Show flow). Only Found + Priced rows are committed; not-found rows stay in the pick list for the next session.
- **Stale-pick reconciliation** — on modal open in Review mode, any picked IDs that are no longer eligible (sold since pick, moved to card-show inventory via another flow) are silently dropped from localStorage with an info toast: *"3 picks removed — those cards are no longer eligible."*
- **Clear All** — outlined button in the header, only visible when picks > 0. Two-click destructive gate (arm → confirm) using the inline-confirm pattern from `CLAUDE.md` (no `window.confirm` — the confirm strip shows the count with a red styled button and Cancel affordance).
- **Storage design** — new [card-show-picks.ts](client/src/lib/card-show-picks.ts) util. Two localStorage keys: `reactor:card-show-picks` (array of `card_instance_id`s — the pick list) and `reactor:card-show-review` (map of id → `{ found, price }` — the physical-pull scratchpad). Both keys share one subscription so useSyncExternalStore updates every relevant surface (badge, pick count, modal) on any write. All display data (names, prices, etc.) is derived at render time from a fresh slabs query so nothing goes stale. Deliberately per-browser — matches the "one spreadsheet on one machine" mental model of the original workflow; can be swapped for a DB-backed pick list later if cross-device sync becomes needed.
- **Wider modal + sortable columns** — modal bumped from `max-w-5xl` → `max-w-7xl` so the Card column can breathe. Replaced the ambiguous `max-w-0` + truncate pattern with `table-fixed` + `<colgroup>` so Cert / Grade / Company / Cost / Listed have deterministic widths and the Card column absorbs the leftover space. Cert / Card / Grade / Cost / Listed are all clickable — click once to sort ascending, click again to toggle, click a different header to switch. Sort arrows: `↕` unsorted / `↑` asc / `↓` desc (indigo when active). Server sorts via the existing `sort_by`/`sort_dir` params. Default is `cert_number` ascending — matches how you physically scan a storage box. Company isn't in the server's sort whitelist so it stays plain.
- **Review state persistence** — the Found ticks and CS Price entries in Review mode now also persist to localStorage under `reactor:card-show-review`. Previously they were transient React state, so accidentally clicking the backdrop mid-review would wipe them (picks were always safe; only the Found + Price scratchpad was lost). Now: backdrop / Esc / reload → your progress is intact. Commit clears entries only for committed rows (any not-Found picks keep their state for next session); Clear All picks wipes both keys; single-row Remove drops both.
- **Infinite scroll in Add mode** — swapped `useQuery` for `useInfiniteQuery`. Pages of 50 rows fetch sequentially via the existing `page`/`limit`/`total_pages` API. A 1px sentinel row at the bottom of the tbody is watched by an IntersectionObserver scoped to the scroll container (200px prefetch margin) so the next batch loads before you actually hit the bottom. Visible affordances: `⟳ Loading more…` while a fetch is in flight, and `End of results · N total` when you've seen everything. Sort/search changes invalidate the query key and reset back to page 1 cleanly.
- **Same-identity card-show count** — new `at_show_count` field on the slab payload ([grading.service.ts](server/src/services/grading.service.ts)) via a correlated subquery: counts sibling slabs currently at a card show that match this row's `catalog_id + grade + company` (self excluded, sold/lost excluded). Shown as a small amber `@show ×N` chip inline with the card name in both Add and Review modes, right beside any eBay chip. Tooltip explains: *"N same-identity slab(s) already at a card show."* Lets you avoid over-stocking a card you already have supply of at the booth.
- **Pricing suggestions in Review mode** — reuses the existing `POST /grading/card-show-pricing-suggestions` endpoint that the Add-to-Card-Show modal already relies on. Fires on modal open in Review mode with the current `pickedIds`. Each row now shows `Suggested $X · N samples` inline below the CS Price input, with a small `Use` button that pre-fills the input (only visible when Found is ticked AND the suggestion differs from what's already typed, so it disappears once matched).
- **Propagate price to siblings at show** — new `at_show_sibling_ids: string[]` column added to the slab payload via a second correlated `array_agg` subquery ([grading.service.ts](server/src/services/grading.service.ts)) alongside the existing `at_show_count`. When a row has siblings and a valid entered price, both the Pick List modal (Review mode) and the existing Add-to-Card-Show modal render a per-row amber checkbox: *"Also update N other copies at show to $XX.XX"*. When ticked, the sibling IDs are appended to the `POST /card-shows/add-inventory` payload with the same entered price — the endpoint already handles "existing card-show slab, new price" as a straight update, so no new server route needed. Success toast reports both counts: *"Moved 3 cards to card show inventory · repriced 5 existing."* Graded only — raw skips the affordance since raw prices legitimately vary per copy for conditioning / holo swirl / centering reasons; raw rows are hard-coded to `at_show_sibling_ids: []`, `propagate: false` at selection time and the server subquery only fires against `slab_details` anyway.

## September 9, 2026

### Fixes

**Add Slab / Edit Slab — server errors (e.g. duplicate cert) now surface as toasts instead of silent console failures**
- `POST /api/v1/cards` returns 409 with a specific error message when the submitted `(company, cert_number)` pair is already recorded on another slab (server-side guard at [cards.service.ts:527-542](server/src/services/cards.service.ts#L527-L542)). The client wasn't catching that: [AddSlabForm.tsx](client/src/components/inventory/AddSlabForm.tsx)'s onSubmit had no try/catch, so the axios rejection propagated up unhandled and the failure only showed as a red line in the browser console. Modal stayed open with no explanation — user had to open devtools to know why.
- [SlabDetailModal](client/src/components/inventory/SlabDetailModal.tsx)'s edit path did catch, but with a generic `toast.error('Failed to save')` — the specific server message (which names the exact cert) was thrown away.
- Both call sites now read `err.response?.data?.error` first and toast it verbatim. Falls back to a generic message when the server didn't send one. Success path (toast + form close) is unaffected.

## August 31, 2026

### Fixes

**Sales — Combined Order search results now show eBay listing status and price inline**
- Search result rows in the bulk-sale picker ([Sales.tsx](client/src/pages/Sales.tsx)) always displayed `r.card_show_price` in the right-hand price column, regardless of platform context. For eBay Combined Order, that column showed "No price" for every eBay-listed row because those rows carry `listed_price` (set) and `card_show_price` (null). Only signal that a row was actually listed was the LIST PRICE field populating *after* click-to-add.
- Fix on both the graded row ([Sales.tsx:1793-1802](client/src/pages/Sales.tsx#L1793-L1802)) and raw row ([Sales.tsx:1855-1875](client/src/pages/Sales.tsx#L1855-L1875)) renderers:
  - Price display now branches on `bulkIsEbay`: eBay flow reads `r.listed_price ?? r.card_show_price` (fallback preserves the old value for cross-tagged inventory); Card Show flow keeps `r.card_show_price` alone.
  - Small sky-blue `eBay` chip renders inline with the card name when `bulkIsEbay && r.is_listed`. Chip is hidden entirely in the Card Show flow so it stays contextual — the user only sees the listing badge when it's relevant to the decision they're making.
- The `Already-listed only` default filter (shipped 2026-08-30) is still on by default; this fix is what the user sees when they turn that filter off to browse the wider inventory.

## August 30, 2026

### Fixes

**Stale-alerts (Card Show + eBay) — clock now resets on real activity, not just creation date**
- Both dashboard tiles ("Card Show Inventory Unsold 30+ Days" and "eBay Listings Unsold 30+ Days") were flagging items solely on `card_show_added_at` / `l.listed_at` — a static stamp set once at creation. On [user 8bc4d8bb's account](server/src/services/reports.service.ts), that produced 407 stale card-show entries, most of which were false positives: same-part copies had sold at recent shows, or the user had restocked with more copies since. Same class of bug on eBay: a listing 60 days old was flagged even if a cert from it sold last week or another cert was added to the same URL yesterday.
- Fix in [reports.service.ts](server/src/services/reports.service.ts) and mirrored in [alert-overrides.service.ts](server/src/services/alert-overrides.service.ts) (which powers the full-page `/alerts` view). Two shared `sql\`\`` fragments (`EBAY_LAST_ACTIVITY_SQL`, `CARD_SHOW_LAST_ACTIVITY_SQL`) compute `last_activity = GREATEST(created_at, ...activity signals...)` and drive both the WHERE cutoff and the `days_held`/`days_listed` display value. Postgres `GREATEST` ignores NULLs so absent signals fall through to the base timestamp.
- **Card Show activity signals**: (a) `MAX(sales.sold_at)` for any card-show sale of the same catalog part (`catalog_id`), (b) `MAX(card_show_added_at)` across any same-part copy currently in card-show inventory (covers user restocking). Unlinked rows (`catalog_id IS NULL`) fall through to `card_show_added_at` alone — activity signals are catalog-scoped.
- **eBay activity signals**: (a) `MAX(sales.sold_at) WHERE listing_id = l.id` — direct sale from this listing, (b) `MAX(sib.listed_at)` for sibling listings sharing the same `ebay_listing_url` — covers set/grouped listings where "adding more certs" appears as new listings under the same URL, not a mutation of the existing row.
- Prod impact verified before push (both users with stale inventory queried directly): Card Show 30d dropped from 407→270 for the primary affected user (**-137 false positives**). eBay 30d dropped 174→173 (-1) — the smaller delta reflects real staleness on most listings, which is the intended outcome. No schema change; pure query rewrite. Correlated subqueries add ~3× per-row overhead but should stay under load given existing indexes on `sales(card_instance_id)`, `sales(listing_id)`, and `listings(ebay_listing_url)`.
- Kysely note: `.where(sql\`...\`)` and `.orderBy(sql\`...\`)` needed `as any` casts (Kysely's typed API rejects raw `sql\`\`` fragments at those slots — a known edge case, documented in CLAUDE.md).

### Features

**Card catalog — 5th SKU segment for variants (First Edition, Alt Art, etc.)**
- One Piece and other Bandai games reuse the same `card_number` across alt-art printings, so a base card and its alt art both computed to the same SKU (`OP-EN-17-110`) and imports silently merged them onto the same catalog row. Same problem for Pokemon First Edition vs Unlimited — different value, same 4-segment SKU. Fixed by adding an optional 5th SKU segment sourced from a curated enum: `OP-EN-17-110-ALT` for the alt art, `PKMN-EN-BASE-004-1ED` for First Edition. Unlimited is implied by omission — no tail, SKU stays 4-segment. Only variant-bearing rows produce 5-segment SKUs.
- New table [card_game_variants](server/src/db/migrations/064_card_game_variants.sql) — `(game, code, name, description, sort_order)` PK on `(game, code)`, global (no `user_id`). Seeded with 5 Pokemon codes (`1ED`, `SHDW`, `RH`, `GS`, `NRS`) and 4 One Piece codes (`ALT`, `MNG`, `PLL`, `SEC`). Any authenticated user can add codes for any game via `POST /card-games/:game/variants` — the "+ Add code" affordance in the dropdown handles the ~15-line form, uppercases + strips to `[A-Z0-9]{1,6}`, 409s on dupe. Codes are shared across users to prevent `ALT`/`ALTART`/`AA` drift. No DELETE endpoint — orphaning a code that's in use would corrupt catalog rows; typos are harmless (just don't pick them again).
- Server SKU threading: [generatePartNumber](server/src/utils/set-codes.ts#L502) now takes an optional `variantCode` and appends `-{CODE}` when set. Same threading through [generateSku](server/src/services/catalog.service.ts#L90), [createCatalogCard](server/src/services/catalog.service.ts#L488), [updateCatalogCard](server/src/services/catalog.service.ts#L820), [linkUnlinkedByCardName](server/src/services/catalog.service.ts#L747), and [findOrCreateCatalogCard](server/src/services/catalog.service.ts#L357). `updateCatalogCard` also now regens the SKU when `variant` changes, not just `card_number`/`game` — previously switching a part from base to First Edition via EditPartModal silently left the SKU tail wrong. [searchCatalog](server/src/services/catalog.service.ts#L575) now returns `variant` and `game` so pickers can render the chip inline.
- Client: new [VariantCodeSelect](client/src/components/catalog/VariantCodeSelect.tsx) — a `<select>` populated from `GET /card-games/:game/variants`, with a three-state value (`string` = code, `null` = explicit "None (Unlimited implied)", `undefined` = unpicked → renders as a disabled placeholder). Includes the inline "+ Add code" form. Wired into [AddPartModal](client/src/components/catalog/AddPartModal.tsx) and the EditPartModal in [InventorySummary.tsx](client/src/pages/InventorySummary.tsx). `autoSku` on the client mirrors the server: appends `-{CODE}` when a code is picked.
- Client: new [VariantChip](client/src/components/catalog/VariantChip.tsx) — small pill that renders enum codes as styled indigo pills and legacy prose ("Alt Art", "Reverse Holo") as muted grey italic pills. Rendered inline in the Inventory Summary table rows next to card_name, in Reassign Modal + Reassign Part Modal search results, and in the [PartNumberField](client/src/components/catalog/PartNumberField.tsx) dropdown so base vs alt-art is visible when picking a target.
- No FK or CHECK constraint yet — deliberately deferred so grandfathered prose values on existing rows don't fail validation. Prod migration is additive-only: table + seed + one new `catalog_notes TEXT NULL` column. Constraints will be added in a follow-up migration using `NOT VALID` so legacy rows are grandfathered while new inserts/updates enforce.

**Dashboard — Action Items pill (generic one-time-chores surface)**
- New amber pill in the [Dashboard Alerts header](client/src/pages/Dashboard.tsx#L517-L525) that only appears when there are ≥1 pending one-time chores — hidden entirely otherwise so users with nothing to do see zero visual weight. Click opens a modal listing categorized items with per-source resolver UIs. Distinct from the perpetual Alerts (Order More, Grade More, Stale eBay) because those are ongoing operational state; Action Items are transient migrations/cleanup tasks that eventually go away.
- Backend aggregator: [GET /action-items](server/src/routes/action-items.routes.ts) with one source today (`legacy_variants` — catalog rows whose `variant` is set but doesn't match any known code in `card_game_variants`). Future migrations plug in as new sources by adding a query function; no schema change, no dashboard slot to reserve. Retire a chore by deleting its source function — the pill goes silent for everyone naturally.
- Legacy variant resolver: batch per-row `VariantCodeSelect` dropdowns with a preview line under each showing the resulting SKU (`→ PKMN-EN-BASE1-004` `-1ED`, with the `-1ED` tail highlighted in green). "None" is a real selectable choice; the untouched state renders a disabled `— Pick a code —` placeholder so the user can distinguish "haven't picked yet" from "explicitly cleared". Save button counts only rows the user actively touched; pill count decrements in real time as fixes save.

**Sales — Combined eBay Order search defaults to already-listed inventory**
- When splitting a buyer's combined-shipping eBay order, the bulk-sale picker previously surfaced all eBay-listed AND unlisted inventory — but the vast majority of the time a Combined Order is exactly the union of pre-existing listings the buyer added to cart. Unlisted cards showing up in the search was noise.
- New `bulkListedOnly` state defaults to `true` for Combined Order mode ([Sales.tsx:225-230](client/src/pages/Sales.tsx#L225-L230)), threaded into both graded (`/grading/slabs`) and raw (`/cards`) bulk-search queries as `is_listed=yes`. A checkbox in the search UI (Combined-Order-only, doesn't render for Set Listing or Card Show flows) lets the user widen the search when needed.
- Server: `/cards` (raw) endpoint gained `is_listed` filter support — [cards.controller.ts:26](server/src/controllers/cards.controller.ts#L26), [cards.service.ts:44-48](server/src/services/cards.service.ts#L44-L48), [cards.service.ts:150-165](server/src/services/cards.service.ts#L150-L165). `/grading/slabs` (graded) already supported it.

## August 26, 2026

### Refactors

**Expenses — `link` column renamed to `notes` across the whole stack**
- Follow-through on the earlier column-header rename: the DB column, server types, controller/service, exports, AI receipt parser, CSV import mapping, and every client reference now all say `notes`. The visible column had been renamed already; the schema/type/wire-format underneath still said `link` and would have confused any future dev.
- Migration [063_rename_expenses_link_to_notes.sql](server/src/db/migrations/063_rename_expenses_link_to_notes.sql): single `ALTER TABLE expenses RENAME COLUMN link TO notes`. Nothing else changes on the DB side (still TEXT, still nullable).
- CSV importer accepts both `notes` (new) and `link` (legacy) header names in [import.service.ts](server/src/services/import/import.service.ts) so old CSV templates keep working without user action.
- AI receipt parser dropped its dead `link: null` field from [ParsedExpenseData](server/src/services/ai/receipts.service.ts) — it was never populated by the model and never consumed by the client. The parser's separate `notes` field (parse-quality caveats) is unrelated to the expense's `notes` column and now carries a comment saying so.
- Prod DB will need `063` applied on next deploy.

### Fixes

**Expenses — Link field no longer rejects legitimate stored values on edit**
- User reported form validation flagged the `Link` field when editing an existing expense. Root cause was two overlapping strict validators for the same optional field:
  - Client-side `<input type="url">` — HTML5 browser validation. Rejects values missing an `https://` prefix (e.g. `google.com`) or containing non-standard schemes.
  - Server-side `z.string().url()` — same strictness.
  - If either older imports OR the AI receipt scanner ever populated `link` with anything less than a full URL, the row loaded fine but couldn't be re-saved without editing the field.
- Fix on both sides:
  - Client: [Expenses.tsx](client/src/pages/Expenses.tsx) Link input switched from `type="url"` to `type="text"` — server retains the final say on what's acceptable.
  - Server: [expenses.controller.ts:44-54](server/src/controllers/expenses.controller.ts#L44-L54) relaxed `link` schema from `.url()` to `.string().max(2048).optional().or(z.literal(''))`. Free-form string with a length cap; the frontend renders it as a clickable link when it starts with `http(s)://` and as plain text otherwise.

### Features

**Expenses — form now explicitly marks which fields are required**
- Five required: `Date`, `Type`, `Description`, `Amount`, `Currency` — each label gets a red asterisk plus the input carries `required` so browser validation catches empty submits.
- Two optional: `Link`, `Order #` — each label gets a small `(optional)` suffix in dimmed text.
- Explicit client-side validation added for date/type/currency (previously only description + amount were checked in-JS). Server treats the same fields as required so client + server agree.
- [Input](client/src/components/ui/Input.tsx) and [Select](client/src/components/ui/Select.tsx) label prop widened from `string` → `ReactNode` so JSX like `<>Date <span className="text-red-500">*</span></>` can be passed inline.

**Dashboard — Revenue card gains an "Expenses by category" subrow that shares the window filter**
- User asked whether expenses factor into P&L. They do — `Expenses` and `Net Profit (After Exp)` tiles have been in the Revenue card the whole time — but the breakdown wasn't visible, so "did I overspend on grading this month?" wasn't answerable at a glance.
- Server: [expensesQuery](server/src/controllers/reports.controller.ts#L202-L226) rewritten to `SELECT type, SUM(amount) ... GROUP BY type` per window, returning `{ total, byType }`. Each window snapshot (`today`, `last_7_days`, `last_30_days`, `last_60_days`, `last_90_days`, `this_year`, `lifetime`) now carries `expenses_by_type: Record<string, number>` alongside `total_expenses`.
- Client: new subrow inside the same Card so it inherits the window tabs (Today / 7D / 30D / … / Lifetime) — flip the window, total AND breakdown update together.
- **Seven display buckets, rendered as a 7-column grid that mirrors the P/L row above it** — Travel · Card Show · Meals · Operational Costs · Supplies · Grading · Other. Same `lg:divide-x` column separators and same `text-xl` numeric weight as the main P/L tiles so the two rows read as siblings, not parent/child. All seven always show (including $0) so windows compare visually.
- Bucket mapping: `Operational Costs` sums Shipping / subscription fees / anything tagged Operational; `Supplies` was split out from Operational because the user tracks physical supplies (sleeves, toploaders, boxes, security fees) separately; `Grading` is its own bucket (big enough spend to warrant visibility); `Meals` folds legacy `Food` rows for consistency across historical windows. The DB `expenses.type` column stays free-form — the bucketing is display-only, applied client-side.

**Dashboard — Revenue card gains a 3-donut pie subrow above the P/L tiles**
- P/L Breakdown (Cost · Expenses · Net Profit), Sales by Channel (eBay · Card Shows · Other, by gross), and Expenses Breakdown (all 7 buckets from the row below). All three donuts respect the same window filter as the rest of the Revenue card.
- Values are drawn inside each slice — no hover required to read the numbers. Slices under 4% are label-skipped to avoid overlap; every slice's name + percentage appears in a right-hand legend.
- Zero-value slices are filtered out per pie so quiet windows still render clean donuts.

**Dashboard — Alerts split out to a dedicated tab (was previously the tail of Overview)**
- The five Alerts boxes (Order More · Grade More · Needs Grading Submission · eBay Listings 30+ Days · Card Show Inventory 30+ Days) used to live below Pipeline on the Overview tab, forcing a scroll and squeezing the main dashboard into ~⅓ of the viewport.
- Now they're a 4th tab: Overview · Graded · Raw Cards · **Alerts**. The Overview stats row breathes; the Alerts view gets the whole viewport when the user wants to work through the pile.

**Dashboard — Overview row order + Inventory/Pipeline merge**
- New order: **Revenue → Sales by channel → Inventory (with Pipeline as a subrow inside the same card)**. Prior order had Inventory before Sales-by-channel and Pipeline as its own card row.
- Inventory + Pipeline live in one Card now, separated by the same `border-t` divider used for other subrows. Pipeline values drop to `text-sm font-semibold` so the numeric hierarchy reads Inventory-primary, Pipeline-subordinate.

## August 22, 2026

### Features

**Card Show bulk sale — enter Final Total to back-solve the discount, not just the other way around**
- Only lever on the review step was `Discount % (all)` — user had to compute the percentage themselves for a "gimme the pile for $900" negotiation ($1030 sticker → 12.624%). Cumbersome and easy to fat-finger.
- Added a mirrored `Final Total ($)` input in [client/src/pages/Sales.tsx](client/src/pages/Sales.tsx). Editing either input recomputes the OTHER + every per-card final via the same multiplier. Type $900 → discount auto-fills 12.624%, per-card finals recompute proportionally. Type 15% → total recomputes to $875.50. Either mental model works.
- Both inputs are separate controlled state (`bulkDiscount`, `bulkFinalTotal`) so decimals in progress (`900.` before typing `50`) don't get stripped by the parseDollars round-trip a purely-derived value would suffer. Both reset alongside the cart on Back / mode-switch buttons.

### Fixes

**Agent — image quality regression on multi-card scenes: keep quality, drop resolution instead**
- User reported: mobile agent used to reliably read PSA cert numbers off a card-show display case photo (many small labels, tiny 8-digit certs) and now can't. Bisected to commit `3906811` (May 9), which capped image uploads at `3200×3200 @ q=92 → q=88 → q=82 → q=75` to fit under Anthropic's 5MB raw-image limit. That commit fixed a real problem (uploads > 5MB got rejected outright) but the iteration order — drop QUALITY progressively while keeping resolution — is exactly backwards for OCR: cert digits mush together long before pixels do.
- Fix in [server/src/controllers/agent.controller.ts](server/src/controllers/agent.controller.ts): pipeline now holds `q=92` throughout and walks a resize ladder instead — try native resolution first, then `4000/3400/3000/2600` caps as fallback. For a common single-card photo the image encodes at source resolution; for a dense display-case scene the fallback shrinks the frame while keeping every remaining pixel at high quality. Prior comment in the codebase (`8b46fcf`, "single-pass resize, Sonnet for vision") said explicitly that "the 2400/92 pipeline was destroying" PSA-label text — this restores that regime with a graceful fallback for oversize inputs instead of clobbering quality on every large image.
- Log line now includes `cap=native|4000|…` so future regressions in this pipeline are visible from the server log without reproducing.

**Agent — new behavior rule for card-show display-case + tally-note scenario**
- When the user uploads a photo of a display case with a handwritten note like `$50 × 18 = $900, $65 × 2 = $130 → $900`, the correct action is to trust the note's tallies and record 20 sales. The agent was instead running `list_inventory(is_card_show=true)`, finding fewer PSA-10 candidates than the note implied (because many slabs weren't tagged as show-attending in inventory), and enumerating 40+ candidate certs asking the user to pick — the opposite of "just record the sale."
- Fix in [server/src/services/agent.service.ts](server/src/services/agent.service.ts) `BEHAVIOR RULES` #12: explicit rule for the display-case + tally scenario. Cert numbers visible on physical slabs are the primary matching signal; is_card_show is a hint, not a filter; if the count doesn't line up, surface a specific reconciliation question (`"tally says 18 × $50 but I only see 4 in your card-show inventory — sell across all PSA 10 eeveelutions?"`) rather than dumping the candidate list on the user.
- The rule is scoped narrowly to this one scenario; existing "never guess IDs / condition / price" guards remain in force for one-off sales.

## August 21, 2026

### Fixes

**Dashboard — Grade Distribution labels no longer duplicate the numeric grade**
- Follow-up to the half-grade split above. With separate buckets now rendering, labels came out as `5 EXCELLENT 5`, `10 GEM MINT 10`, etc. — grade appearing on both ends.
- Root cause in [client/src/pages/Dashboard.tsx:1221-1222](client/src/pages/Dashboard.tsx#L1221-L1222): `gradeDisplayName` prepended `fmtGrade(grade)` when the label didn't start with a digit. Predates the `normalizeGradeLabel` unification — the canonical labels already end with the numeric grade for every supported company (`"EXCELLENT 5"`, `"GEM MINT 10"`, `"ARS10"`), so the prepend just doubled it.
- Fix: drop the prepend, use the server-provided label verbatim. Fallback path (no label at all) still returns just the numeric grade, which is fine to display on its own.

**Dashboard — Grade Distribution no longer merges half-grades into their base grade's bucket**
- User reported: chart showed `7.5 NEAR MINT` (16) and `8.5 NEAR MINT-MINT` (82) with no separate `7 NEAR MINT` or `8 NEAR MINT-MINT` rows — half-grades and their base grades were bucketing together, and the merged row was labeled with the higher grade.
- Root cause in [server/src/services/reports.service.ts:270-291](server/src/services/reports.service.ts#L270-L291): the query CASE-normalized `sd.grade_label` via `ILIKE` prefixes then `GROUP BY grade_label`. Two grades whose STORED labels shared a prefix (e.g. PSA 7 stored as `"NEAR MINT"` and PSA 7.5 stored as `"NEAR MINT+"`) both matched the `near%mint%` branch → merged into a single `NEAR MINT` bucket, with `MAX(sd.grade)` displaying `7.5` on the merged row. Same collision path on `NEAR MINT-MINT` for grades 8 and 8.5.
- Fix: query now groups by `(sd.grade, sd.company)` — numeric grade is authoritative, so grades 7 and 7.5 (and 8 vs 8.5) always sit in separate buckets. Canonical label per `(company, grade)` comes from `normalizeGradeLabel()` in application code — the same helper the AI scanner already uses, so display stays consistent regardless of how a specific slab's label was stored.
- Net: chart now shows one bar per numeric grade the user actually owns. `7 NEAR MINT` and `7.5 NM+` are distinct rows in both the chart and the table beneath it.

### Features

**Card show — Add to Card Show modal shows Total Cost + suggested CS price**
- Add-to-Card-Show flow was pricing blind: the modal's price step let you type an asking price with no context. If you'd already priced a PSA 9 Ralts at $45 last week, the next PSA 9 Ralts you added started from an empty input — inconsistent pricing across the show, mental overhead every time.
- **New endpoint [POST /grading/card-show-pricing-suggestions](server/src/routes/grading.routes.ts#L11)** — takes up to 25 slab IDs, returns per-slab `{ total_cost_cents, suggested_price_cents, sample_count }`. Suggested price is the **most recent `card_show_price` from other slabs of the same `(card_name, grade_label, company)` currently in card-show inventory**, excluding the slab being priced. Pure card-show scope — doesn't reach into eBay listings or sold history. If you haven't shown that card+grade before, `suggested_price_cents` is null and the UI shows nothing.
- **Total Cost column** on the price step in [AddToCardShowModal](client/src/components/inventory/AddToCardShowModal.tsx) — sums `purchase_cost + grading_cost + additional_cost` for graded, just `purchase_cost` for raw. Now you see cost basis right next to the asking price you're setting.
- **Suggested price line** sits under the CS Price input on graded rows. Clickable to apply if the input differs from the suggestion; passive text if they already match. Includes `· N samples` so a "based on 1 slab" hint looks visually different from "based on 8 slabs."
- **Autofill on empty** — if the CS Price input is empty when the pricing fetch lands (typically for cards without an active eBay listing to inherit from), it auto-populates with the suggestion. If you had already typed something, or the card had a live eBay listing whose price prefilled the field, autofill respects that and only surfaces the suggestion as a click-to-apply option.
- Fetch fires exactly once per selected slab per session (`pricing_fetched` guard), including on failure — no infinite retry loop when the server 500s or a slab has no samples. Raw cards get flagged `pricing_fetched: true` at select time since the endpoint only covers graded identities.

## August 18, 2026

### Features

**AI — Vision-subagent feedback loop and curated pattern library**
- Baseline: the vision subagent (`extractCardInfoFromImage`) was stateless — every session started with the same static system prompt (schema + set-code reference). No memory of past corrections; no way to "teach" it that a specific label pattern keeps getting misread.
- New end-to-end pipeline:
  1. **[server/src/db/migrations/062_ai_extraction_corrections.sql](server/src/db/migrations/062_ai_extraction_corrections.sql)** — new table `ai_extraction_corrections` stores every (model_output, final_output, fields_changed, image_hash) tuple. Indexed by `(source, reviewed, created_at DESC)` and GIN on the `fields_changed` array so the curation queries stay cheap. `AiExtractionCorrectionsTable` typed in [server/src/types/db.ts](server/src/types/db.ts).
  2. **[server/src/services/ai/corrections.service.ts](server/src/services/ai/corrections.service.ts) + [.diff.ts](server/src/services/ai/corrections.diff.ts)** — `recordCorrection` diffs the two JSON payloads at the top-level, drops no-op saves (identical model/final = nothing to record), computes `fields_changed`, hashes the image bytes via SHA-256 if provided. Diff helper is split into its own module so the Vitest suite can exercise it without loading the DB config (which would trip env validation).
  3. **[POST /agent/corrections](server/src/routes/agent.routes.ts)** — Zod-validated body accepts `{ source, model_output, final_output, model?, image_hash? }` from any subagent shape. Returns 200 with `{ recorded: bool, id, fields_changed }` — fire-and-forget from the client.
  4. **Client wiring** — [AddCardForm](client/src/components/inventory/AddCardForm.tsx) and [AddSlabForm](client/src/components/inventory/AddSlabForm.tsx) each capture a snapshot of what Auto-fill applied. On save, if the final form values differ from the snapshot, the correction posts in the background. AddSlabForm captures grade fields too (company, grade, grade_label, cert_number) so slab-specific misses (grade OCR errors, cert typos) also feed the library.
  5. **Curated library files** — `vision.rules.md` and `vision.examples.md` live next to `vision.service.ts`. Read once at module import via `fs.readFileSync`, stripped of maintainer-only header content, and appended to the system prompt. Because the read is at import time (not per-request), each entry sits inside the ephemeral prompt cache — zero incremental token cost after the first call in a 5-minute window.
  6. **Seed rules** shipped in `vision.rules.md` from the Aug 2026 audit: preserve set-code case (`SV8a` not `SV8A`), don't strip Trainer Gallery / Galarian Gallery prefixes (`TG05`/`GG17`), cert numbers are digits-only (never letter O), `language` describes the printed card not the output text, don't collapse `ZH-TW`/`KR` to `EN`, ARS labels are grade-inclusive. Every rule includes a `_Why:_` line pointing at the concrete correction pattern that motivated it — future maintainers can decide to drop or reword based on whether the pattern is still firing.
  7. **[server/src/scripts/curate-vision-corrections.ts](server/src/scripts/curate-vision-corrections.ts)** — reads recent unreviewed corrections, computes recency-weighted per-field frequency (linear falloff over the window; recent misses count more than 4-week-old ones), clusters by `model_value → final_value` transformation, prints a markdown report to stdout. Human reviews, decides which patterns get promoted to `vision.rules.md` (declarative fixes) or `vision.examples.md` (concrete examples that don't compress into a rule). Script never modifies the library files — the LLM-generated → LLM-consumed loop always breaks at a human.
  7b. **[.github/workflows/curate-vision-corrections.yml](.github/workflows/curate-vision-corrections.yml)** — weekly GitHub Actions cron (Monday 8am PST) runs the curation script against prod and opens a `vision-curation`-labeled issue with the report as the body. Skips issue creation when count=0 (quiet weeks stay quiet). Manual dispatch enabled with configurable `days` and `source` inputs for on-demand runs. Requires a `CURATION_DATABASE_URL` repo secret pointing at the Railway DB. Idempotent label bootstrap so the workflow self-configures on first run.
  8. **Tests** — 8 new in `corrections.diff.test.ts` covering the deterministic ordering, null/undefined/empty-string equivalence, nested-object deep equality, add/remove/change semantics, and guard rails for non-object inputs. Suite is now **88 passing** (5 files: vision 26, tz 31, receipts 10, return-matching 13, corrections 8).
- Prod migration (`062`) applies automatically on next Railway deploy. Corrections will begin accumulating on save-with-edits; when there's enough data, run the curation script to see what to promote.

### Fixes

**Non-Pokémon catalog cards were second-class citizens — full audit + fixes across search, autofill, reassign, SKU generation, and agent tool handlers**
- Kicked off by user pasting `"2025 One Piece Japanese EB03-Extra Booster -One Piece Heroines…"` into Add Card with the default (Pokémon) game selected. Auto-fill filled everything correctly EXCEPT Card Game (stayed on Pokémon). Then trying to search the Part # picker for `uta` returned "No matches". Then trying to search for the exact existing part `OP-JP-EB3-D0NUTA` also returned nothing. Then trying to reassign the mis-tagged cards to One Piece did nothing visible — SKU stayed on `PKMN-JP-…`. Every step had its own hardcoded-Pokémon leak.
- Audit found seven separate bugs, all rooted in "Reactor started as Pokémon-only":
  1. **[searchCatalog](server/src/services/catalog.service.ts#L594-L628)** hardcoded `AND game = 'pokemon'` in both the main query and its retry. Every non-Pokémon catalog row was invisible to the Part # picker, InventorySummary search, ReorderThresholds search, and Intake search. Removed — the picker now surfaces all catalog rows the user owns.
  2. **[lookupCardInfo](server/src/services/agent.service.ts#L167)** scoped the catalog fast-path by `game = <caller's game>` and defaulted the caller to Pokémon. Cross-game text pastes silently fell through to the AI (which was itself Pokémon-biased). Now retries without the game filter when the scoped search returns zero. Same relevance ranking on both queries so the retry doesn't shuffle top matches.
  3. **[enrichWithSku](server/src/services/agent.service.ts#L272)** found the right catalog row via cross-game card_name+card_number fallback and returned the correct SKU, but left the suggestion's `game` field as the AI's hardcoded `'pokemon'`. Now selects `game` on all three catalog lookups (sku exact, card_name+card_number, card_name+set_name) and propagates the matched row's `game` back to the client.
  4. **[updateCatalogCard](server/src/services/catalog.service.ts#L813-L830)** regenerated the SKU only when `card_number` changed, and always with the default `PKMN` prefix. Reassigning a catalog row from Pokémon → One Piece silently left the stored SKU on `PKMN-JP-OP07-500` — which is why the user saw the mis-prefixed SKUs persist after their reassign. Now regens on `game` OR `card_number` change and pulls the prefix from `getGamePrefix(newGame)` (looks up the abbreviation from `card_games`).
  5. **[createCatalogCard](server/src/services/catalog.service.ts#L502)** auto-generated the SKU without passing a `gamePrefix`, so any new non-Pokémon row got a PKMN-prefixed SKU on insert. Now resolves the game's abbreviation via `getGamePrefix`.
  6. **[linkUnlinkedByCardName](server/src/services/catalog.service.ts#L744)** — same PKMN default when linking unlinked card_instances to a fresh catalog row. Fixed the same way.
  7. **[Client autofill](client/src/components/inventory/AddCardForm.tsx#L75)** hardcoded `game: 'pokemon'` in the request and never applied the returned `game` to the form. Now passes the form's current `card_game` to the endpoint and applies `s.game` back via `setValue('card_game', s.game)` when it differs.
- Also fixed the two agent tool handlers ([add_card_to_purchase](server/src/services/agent.service.ts#L1108), [add_graded_card](server/src/services/agent.service.ts#L1176)): both hardcoded `card_game: 'pokemon'` when creating cards through chat. Now derive from the enriched catalog match (or fetch the catalog row's game directly when the agent supplied `catalog_id`). A One Piece card added via the AI chat now correctly lands under `card_game='one_piece'`.
- Left intentionally: two remaining `game = 'pokemon'` filters in `catalog.service.ts` (lines 235, 368) query the `card_catalog_seed` table — TCGdex-sourced, Pokémon-only by design. The `PKMN` default in `generatePartNumber` also stays as the unknown-game fallback.
- Net: every user-facing search (Part# picker, InventorySummary, ReorderThresholds, Intake), Auto-fill, catalog reassign (via SKU regen), and agent-created card path now correctly handles non-Pokémon games. The 500-year-old `PKMN-JP-OP07-500` display bug the user hit gets fixed on the next `updateCatalogCard` — either through the Edit Card modal (`game` field change now triggers SKU regen) or by hitting the reassign endpoint (targets a One Piece catalog row that's now findable in search).

**Catalog — Backfill script for legacy PKMN-prefixed SKUs on non-Pokémon rows (ran against prod)**
- The catalog fix above stops new writes from getting the wrong prefix, but leaves existing rows in place. A user who already has 500 One Piece parts stored as `PKMN-JP-OP07-…` would otherwise have to touch each catalog row through the Edit modal (or wait for each to be re-imported) before its SKU updated. Not viable for larger inventories.
- New one-shot: [server/src/scripts/backfill-catalog-skus.ts](server/src/scripts/backfill-catalog-skus.ts). Reads every `card_catalog` row that has both `set_code` and `card_number`, and — **only when the row's stored SKU prefix differs from the game's abbreviation in `card_games`** — swaps the prefix in place. Preserves the rest of the SKU verbatim: case, zero-padding, sub-set prefixes (`TG`/`GG`), dot-separated numbers, non-JP/EN language codes. The first draft of the script used `generatePartNumber` end-to-end, which surfaced 241 candidates — most were incidental normalizations (`SV8A → SV8a`, `29 → 029`, `SWSH11-TG05 → SWSH11-005`) that would have destroyed meaningful data. Narrowing the rewrite to just the game-prefix segment cut the list to 14 clean fixes and eliminated the risk of collateral damage.
- Also skips rows whose game has no `abbreviation` in `card_games` (would fall back to `PKMN`) — no authoritative prefix to rewrite TO, so we leave those alone rather than converting a genuine `OTHE-` SKU to `PKMN-`.
- **Dry-run by default**; pass `--apply` to write. Applies inside a single transaction with per-row conflict-check (the `(user_id, sku)` uniqueness constraint would otherwise 23505 the whole statement if two rows collide on the recomputed value). Rows whose target SKU already exists on the same user get skipped and reported for manual merge instead of blocking the whole run. Idempotent — safe to re-run.
- **Prod result (2026-08-17 apply run)**: 14 candidates, 8 applied (`PKMN → WEIS × 5`, `PKMN → OP × 2`, `PKMN → UA × 1`), 6 skipped due to `(user_id, sku)` conflict on the target — the user already has WEIS-prefixed dupes of six Weiss Schwarz cards (`BNJ-T09`, `GL-062`, `HOL-004`, `SAO-053`, `SAO-026`, `HOL-076`) from a separate import. Those need a manual merge (delete the PKMN dupe, keep the WEIS row) before the backfill can complete them.
- Prod invocation (from repo root):
  ```
  DATABASE_URL=$(railway variables --kv 2>/dev/null | grep DATABASE_PUBLIC_URL | head -1 | cut -d= -f2-) \
    npx tsx server/src/scripts/backfill-catalog-skus.ts --apply
  ```

**Combined Order — bulk graded/raw search now surfaces solo listings (was silently hiding everything not in a Set)**
- User reported: searching `kirlia` in Combined Order → Search returned "No graded eBay listed inventory found" even though the Kirlia listing was clearly available (URL flow at the same modal resolved it fine).
- Root cause in [client/src/pages/Sales.tsx:527](client/src/pages/Sales.tsx#L527): the bulk graded eBay search unconditionally passed `in_set_listing: 'yes'` to `/grading/slabs`. That filter restricts the pool to cards already grouped into a `listing_group_id` — correct for **Set Listing** mode, wrong for **Combined Order** (which lets a buyer mix any eBay-listed inventory, most of which is solo). Same latent bug on the raw bulk search 20 lines below.
- Fix: derive `bulkIsEbaySet = bulkIsEbay && bulkPricingMode === 'split'`. Set Listing still passes `in_set_listing: 'yes'`; Combined Order (`bulkPricingMode === 'per_item'`) drops the filter entirely. Applied to both graded and raw bulk-search queries so the two flows stay in sync.
- Confirms the answer to the "did we recycle the search or build a new one" question: recycled — same `/grading/slabs` endpoint powers both individual sale (line 493) and bulk (line 519) search. The bug was in the filter params, not the query.

**UI — Add Part modal: Card # and Rarity inputs align**
- The Card # label carries a `(numerator only — e.g. 215, not 215/172)` helper hint that wraps to two lines at the modal's width. Rarity's label is one line, so Rarity's input sat higher than Card #'s on the same grid row. Gave both labels `min-h-[2.25rem]` in [AddPartModal.tsx](client/src/components/catalog/AddPartModal.tsx#L397) so single-line labels reserve the same vertical space as the wrapping one — inputs stay aligned.

**Grading — Repeat in Sub now consumes across sibling ci rows in the same lot (was rejecting "Only N available")**
- After the est_value fix earlier today, user hit a second regression on the same modal: Repeat in Sub returned `Only 1 available in source (requested 5)` even though the row's "avail in <lot>" clearly said 5+. Blocked the entire Add-to-batch action for any batch that had merged-sibling lots.
- Root cause in [listRepeatSources](server/src/services/grading-submissions.service.ts#L935-L937): when a lot contains multiple `card_instances` rows for the same catalog+condition (which is the normal shape after `addItem` splits — every split spawns a fresh qty=1 sibling), the picker merges their quantities into `primary.quantity_available` for display but keeps only the FIRST ci's `ci_id`. The user sees "5 avail" (accurate sum), enters 5, client sends `{ source_ci_id: firstCi, count: 5 }`. Server pre-check in `repeatBatchItems` looked up that one ci, saw `quantity=1`, and threw. Same latent bug on the alternates collapse in [listRepeatSources:966-971](server/src/services/grading-submissions.service.ts#L966-L971).
- Fix in [repeatBatchItems](server/src/services/grading-submissions.service.ts#L616): treat the client's `source_ci_id` as an ANCHOR that identifies the lot (`catalog_id + condition + raw_purchase_id`), not a specific ci to drain. Pre-check now sums qty across every sibling ci in that group and rejects only when the total is short. Consumption walks siblings largest-qty-first, doing a fresh per-iteration DB read so each `addItem` call targets a ci that still has qty. Legacy-bucket path unchanged (bucket ci is a single pool — no siblings).
- Committed consumption is tracked across all slots in the request, so two slots that resolve to the same sibling pool can't over-allocate — pre-check catches the overrun before any writes.

**Grading — Repeat in Sub now carries over expected grade + estimated value**
- Adding a second (or third, or Nth) copy of an existing batch item via the "Repeat" flow was landing every new row with `expected_grade` and `estimated_value` blanked out — user saw the em-dashes on rows 44+ in a batch where 41-43 (the originals) had `$60` / `$75` estimates. That silently broke the batch totals in the header: `Est. Value` and `Max Gain` were undercounting every repeated copy.
- Root cause in [server/src/services/grading-submissions.service.ts:729](server/src/services/grading-submissions.service.ts#L729): `repeatBatchItems` called `addItem(userId, batchId, { card_instance_id, quantity: 1 })` — passing only the source card ID and qty. Neither `expected_grade` nor `estimated_value` were on the payload, so `addItem` inserted the new `grading_batch_items` row with both columns null. Same omission in the legacy-bucket branch (`addLegacyItem`).
- Fix: pull the anchor's `expected_grade` + `estimated_value` up-front (same batch item lookup that already resolves card identity for legacy repeats; for raw sources, first-match batch item pointing at the same `source_ci_id`) and thread them through both `addItem` and `addLegacyItem` calls. Repeats now inherit whatever grade estimate the user dialed in on the original — batch header totals stay honest.

**Listings — solo cert on the same card+grade as a legacy multi-qty listing no longer badges "Multi-Qty"**
- User hit this in the Edit Listing modal on cert #158136193 (a solo PSA 10 Pikachu Gym Event Campaign promo). Modal showed the cyan **MULTI-QTY** badge next to the card name AND rendered the **Add cert** button — even though the cert has a distinct eBay URL and is genuinely a single-quantity listing. Nothing about that specific listing was multi-qty, so both affordances were misleading.
- Root cause is in the aggregation shape, not per-listing state. `row.has_multi_qty` on the aggregated listing is `BOOL_OR(l.is_multi_qty)` computed across the whole `(card + grade + company)` group (see [server/src/services/listings.service.ts:446](server/src/services/listings.service.ts#L446)). That group can legally contain drained multi-qty siblings on completely different URLs — the WHERE clause keeps them around so the user can restock the original URL. So a solo cert bucketed into the same aggregation as a legacy drained multi-qty listing inherits `has_multi_qty=true` even though nothing about the solo cert is multi-qty.
- Fix in [client/src/pages/Listings.tsx](client/src/pages/Listings.tsx#L1082-L1094): when the modal is scoped to a single cert (`singleListingId != null` — user clicked a specific sub-row), derive an `effectiveMultiQty` from `cert.is_multi_qty` (per-listing ground truth from `cert_details`) instead of the aggregate. When editing the whole group (no specific cert clicked), fall back to the aggregate flag — that path stays intentional. Same `effectiveMultiQty` variable drives the badge, `canAddCerts`, `canPromote`, and `canEnd` so they can't disagree.
- Net effect: a solo cert on any (card + grade + company) group — even one that also has a legacy drained multi-qty sibling — now correctly hides the Multi-Qty badge, hides Add cert, and offers Convert to multi-qty instead. Genuine multi-qty listings unchanged.

## August 6, 2026 (evening)

### Features

**AI — Expense-receipts subagent (`ai/receipts.service.ts`)**
- Off the parked list from Aug 4. Receipt OCR for the "Scan Receipt" button on the Expenses page (and the same call the chat agent makes from `record_expense`) was living inline in `agent.service.ts`, invoked Opus 4.7 for what's really structured text extraction, and stuffed the whole prompt in the user turn — meaning cache_control was useless because the user turn always changes (the image bytes are in it).
- New `server/src/services/ai/receipts.service.ts` moves `parseExpenseImage` into its own subagent. Same public shape (`ParsedExpenseData`), re-exported from `agent.service.ts` so no caller changes. Switches Opus 4.7 → **Sonnet 4.6** (roughly 5× cheaper, still solid on receipt vision — Haiku loses too often on handwritten/low-contrast). Hoists the prompt into a top-level `EXPENSE_RECEIPT_SYSTEM_PROMPT` const and moves it to the `system` block with `cache_control: { type: 'ephemeral' }`, so every scan inside a 5-min window is a cache read on the ~350-token prompt.
- Also fixes a small robustness bug: the old inline version threw an uncaught `SyntaxError` if the model surfaced anything unparseable (the whole prompt lived in the user turn — occasional refusal or apology text bombed the endpoint). The new `parseExpenseResponse` returns a `{ confidence: 'low', notes: 'Failed to parse …' }` stub instead.
- **10 tests** in `receipts.service.test.ts` — well-formed / prose-wrapped / empty / malformed input; model = sonnet-4-6; cache_control on the system block; system-prompt byte stability across calls (the cache-key contract); image passthrough; response parsing; no-text-block resilience.

**AI — Sub-return matching subagent (`ai/return-matching.service.ts`) + SubReturns "AI assist" button**
- Off the parked list from Aug 4. The Sub Returns page already runs a deterministic scorer (`scoreMatch` in `SubReturns.tsx`) that handles ~80% of PSA/BGS returns — perfect name and card-number overlaps. The tail (Japanese-name translation drift, PSA paraphrasing subjects, card # buried in prose, single-column CSVs with typos) is what needs help.
- New subagent takes only the UNMATCHED batch items + UNUSED CSV candidates the deterministic pass left behind — never re-litigates matches already found — and returns `{ batch_item_id, csv_index, confidence: 'strong'|'good'|'weak', reasoning }[]`. Haiku 4.5, cached system prompt, greedy dedupe on the server so a stray double-match from the model can't corrupt state client-side.
- New route `POST /grading-subs/:id/ai-suggest-matches` in [server/src/routes/grading-submissions.routes.ts](server/src/routes/grading-submissions.routes.ts). Controller re-verifies batch ownership (same 404 semantics as the rest of the batch endpoints), then Zod-validates the payload with hard caps (max 120 items each side) to bound worst-case model spend.
- **Client — `Sparkles` "AI assist" button** in the SubReturns header, next to Upload PSA CSV. Disabled until a CSV is uploaded (needs candidates to work with). Payload builder scopes to just unresolved slots; toasts a helpful message if nothing's left to match or no unused candidates remain instead of firing an empty request.
- Slots the AI fills get a `Sparkles` badge in the Match column (violet) with the AI's one-sentence reasoning in the tooltip — distinct from the deterministic scorer's colored confidence dot so the user can tell at a glance which fills came from where. Deterministic-scorer state is preserved on any slot that was already matched; AI never overwrites those.
- **All manual controls remain fully available on AI-matched rows** — the Remap dropdown reassigns to any batch item, the Lock/Override toggle unlocks cert # / grade for edit, the card name textarea and disposition dropdown are always editable, and the Ignore (X) button still removes the row. AI assist is additive: it fills gaps the deterministic scorer left behind, and the user retains final authority over every row.
- `csvCandidates` now kept in state after CSV upload (previously discarded once the scorer ran) so the button can rebuild the "unused" side of the payload without re-parsing.
- **13 tests** in `return-matching.service.test.ts` — parsing (well-formed, prose-wrapped, confidence normalisation, ID/index validation, malformed JSON, non-array roots); short-circuit on empty input (no API call fired); model = haiku-4-5; cache_control + system-prompt byte-stability; greedy dedupe by confidence rank on same batch_item_id AND same csv_index; unparseable-response fallback; system-vs-user turn separation (regression test — payload data MUST stay in the user turn or every batch busts the cache).

**Vitest suite grew again** — 2 test files → 4 (26 vision + 31 tz + 10 receipts + 13 return-matching = **80 passing**, ~200ms).

## August 6, 2026

### Fixes

**Time — every "today" and year-suffix path now resolves in the caller's local tz, not the server's**
- Railway runs the server in UTC. `new Date().setHours(0,0,0,0)` there = midnight UTC, which is up to 8 hours behind west-coast wall-clock time. Symptom the user hit: at 7pm PST on Aug 6, the Dashboard reported "0 sales today" while the Sales page correctly listed four Aug-6 sales — the summary window started at Aug 6 00:00 UTC (Aug 5 17:00 PST) and stopped at "now", so the whole afternoon of PST sales fell into "yesterday" for the summary but not for the list. Same class of bug in every other spot where `new Date()` was used to derive a date/year boundary for filtering, sorting, or ID generation.
- **New `server/src/utils/tz.ts`** with the boundary helpers this needs: `safeTz(tz)` (IANA validator with UTC fallback), `localMidnightUtc(tz, now)`, `localYearStartUtc(tz, now)`, `localYear(tz, now)`, `localYmd(tz, now)`, `getTimezoneOffsetMinutes(tz, date)`. DST-safe because the offset is computed for `now`, not for the tz in the abstract.
- **Fixed sites:**
  - `reports.controller.ts` — `/reports/summary` reads `?tz=` and builds today/this-year windows from `localMidnightUtc` / `localYearStartUtc`. Dashboard passes `Intl.DateTimeFormat().resolvedOptions().timeZone` on its query and includes it in the React Query key so users travelling across zones re-fetch.
  - `agent.service.ts` — the "TODAY IS ..." block in the agent system prompt used `toLocaleDateString('en-US')` with no tz, so on Railway the agent thought it was already tomorrow. Now takes the user's tz through `chatWithAgent(...tz)` and formats the year + date accordingly. Wired through the agent controller (`req.body.tz`) and the two client callers that build the request (`AgentPanel.tsx`, `MobileAgent.tsx`).
  - `raw-purchases.service.ts` — `createRawPurchase` + `updateRawPurchase` fell back to `new Date().getFullYear()` for the purchase_id year suffix ("2026R117") when no `purchased_at` was provided. A Dec 31 11pm PST create on Railway would stamp `2027R…`. Both now take `tz?` and use `localYear(safeTz(tz))`. Intake.tsx sends `tz` on both create and patch.
  - `grading-submissions.service.ts` — same year-suffix pattern for `createBatch`. `Grading.tsx` sends `tz`.
  - `trades.service.ts` — same for `generateTradeLabel` (used by `createTrade`). `trades.routes.ts` accepts `tz` in the body schema. `Trades.tsx` sends `tz`.
  - `card-shows.service.ts` — `listCardShows` ordered by `ABS(cs.show_date - CURRENT_DATE)` which is evaluated in the DB's UTC session tz, so a PST user near midnight would sometimes see tomorrow's show ranked ahead of today's. Now `(now() AT TIME ZONE ${tz})::date`. Both `ShowSchedule.tsx` and `Sales.tsx` (two call sites) pass `tz` on the query and include it in the React Query key.
  - Agent tool handlers (`create_raw_purchase`, `submit_to_grading`, `record_trade`) receive `tz` through `executeAgentTool(userId, name, input, tz)` so the same server-tz bug can't slip in when the agent creates these records instead of the user.

**Tests — 24 new tests cover the tz helpers**
- `server/src/utils/tz.test.ts` (24 tests) exercises `safeTz` (valid IANA, undefined, empty, garbage), `getTimezoneOffsetMinutes` (UTC / PDT / PST / Tokyo year-round), `localMidnightUtc` (PDT and PST evenings, Tokyo rollover, UTC no-op, year-boundary edge), `localYearStartUtc` (Feb in LA, Dec 31 evening PST still 2026, UTC direct, Tokyo Jan 15 → previous-year Dec 31 UTC), `localYear` (PST evening year rollback, Tokyo year advance), `localYmd` (LA, UTC, Tokyo). Purely functional — no mocks. Reactor now has 50 automated tests (26 vision + 24 tz) running through Vitest.

**Time (follow-up) — Dashboard "Today" now anchors to UTC calendar date, matching how the client renders dates**
- The first tz patch fixed the server-UTC boundary bug but introduced a subtler one: date-input sales (`<input type="date">` → `new Date("2026-08-06")`) get stored at Aug 6 00:00 UTC. A PST user's `localMidnightUtc = Aug 6 08:00 UTC` would still filter those out ("0 sales today" persisted for the same user after the first fix). The client displays date columns with `formatDate` at `timeZone: 'UTC'`, so a sale stored at Aug 6 00:00 UTC renders as "Aug 6" — meaning the app's semantic date is UTC-anchored end-to-end.
- **New helpers** `localDayStartAsUtc(tz, now)` and `localYearStartAsUtc(tz, now)` in `server/src/utils/tz.ts`. Both return UTC midnight of the caller's local calendar date/year: PST at 7pm Aug 6 (UTC Aug 7 02:00) → `localDayStartAsUtc = Aug 6 00:00 UTC`, matching the "Aug 6" label the client displays. Old `localMidnightUtc` / `localYearStartUtc` are kept for cases where the exact local instant is what you want.
- `reports.controller.ts` switched to the new helpers for both "Today" and "This Year" summary windows.
- **Tests +7** covering PST evening, PST early-morning, Tokyo rollover, UTC caller, year-boundary rollback. Suite is now 57 passing (26 vision + 31 tz).

## August 5, 2026

### Fixes

**Combined Order — Paste List: set listings now match + Needs Review gets a fallback search**
- Two bugs surfaced on the same screen. First: the AI matcher on the Combined Order Paste List couldn't find set listings — extracted titles like "PSA10 Sequential Set Pikachu Round 1&2 Medals ..." never scored against individual member card names, so set-heavy orders showed 8 unrelated Pikachu certs as candidates. Second: even for individual-cert entries, if the AI's top-8 candidates were all wrong, users had no way to search their own inventory for the actual match — the Needs Review card was strictly pick-from-candidates.
- **Set-listing matcher branch** in `matchExtractedEntry` (`sales.service.ts`) fires when the extracted title contains "set". Runs a group-scoped CTE over `listings` grouped by `listing_group_id` that scores each set by how many title tokens overlap with `listing_group_name`, then returns the whole set as a single candidate with `set_member_ids` + `set_members[]` (full per-member detail: card_instance_id, listing_id, card_name, cert_number, grade, company, list_price). Individual-cert candidates now explicitly filter `listing_group_id IS NULL` so set members don't leak in as noisy individual matches.
- **Auto-match semantics for sets:** because set scores don't share a scale with individual cert scores, sets only auto-match when they're the ONLY candidate for the entry. Otherwise both surface as picker options.
- **Client — set candidates render with a violet SET · N badge** showing member count. `addMatchToCart` detects `set_members` and bulk-adds every member with its own list price so the cart mirrors the actual sold composition (each member becomes its own cart entry, individually priced from the parent's per-cert list_price).
- **Client — Needs Review card factored out into `NeedsReviewCard` component** with a per-row fallback search input. Type 2+ chars, hits `/grading/slabs?search=X&for_sale=yes` (same endpoint as bulk-search), results render below the AI's candidates and are click-to-add. Unblocks users when the AI misses (rename drift, restocked certs whose listing_id changed, name variants). Debounced 300ms; disabled state for anything already in the cart.

## August 4, 2026

### Refactor

**AI — vision subagent split into `ai/vision.service.ts` + first-ever test suite**
- Card OCR (`extractCardInfoFromImage`) and eBay order parsing (`parseOrderItems`) both lived inline in `agent.service.ts` and `sales.service.ts`. Neither was cache-friendly: each callsite reallocated its system prompt inside a closure, and the shared `Anthropic` client was duplicated across files. Split them into a dedicated vision subagent so each subagent can iterate independently, model tiers are visible in one place, and prompt-cache hit rate can actually claw back tokens.
- **New module tree** under `server/src/services/ai/`:
  - `client.ts` — one shared `Anthropic` singleton (retries = 3, process-scoped).
  - `vision.service.ts` — every image / text extraction call. `extractCardInfoFromImage` (Opus 4.7), `extractOrderEntriesFromText` (Haiku 4.5), `extractOrderEntriesFromImage` (Sonnet 4.6). Every outbound call now attaches `cache_control: { type: 'ephemeral' }` to its system block, and each system prompt is a top-level constant so the cache key is stable across calls.
  - `vision.service.test.ts` — 26-test suite (see below).
- `agent.service.ts` and `sales.service.ts` now import from `ai/vision.service`. Old inline implementations deleted; re-exports (`ImageExtractionResult` alias, `ParsedOrderEntry` type) keep the public surface backwards-compatible so no other callers had to change.
- **Callers unchanged.** `agent.service.ts` keeps a local `extractCardInfoFromImage = visionExtractCardInfoFromImage` alias so agent tool handlers keep working verbatim. Same for the shared `client` — now `import { anthropic as client } from './ai/client'`.
- Follow-up subagent candidates parked in memory (`project_subagent_candidates.md`): expense receipts, sale-by-text, grade prediction, batch inspection OCR, anomaly review, eBay description gen, sub-return matching. User plans to revisit.

**Testing — first Vitest suite lands, covering the vision subagent (26 tests, 164ms)**
- Reactor has never had automated tests. The vision split was a good excuse to introduce one — it's a small, well-boundaried module with pure functions and a mockable outbound API. `server/package.json` gains `"test": "vitest run"` and `"test:watch": "vitest"`; `server/vitest.config.ts` scopes discovery to `src/**/*.test.ts`.
- **Tier 1 (pure functions, no mocks) — 17 tests:**
  - `parseOrderEntries` × 8: well-formed / prose-wrapped / malformed JSON, non-digit `cert_number` normalized to `null`, empty-title filtering, non-object filtering, non-array root, whitespace trim on titles.
  - `buildCardExtractionSystemPrompt` × 4: EN + JP set-code blocks present, `game` interpolation, byte-identical output for identical inputs (the property the whole cache refactor depends on), null-fallback terminator.
- **Tier 2 (mocked Anthropic client) — 9 tests:**
  - `extractCardInfoFromImage` × 6: model = `claude-opus-4-7`, `cache_control: ephemeral` on the system block, base64 image + correct `media_type` passthrough, JSON extraction from prose-wrapped output, `null` handling, unparseable-output handling, per-game prompt cache stability across calls.
  - `extractOrderEntriesFromText` × 4: model = `claude-haiku-4-5-20251001`, cache_control, **schema stays in system not user turn** (regression test — moving it back into the user turn would silently kill 90% of cache hits), correct parsing, empty-response handling.
  - `extractOrderEntriesFromImage` × 3: model = `claude-sonnet-4-6`, cache_control, correct media_type passthrough.
- Mock pattern uses `vi.hoisted()` to move the spy definition into the same hoisted scope as `vi.mock()` — vitest hoists mock factories to the top of the file at compile time, so a top-level `const messagesCreate = vi.fn()` referenced from the factory becomes `undefined`. This is captured in a comment in the test file so the next test author doesn't hit the same wall.

## July 27, 2026

### Features

**Listings — Add Cert (Add Copy) for set listings, reusing the multi-qty modal**
- Sellers who list the same graded set repeatedly wanted a way to add another copy to an existing set listing on eBay instead of standing up a fresh listing. This layers the multi-qty pattern on top of set listings: the same "Add cert" button, the same modal shell, the same UX — just a different endpoint base under the hood.
- **Edit Set Listing modal** now shows an "Add cert" button (next to the SET badge) when the set has an eBay URL. Clicking it opens the same `AddCertsToListingModal` used for multi-qty listings. No new component to learn.
- **Client refactor:** `AddCertsToListingModal` no longer takes a `listingId` — it takes an endpoint `base` string and calls `${base}/candidate-certs` and `${base}/certs`. Multi-qty single listings pass `/listings/{listingId}`; set listings pass `/listings/set-group/{groupId}`. The modal is now endpoint-agnostic.
- **Server endpoints** under `/listings/set-group/:groupId/` mirror the multi-qty shapes:
  - `GET /candidate-certs` flattens the set's slot candidates into a `CandidateCert[]` (same shape the modal already consumes). Each row's `card_name` reflects which slot member card it fills, so users see the composition inline.
  - `POST /certs` accepts unordered `card_instance_ids`. Server auto-maps each cert to a slot by `(catalog_id, grade_label, company)` identity and rejects on any unmatched slot or duplicate assignment.
- **Composition validation is enforced end-to-end.** Slot candidates are pre-filtered to matching identity + unsold + not personal collection + not already on another active listing. On submit, `addSetCopy`:
  1. Loads the parent set (rows sharing the `listing_group_id`).
  2. Validates every picked cert matches its assigned slot's `(catalog_id, grade_label, company)`.
  3. Spawns a new `listing_group_id` with N rows copying the parent's `ebay_listing_id / url / list_price` per row (same price default — editable later via the standard set-group price edit if you want to reprice the copy).
  4. Promotes every row on the parent's `ebay_listing_id / url` to `is_multi_qty=true` so the aggregation layer can eventually collapse copies under one URL.

**Listings — multi-set persistence + explicit Convert / End actions**
- Right after shipping Add Cert for sets, hit the same gap multi-qty singles had: once every cert on a multi-set copy sold, the row dropped out of the Graded Set tab entirely (the query filtered `WHERE has_active = true`), so users lost the ability to add another copy to a URL that was still open on eBay. Extended the drained-persistence pattern (previously singles-only) to sets.
- **`graded_set` aggregation extended:** the `per_group` CTE now exposes `is_multi_qty`, `is_ended`, `any_ebay_listing_id`, `any_listing_id`. Price / URL / listed_at fall back from FILTER-ed-to-active values to any-row values so drained groups still render meaningful data. The `grouped` CTE now includes rows where `is_multi_qty = true AND is_ended = false AND NOT EXISTS(any active sibling on the same eBay URL)`. A computed `is_drained_multi_qty` flag rides along on every row so the client can badge / gate actions the same way it does for singles.
- **New endpoints (mirror the single-listing shapes):**
  - `POST /listings/set-group/:groupId/promote-multi-qty` — flips `is_multi_qty=true` on every row in the set group and every sibling on the parent's eBay id/url. Idempotent — safe to call on an already-multi set.
  - `POST /listings/set-group/:groupId/end-multi-qty` — flips `is_ended=true` on every row sharing the eBay id/url, cancels any still-active certs so the sales trail stays consistent, leaves sold rows alone.
- **Client (Graded Set tab + Edit modal):**
  - Status column renders amber **SOLD OUT** on drained multi-set rows (tooltip distinguishes single vs set flavor so users know Add Cert will spawn another copy, not a lone cert).
  - Edit Set Listing modal grows a **Convert to multi-qty** button next to Add cert when eligible (set has an eBay URL, isn't already multi-qty). Add Cert continues to auto-promote as a side effect, but the standalone button lets users pre-mark a set as multi-qty before selling anything.
  - Bottom-bar End Listing action now handles multi-sets too — routes through `end-multi-qty` on the set-group endpoint instead of the single-listing one when the row is a set.
  - Add Cert on a drained multi-set works because `listSetCopySlots` never had a `listing_status='active'` filter — slot composition rebuilds from historical rows, so a new copy can spawn against a fully-sold URL.

**Listings — Status column now shows Set / Multi-Set badges**
- Set listings were rendering the fallback SINGLE badge because the Status column only checked `is_drained_multi_qty` and `has_multi_qty`. Added two violet badges:
  - **SET** — `listing_group_id` is set and multi-qty is off (a group of different cards on one URL, one copy).
  - **MULTI-SET** — set listing with `is_multi_qty=true` (multiple copies of the same set on one URL, produced by the new Add Cert flow above).
- MULTI, SOLD OUT, and SINGLE are unchanged.

### Fixes

**Sales — Combined Order review "Sum of Listed" now aligns with the Order Net Total input**
- The Sum of Listed display was a plain `<div>` with `mt-1` spacing and `border-zinc-800`; the adjacent `Order Net Total` input used the shared `<Input>` component with `flex flex-col gap-1` + `border-zinc-700`. Different label spacing + border shade made the two fields sit slightly off-baseline and read as visually mismatched.
- Reworked the display to use the same wrapper (`flex flex-col gap-1`) and border color (`border-zinc-700`) as `<Input>`. Both fields now share a baseline and border weight on the review page.

## July 21, 2026

### Features

**Sales — "Combined Order" bulk sale flow for eBay multi-listing purchases**
- Multiple eBay listings bought by one buyer with combined shipping had no first-class flow — users were recording each listing as its own single sale (10 clicks per order) or bending the "Set Listing" flow (which forces the total to split evenly across certs). Combined Order is a proper 3rd bulk mode alongside Card Show Bulk Sale and eBay Set Listing.
- New **Combined Order** tile appears in the type-picker when platform = eBay, next to "Set Listing". Enters the same bulk cart, but with different semantics — user picks 2+ individual live listings by name (or paste an eBay URL), each cert keeps its own list_price as the sale price, and one order-wide net total drives the proportional fee split.
- Review page shows the card-show-style line-by-line grid but with **Card | Listed | Strike** columns. Strike = `listed × (order_net / total_listed)`. Top box: Sum of Listed (auto), Order Net Total (input), net ratio %. Plus Order # + Order Details Link (same shared fields as Set Listing).
- Confirm page swaps the summary card ("Total Strike" → "Total Listed", adds Net Total + Fees rows) and switches the per-cert grid to **Card | Listed | Fees | Net** — a proper pick list for shipping.
- Submit computes each cert's `sale_price = listed_price` and `platform_fees = listed_price / total_listed × total_fees`. Remainder cents from `Math.floor` park on the first row so `Σ(fees) === total_fees` exactly. Server hit is the existing `POST /sales/batch`; no new endpoint.
- Per-cert override for order details when eBay splits a combined-shipping order into multiple order-detail URLs (rare but happens): a "eBay split this order" checkbox in the Combined Order review exposes inline `Order # override` + `Order details URL override` inputs on each cart row. Blank rows fall back to the shared values at the top. Server extended: `recordBulkSale` items schema accepts optional `unique_id` and `order_details_link` per item, and `recordSale` receives `item.unique_id ?? shared.unique_id` / `item.order_details_link ?? shared.order_details_link`.
- Cart-entry prefill: when Combined Order is active, the sticker cell of a newly-added cart entry seeds from the cert's `listed_price` instead of `card_show_price` (Set Listing / Card Show flows are untouched).
- Validation on the Review button: rejects with named cart items if any row lacks a `listed_price` (i.e. the underlying listing has no active price); rejects if `Order Net Total` is empty. Prevents zero-cent divide edge cases and partial-write hazards before hitting the server.

**Sales — Combined Order gets a "Paste List" tab (AI-parsed text + image)**
- Even with Combined Order in place, filling a 10-item cart still meant 10 search+click cycles. The Paste List tab lets you paste an eBay order-details text dump OR drop/paste a screenshot of the same page; the server extracts each listing entry and auto-adds the ones it can match unambiguously.
- Third tab in the bulk-search step, shown only when the Combined Order flow is active. UI: textarea for text + a drop/paste zone for a screenshot (Ctrl+V a clipboard image or drag a file in). Either input alone works; providing both dedupes by title.
- New endpoint `POST /sales/parse-order-items` accepts `{ text?, image? { data, media_type } }`. Text goes to Haiku; image goes to Sonnet Vision. Both return the same JSON schema — `[{ title, cert_number? }]`. Extractor is instructed to skip non-card entries (shipping addresses, totals, tracking numbers, headers).
- Matcher for each extracted entry: cert-number exact lookup first (short-circuits to a single row); otherwise a word-AND fuzzy match against the user's **active graded** listings, scored by card_name token overlap and gated by any grade/company the extractor found in the title (e.g. "PSA 10" in the listing name). Ranking picks the sole result or a strict-winner result as `matched`; ties surface as `candidates` for the user to disambiguate.
- Client auto-adds every `matched` result to the cart (skips duplicates already in the cart). A `Needs review` section renders each ambiguous or unmatched entry inline: for ambiguous, a clickable candidate list with card / cert / grade / listed-price per row — one click resolves it into the cart. For zero matches, an "search this manually" note.
- Toast summarizes the parse: `Parsed N. Added X, Y to review, Z unmatched.` Once the cart is populated, the rest of the Combined Order flow (Review, Confirm, Submit) is unchanged — same proportional fee split, same optional per-cert order override, same `POST /sales/batch` at the end.

**UI — Record Sale type step now fits all 4 tiles on one row for eBay**
- eBay's type-picker was `grid-cols-3` and wrapped the 4th tile (Combined Order) to its own row after the July 21 addition. Bumped to `grid-cols-4` for eBay specifically; Card Show stays at `grid-cols-3` (3 tiles), Other stays at `grid-cols-2` (2 tiles).

## July 17, 2026

### Features

**Grading picker (shared) — paste a list of cert numbers, they get parsed and matched exactly**
- Users had to type or paste cert numbers one at a time. Pasting `159722711 159722712 159722714 ...` into the picker returned "No unsold graded cards available" because `fuzzyNameClause` was doing an AND-of-substrings — every token had to appear in the same card's name or cert, which no real card ever satisfies for a multi-cert list.
- `fuzzyNameClause` now detects paste-list mode: if the caller gave 2+ tokens AND every token is pure digits (≥3 chars), it switches to `sd.cert_number = 't1' OR sd.cert_number = 't2' OR ...` — exact equality, no wildcards. Card-name searches with numeric tokens (like "Base Set 4") stay on the fuzzy AND path since not every token is pure digits.
- Split delimiter widened to accept whitespace, comma, and semicolon so pasted lists from spreadsheets or plain text all work regardless of format.
- Because `fuzzyNameClause` is a shared helper, the paste behavior automatically lights up on every picker that uses it (Add to Card Show slabs picker, Grading batch add-cert search, etc.). Placeholder on the Add to Card Show search input updated to hint at the new behavior.
- Two safeguards preserved: nothing is auto-selected — user still has to check each cert individually before Set Prices unlocks. And the paste path uses EXACT equality, not fuzzy match, so a typo cert number just doesn't return a row (no false-positive collisions).

**Card Show — cert-selection cap raised from 10 to 25**
- Bulk pastes of 10–20 certs at a time were hitting the cap before the user finished selecting from the returned matches. Bumped to 25 to accommodate typical show-prep batch sizes. Header text (`"N of 25 selected"` / `"Select up to 25 cards"`) picks up the change automatically since it references the same constant.

## July 14, 2026

### Features

**Listings — new filterable Status column with explicit Single / Multi / Sold Out badges**
- The Multi-Qty column had a badge but no way to filter by it, and single-cert listings rendered as an empty `—`, leaving the column visually noisy in a long table. Reworked into a proper Status column so every row carries a real state and you can filter on it.
- Column header renamed **Multi-Qty → Status** (data key `multi` unchanged for width persistence).
- Every row now has a badge — no more `—`:
  - **SOLD OUT** (amber) — persistent drained multi-qty groups from the July 13 feature (waiting for Add cert or End).
  - **MULTI** (cyan) — active multi-qty groups with at least one live cert.
  - **SINGLE** (zinc) — single-cert listings (previously blank).
- Header-dropdown filter with three options: **Multi-Qty**, **Sold Out**, **Single** (was `Solo` in the initial cut of this feature earlier the same day; renamed to match the new badge). Selection persists via `saveFilters`, counts into the Filters-drawer badge, and clears with "Clear filters". Also mirrored in the Filters drawer alongside `# Listed` / `# Sold`.
- Server accepts `multi_qty` CSV param; the aggregation adds a HAVING-style condition mapping labels → row-level `has_multi_qty` / `is_drained_multi_qty` flags:
  - `Multi-Qty` → `has_multi_qty AND NOT is_drained_multi_qty`
  - `Sold Out` → `is_drained_multi_qty`
  - `Single` (or legacy `Solo` for anyone with the old localStorage value) → `NOT has_multi_qty`
- Related: the earlier badge relabel from **DRAINED → SOLD OUT** landed the same day (still amber, same tooltip). "Sold out" reads more naturally; the underlying `is_drained_multi_qty` field name is internal and unchanged.

## July 13, 2026

### Features

**Listings — persistent drained multi-qty listings + explicit End action**
- Multi-qty listings vanished from the Listings view the moment their last active cert sold/cancelled. Users who wanted to add more certs to the same eBay URL had to create a fresh listing from scratch — losing the URL association and forcing a duplicate on their side of an eBay listing that already existed.
- Migration 061 adds `listings.is_ended boolean NOT NULL DEFAULT false` (with a partial index on non-ended multi-qty groups for aggregation speed). Applied both local + prod at deploy time.
- Aggregation query now includes rows where `is_multi_qty = true`, `is_ended = false`, AND no row shares the group's `ebay_listing_id/url` in an active state. `num_listed` uses `FILTER (WHERE listing_status = 'active')` so drained groups show 0 listed / N sold; `cert_details` is filtered similarly so sold certs don't leak into active views. A new `any_listing_id` field surfaces a stable parent listing id from the group so the client can target Add-cert / End on drained rows whose `cert_details` is empty after the FILTER.
- `addCertsToListing` no longer requires the parent to be active — only rejects if `is_ended=true`. New rows spawn active/multi-qty and share the same eBay URL/id/list_price as the parent.
- New service `endMultiQtyListing` + route `POST /listings/:id/end-multi-qty`: flips `is_ended=true` on every row sharing the group key, cancels any lingering active certs so the sales trail stays consistent, and leaves sold rows with their historical status intact. Group stops appearing in Listings.
- Client: Multi-Qty column shows an amber **DRAINED** badge on drained groups (replacing the cyan **MULTI** for those rows). Edit Listing modal grows an "End listing" action at the bottom-left next to Cancel all, with the same red/amber double-confirm pattern (`End this listing? [No] [Yes, end]`) — separates the group-level intent to close from the cert-level cancel flows.

### Fixes

**Raw Inspection — Edit modal qty hint now labels itself "Max N", not "N remaining"**
- The Edit Inspection Line modal passed `maxQuantity = remaining + editLine.quantity` so the user could keep or reduce the current qty, but the hint text said "N remaining in lot". On a fully allocated lot (e.g. 2026B68: 10/10, 5 sell_raw + 5 grade), editing the grade line rendered "5 remaining" — reading as "5 unallocated cards" when the true unallocated count is 0.
- Now the hint splits by mode: Add still says "N remaining in lot" (accurate — it's the truly unallocated count), Edit says "Max N (includes this line)" so the user knows the ceiling includes the current allocation and going above N means shrinking another line first.

## July 10, 2026

### Features

**Grading — "Repeat in Sub" tab on the Add Card modal**
- Users building a PSA Value Bulk submission were adding duplicates one at a time — a fresh search + pick + submit cycle per copy. Long batches with N copies of a handful of base cards cost hundreds of clicks. The new tab shows every unique lot-attached card already in the batch as a row, so you can bump the count directly.
- Each row shows: card name, anchor lot ID (e.g. `2026B72`), condition, "N in batch" + "M avail in <lot>". The count input is capped at the primary lot's remaining raw qty so you can't over-sub by accident.
- If the primary lot is drained (or your count hits the cap) AND same-catalog + condition raw sources exist in other lots, a `+ from other lots (N)` toggle appears below the row. Expanding it reveals a per-lot count input for each alternate lot, each capped at that lot's qty. Every copy retains its own lot traceability through `raw_purchase_id` — no aggregation across lots.
- Server:
  - `GET /grading-subs/:id/repeat-sources` returns per-anchor groups with primary lot + alternates.
  - `POST /grading-subs/:id/items/repeat` takes `{ source_ci_id, count, anchor_batch_item_id? }[]`. Pre-checks aggregate requested count per ci and rejects the whole call on any shortfall — no partial writes across rows. Each addItem then splits its source ci the same way the From Inventory flow does.

**Grading — "Repeat in Sub" now interleaves copies round-robin instead of bunching them consecutively**
- First cut appended all N copies of one card back-to-back in the batch (e.g. `Chespin, Chespin, Chespin, Fennekin, Fennekin, Fennekin`). User wanted the same round-robin pattern you'd get from stacking cards manually — cycling through each card once per round until every count is drained. So `C×3, F×3, F×3` submitted together now lands as `C F F C F F C F F`, not `CCC FFF FFF`.
- `repeatBatchItems` resolves each request's source metadata + (for legacy) anchor identity into a "slot" up-front, then a `while (slots.some(s => s.remaining > 0))` loop cycles through the slot list one add at a time. Order within a round follows the order the client sends. Each `addItem` / `addLegacyItem` call still bumps `line_item_num` monotonically, so the interleave is durable — visible in the batch view as sequential `line_item_num`s alternating between cards.

**Grading — `addItem` split-fix data patch (round 2)**
- Bug from before the July 10 code fix was deployed struck one more lot in the redeploy gap: Sylveon on 2026B63 landed at `qty=11 / status=grading_submitted` with only 1 line item in the batch — 10 more stranded because the source flipped wholesale before Railway had rolled out the split logic. Patched: decremented the row to `qty=1` (matches actual batched count) + inserted a sibling `qty=10 / inspected / decision=grade` sibling. Sweep for other stranded rows on prod turned up only this one, so the code fix is holding for everything since.

**Grading — "Repeat in Sub" now supports legacy items via the legacy bucket**
- Follow-up on the same day. First cut of Repeat filtered raw sources by the anchor's real catalog_id, which meant legacy batch items (e.g. `Terastal Fest Ex 031 Vaporeon Ex` with `legacy_source_catalog_id` set to the LEGACY bucket + a phantom lot like `2024B1`) always showed "0 avail in 2024B1" even when the bucket had hundreds of cards left. On sandond77 prod the 2024B1 bucket had 933 inspected/grade cards still waiting to be batched — and Repeat surfaced none of them.
- `listRepeatSources` now also loads bucket-stash ci rows (`catalog_id = any anchor's legacy_source_catalog_id`, `decision='grade'`, status inspected/purchased_raw, qty > 0) and folds them into each matching group. Bucket sources carry `is_legacy_bucket=true`; they render as "legacy bucket" in the client instead of a lot label and slot into `primary` when the real-card raw source is drained (the common case for legacy items).
- `repeatBatchItems` sniffs the source's catalog `set_code`. When it sees LEGACY, it requires `anchor_batch_item_id` (the bucket has no card identity of its own — the anchor tells us which real card to stamp on the new grading_submitted ci) and calls `addLegacyItem` count times with the anchor's card_name / set_name / card_number / language / condition / catalog_id. Non-legacy path is unchanged (still an `addItem` loop).
- Reassignment behavior matches the manual Legacy tab: each repeated copy comes into the batch already stamped with the anchor's real catalog_id, real `card_name_override`, and `legacy_source_catalog_id` back to the bucket for return-time cross-tally. The only difference from the Legacy tab is you don't have to re-type the card details for each duplicate — the anchor supplies them.
- The pre-check on `ci.quantity` vs requested count still holds for both paths, so over-drawing the bucket rejects cleanly before any writes.

### Fixes

**Grading — `addItem` now splits the source card_instance row instead of flipping it wholesale**
- Reported by user: "2026B72 unable to add more of this card to a sub. only added 3 but there's 5 available originally." Investigation found 7 lots on prod, 64 cards total, stranded in `grading_submitted` limbo because the source row's `status` flipped without decrementing quantity or splitting off the batched portion. The picker's status filter (`purchased_raw / inspected`) then hid the row from any subsequent add.
- Data patch (transactional on prod): for each of the 7 stranded rows, decremented the source `quantity` to what was actually batched and inserted a fresh sibling row with the stranded qty in `status=inspected` / `decision=grade` so the picker surfaces them again. Affected: Helioptile 2025B28 (+16), Togedemaru 2025B29 (+17), Ampharos 2026B26 (+22), Froakie 2026B56 (+3), Froakie 2026B66 (+2), Fennekin 2026B67 (+2), Chespin 2026B72 (+2).
- Code fix: `addItem` now mirrors `addLegacyItem` — when `source.quantity > requested`, decrement the source and create a fresh sibling ci row in `grading_submitted` for just the batched qty. When `source.quantity == requested`, flip in place (original behavior) so no orphan `qty=0` row is created. Sources already in `grading_submitted` (from the old bug pattern) are left as-is; the pre-check on `card.quantity` still enforces the cap. Prevents stranding on new adds.

**Listings (multi-qty) — Add-cert picker and validator now match grade + company, not just catalog_id**
- The Add-cert picker on a PSA GEM MINT 10 multi-qty listing surfaced a PSA MINT 9 slab of the same card, because `listCandidateCertsForListing` only filtered by `catalog_id`. A multi-qty eBay listing represents ONE item — grade + company have to match, otherwise a buyer of the qty=N pool could receive a mismatched slab. Widened the filter to include `sd.grade_label` + `sd.company` matching the parent cert.
- `addCertsToListing` gained the same grade + company checks so a hand-crafted API call can't slip in an off-grade cert either.

**Listings (multi-qty) — auto-check the flag the moment a 2nd cert is selected**
- Picking 2+ certs in the single-slab listing flow already IS a multi-qty listing on eBay's side — the checkbox was extra friction. Now selecting a 2nd cert flips `is_multi_qty` true automatically. Only fires on the 1→2 transition so an explicit uncheck in the details step sticks (adding a 3rd cert after doesn't override the user's choice). Dropping back to <2 and up again does re-fire.

## July 8, 2026

### Features

**Multi-qty listings — eBay-style listings that carry multiple certs under one URL**
- Reactor listings were 1:1 with a card_instance so cost basis and sale linkage per cert stayed clean. That's fine for a solo listing but doesn't match how eBay actually works — one URL fronts N identical certs and you bump the qty by editing the listing, not creating a new one. Users listing sub-$100 raw-graded slabs were creating (and closing) N parallel listings for the same card because there was no other option. The new multi-qty model layers eBay's shape on top without breaking per-cert accounting.
- Migration 060 adds `listings.is_multi_qty boolean NOT NULL DEFAULT false` + a partial index for the group lookups. Existing rows all land as solo — no data migration. Group key is `ebay_listing_id`, falling back to `ebay_listing_url`; solo listings carry `false` even if their URL coincidentally matches something else, so unrelated URLs never accidentally collapse.
- Create listing modal — new "Multi-qty listing (eBay-style)" opt-in checkbox in the details step (single-slab graded only). Sets and raw already have their own listing_group_id-based mechanism and stay unchanged.
- New service ops in `listings.service.ts`:
  - `promoteToMultiQty` — flips the flag on an active listing and every sibling sharing its eBay id/url.
  - `addCertsToListing` — validates same-catalog / graded / owned / not-personal-collection / not-already-listed, then inserts N new rows cloning the parent's URL / price / dates / platform.
  - `cancelMultiQtyGroup` — ends every active row on the group, leaving sold rows for the sales receipt trail.
  - `listCandidateCertsForListing` — feeds the Add-Cert picker with same-catalog unsold slabs the caller doesn't already have on another active listing.
- Aggregation query exposes `has_multi_qty` at the row level (BOOL_OR over the group) and `is_multi_qty` per cert in `cert_details`. Client renders a dedicated **MULTI-QTY** column with a cyan badge instead of an inline chip that competed for card-name width. Parent row click now opens the group-level Edit modal (chevron still toggles expand) so multi-cert rows are reachable at the group level, not just via sub-row clicks.
- Edit Listing modal gains **Add cert** (opens the picker) and **Convert to multi-qty** (promotes solo → multi) affordances, gated on eligibility (graded, has eBay URL, not a set, valid parent listing id). Per-cert cancel and Cancel-all already covered the −1-qty and end-group flows.
- Sale-side FIFO recommendation for multi-qty groups is deferred — needs its own UX pass (pre-select oldest vs. badge oldest as recommended).

### Fixes / Polish

**Card Show — bump cert-selection cap from 5 to 10**
- The Add-to-Card-Show modal capped selections at 5 per open, but the grading batch add flow was already at 10. Matched them so batching to a card show scales the same way.

**Raw Overall — hide stale commerce columns on grading-submitted / lost-damaged sub-rows**
- Sub-rows rendered Listed Price / Strike / After Fees / Net / Date Listed / ROI unconditionally, even for statuses that aren't in commerce. A card that had once been listed and was later pulled to grade kept displaying its old strike / after-fees / net values in the grading-submitted sub-row — misleading, since LISTED? already correctly showed "—". Only `raw_for_sale` and `sold` sub-rows show commerce values now; everything else renders `—`.

## July 6, 2026

### Features

**Personal Collection — auto-seed a location and move cards there on flag flip**
- Personal-collection stock had no shared address, so browsing "all my PC cards" spatially wasn't possible — cards flagged `is_personal_collection=true` stayed wherever they were last stored. Card Show already solved this pattern (auto-seeded root, cards flagged `is_card_show` live there), so mirrored it for PC.
- Migration 059 adds `locations.is_personal_collection` boolean. Backfill: for every user with at least one card_instance flagged `is_personal_collection=true`, create a "Personal Collection" root and reassign those cards' `location_id`. Applied to prod: 2 users, 56 cards moved.
- `ensurePersonalCollectionLocation()` mirrors `ensureCardShowLocation()`. `listLocations()` calls both so every request lands with the roots present. `deleteLocation()` now rejects the PC root the same way it does Card Show.
- `createCard()` sets `location_id` to the PC root when the caller passes `is_personal_collection=true` without an explicit location. `updateCard()` moves the card to the PC root when the flag flips true, and clears `location_id` back to null when the flag flips false and the card is currently sitting in the PC root. Explicit `location_id` in the same PATCH always wins.

### Fixes

**Catalog — renaming a part surfaces the old typo again when re-editing**
- Two stacked bugs made a rename feel like it didn't stick. The client's Edit Part form was pre-filling `card_name` from `row.card_name`, which the inventory-summary query returns as `COALESCE(ci.card_name_override, cc.card_name)`. When a `card_instance` had `card_name_override` set to the OLD typo (a stale shadow of the pre-rename catalog value), the modal opened showing the typo even though the list — which reads `catalog_card_name` first — correctly displayed the new name. Saving from there re-wrote the typo back onto the catalog.
- Client: form now uses `row.catalog_card_name` (raw `cc.card_name`) when editing an existing catalog entry, falling back to `row.card_name` only on the isNew path.
- Server: on rename, snapshot the OLD `cc.card_name`, run the catalog update, then NULL any `ci.card_name_override` on the same `catalog_id` where the override equals the OLD name. This clears "shadow overrides" (redundant mirrors of the catalog) so `ci` rows inherit the new name via COALESCE, while genuine overrides (a full PSA label that doesn't equal the catalog short name) are left alone.

**Sales — Record Sale cert search returned inventory that wasn't for sale**
- The graded and raw searches on the Record Sale flow were returning any unsold card matching the query, including cards that weren't listed on any platform and weren't on the card show table. Users hit the picker looking for something they'd just sold and had to scroll past a bunch of idle inventory that couldn't plausibly be the sale they were recording.
- All three searches (graded Phase 1 name search, graded Phase 2 copies fetch, raw search) now send `for_sale=yes`. Server semantics: active listing OR `ci.is_card_show = true`. The graded slabs endpoint already supported this filter; added the same one to `/cards` (`CardFilters.for_sale`, `EXISTS(SELECT 1 FROM listings...)` OR `ci.is_card_show`).

## July 4, 2026

### Fixes

**Reports — By Card Show `# Cards Sold` was counting line items, not quantities**
- `getCardShowBreakdown`'s `raw_count` was `COUNT(*) FILTER (...)`, so a single sale row with `ci.quantity=5` counted as 1 card sold. The label reads "# Cards Sold" — users expected the qty. Swapped both `slab_count` and `raw_count` to `SUM(ci.quantity)`. For slabs `quantity=1` always (no change); for raw the number finally matches the label. Applied to the top-level aggregate and the multi-day breakdown.

**Reports — `Slab % Profit` / `Raw % Profit` were share-of-total, not per-category margin**
- The computation was `pct(slabProfit, slabProfit + rawProfit)` and its raw sibling — i.e. what fraction of total profit came from each bucket. The two summed to 100%, which read like a composition ratio and made the number useless as a per-category performance signal (the `ROI %` columns already answer "profit relative to cost").
- Renamed to `Slab Margin %` / `Raw Margin %` and switched the denominator to `slabRev` / `rawRev`. Each column now shows that category's own profit margin (profit / revenue) — two independent numbers instead of a redundant ratio.

**Sales — eBay Set Listing search returned any listed card, not only set-grouped ones**
- The Set Listing sale flow's search modal called `/grading/slabs?for_sale=yes` and `/cards?is_listed=yes`, so users had to eyeball which results were actually part of an active set (`listing_group_id IS NOT NULL`).
- New `in_set_listing=yes` filter on both endpoints; server checks `EXISTS(SELECT 1 FROM listings WHERE card_instance_id = ci.id AND listing_status = 'active' AND listing_group_id IS NOT NULL)`. Client sends the param on both graded and raw sub-tabs of the bulk-search step when `platform === 'ebay'`.

## July 2, 2026

### Features

**Overall + Raw Overall — toggle between pagination and infinite scroll**
- Long-form scanning (browsing several hundred slabs or raw cards) is choppy when it takes 5+ Next clicks. Added a per-page persistent toggle so users can flip either page into a smooth-scroll view.
- New `usePagedOrInfinite` hook bridges the app's existing `PaginatedResult` API with either `useQuery` (pagination) or `useInfiniteQuery` (infinite scroll). The two query caches are keyed separately (`__paginated` vs `__infinite`) so switching modes doesn't discard the other's state — flip back and you're where you were.
- `useViewMode` persists the preference to localStorage per page (`view-mode:overall`, `view-mode:raw-overall`). Defaults to pagination so first-load UX is unchanged.
- `useInfiniteSentinel` attaches an `IntersectionObserver` to a sentinel element and calls `fetchNextPage` when it enters the pre-load margin (800px `rootMargin`, so the next batch prefetches ~300ms before the user hits the bottom).
- Card-show Raw sub-tab on Overall gets the same treatment via a second `usePagedOrInfinite` instance sharing the same viewMode toggle.
- Pagination footer restructured as `grid-cols-[1fr_auto_1fr]` so Prev / N / Next sits dead-center regardless of the record-count string length; view-mode toggle moved out of the page header (it was crowding the search + Add trio) into the same centered group next to Next.
- In infinite mode the footer swaps `{N total records}` for `{N of M loaded}` so users can see how far they are into the full set.

### Fixes

**Infinite scroll — smoother "load more" trigger**
- Two clunkiness bugs stacked. `useInfiniteSentinel`'s effect had `isFetchingMore` in its dep array and bailed early while true, tearing down the observer between page loads. Dropped the guard — React Query already dedupes `fetchNextPage`, so the observer can stay alive and fire freely.
- Callers passed inline `(el) => { ref.current = el }` as the ref, which creates a new callback every render. React interpreted that as remount and briefly set the ref to null. Hook now returns a state-based callback ref via `useState/setEl` (stable identity across renders); callers pass it directly.
- Widened `rootMargin` 400 → 800px so prefetch starts a full viewport before the sentinel enters view.

## June 29, 2026

### Features

**Dashboard — 7D revenue window**
- New "7D" pill between Today and 30D on the Overview revenue tile. Server adds `last_7_days` to both the top-level snap and `by_channel`; client wires the window selector and the tile data.

### Performance

**Agent — prompt caching on system + tools; better DB-side catalog ranking**
- Motivating signal: API spend was climbing fast on multi-turn conversations. Converted the ~5k-token system prompt and ~3k-token tool definitions to cacheable content blocks using Anthropic's ephemeral cache (5-min TTL). Both are identical across every iteration and every follow-up turn inside the window. Cache writes pay full input price once; subsequent reads pay ~10%. Realistic savings on a typical 3-iteration tool-use turn: 60–70% of input tokens; on follow-up turns within 5 min, 90%+.
- `lookupCardInfo` now ORDER BYs a relevance CASE so the best DB match comes first instead of arbitrary insertion order. Tiers: 0 exact `card_name` match, 1 exact `card_number` or `sku` match, 2 `card_name` LIKE `'query%'` prefix, 3 any row that has a `card_number`, 4 everything else. Added `sku` to the OR-of-LIKEs so users can paste a part number directly. Better DB ranking → fewer AI-fallback calls → less spend AND better autofill quality.

**Agent image OCR — prompt caching on the vision extractor**
- `extractCardInfoFromImage` was sending its big schema + ~2.5k tokens of set-code reference inside the user content on every image call, with no chance of cache reuse. Moved the static instructions to a cached `system` block (`cache_control: ephemeral`) and reduced the user content to `image + "Extract per the schema above"`. Per-game system prompt memoised in-process so we don't rebuild the set-code reference on every call either. Inside the 5-min TTL, subsequent images pay ~10% of the input price instead of full.

## June 27, 2026

### Features

**Import — link graded slabs to raw purchase lots via purchase_id**
- Graded imports (CSV) now accept an optional `purchase_id` column that backlinks each imported slab to its originating raw lot, mirroring `backLinkSlabsToLot`. PSA sub-return re-imports stay tied to their lot so the lot's "Needs Inspection" count stays correct instead of orphaning when the slab arrives. Unknown purchase_ids surface as per-row warnings and the slab still imports unlinked.

**Alerts — grade / cert on stale-inventory tabs + explicit eBay link**
- Both review tabs (eBay stale listings + card show stale inventory) were missing the most important context for telling cards apart: company, grade label, cert number. The eBay tab's only "open listing" affordance was an ExternalLink icon hidden inside the wrapped card name — discoverable but easy to miss.
- Server `getStaleEbayListingsFull` / `getStaleCardShowFull` now LEFT JOIN `slab_details` and return `company`, `grade_label`, `cert_number`, plus `ci.condition` for raw fallback.
- Client adds a shared `GradeCertCell` rendering "PSA GEM MINT 10" with `#145655307` stacked underneath (falls back to "Raw NM" for ungraded, em-dash for neither). New column on both tabs between Card # and Days. eBay action row also gains a dedicated ExternalLink button when the listing URL is present.

### Fixes

**Modal — default `max-w-lg lg:max-w-xl` shrank every wider modal on desktop**
- The mediaQuery-era bump from `max-w-lg` to `max-w-lg lg:max-w-xl` backfired through `cn()`'s `twMerge`: when a caller overrode with `max-w-3xl` the base `max-w-lg` got dropped (good), but the responsive `lg:max-w-xl` survived (different bucket). At lg+ viewports the responsive variant won, capping Record Sale (`3xl` = 768px), Card Detail (`2xl` = 672px), Card Trend (`4xl`), and Add To Card Show (`5xl`) all to 576px on desktop.
- Reverted to plain `max-w-lg`. The 64px we'd have gained on default modals at tablet wasn't worth breaking every page-level modal on desktop. Modals that need to be wider on tablet can pass their own responsive classes and have them work predictably.

## June 26, 2026 — Export + tablet-responsive sweep merged to main

### Features

**Unified Export page (`/export`) — sales / inventory / expenses across CSV, Excel, PDF**
- New `/export` route accessible from the sidebar nav directly under Import, with a Download icon. Step-by-step wizard: dataset → format → filters → download. Each step shows breadcrumbs of prior choices.
- Server: nine generators (3 datasets × 3 formats) sharing CSV / XLSX / PDF helpers. xlsx via the existing `xlsx` dep, pdf via pdfkit (landscape Letter, paginated). Endpoints at `/api/v1/exports/{sales,inventory,expenses}` with zod-validated query params and proper Content-Type / Content-Disposition for browser downloads.
- Sales export: date range + platform filter; full columns (date, card, set, cert/lot, company, grade/cond, qty, platform, sale price, fees, shipping, net, cost basis, profit, currency).
- Inventory export: type (graded/raw/all) + status filter; full columns (id/cert, part #, card, set, #, lang, status, decision, qty, company, grade, condition, purchase cost, grading cost, location, on-show, show price).
- Expenses export: date range + types filter; full columns (id, date, type, description, amount, currency, order #, link).

**mediaQuery branch merged — tablet-width (768–1023px) usability sweep across the app**
- Sidebar collapses to icon-rail at <lg with a slide-in overlay drawer. Floating Menu button (mirrors the AI Agent button at bottom-right); both hide while the sidebar overlay is open so they don't sit on the backdrop.
- 14 list-page headers restacked at <lg: title on row 1, filter pills + search + action button on row 2 with `flex-wrap` and right-aligned. Desktop layout unchanged.
- Minimal-row tables on the heaviest pages (Overall/Slabs, Sales, Listings, Inventory, Grading batch list). Desktop tables hidden:lg:table; sibling 5-col tablet tables with whole-row tap opening the existing detail modal (`SlabDetailModal`, `SaleActionModal`, edit listing modal, `CardDetailModal`).
- Intake receipt parser rebuilt as a responsive grid — 2-col stacked at tablet with inline field labels, 14-col single row at lg+. Same React state and handlers; only layout flexes.
- Dashboard grid breakpoints: Revenue card `grid-cols-2 sm:grid-cols-3 lg:grid-cols-6` (6 metrics no longer stack vertically at tablet); Inventory always `grid-cols-3`; channel tiles (eBay / Card Shows / Other) `grid-cols-1 sm:grid-cols-3`.
- New `FilterDrawer` / `FilterDrawerLauncher` components for surfacing column-header filters that disappear at <lg when desktop tables are hidden. Applied to Sales (Platform + Sold Date) and Listings (8 filters including conditional Company/Grade by tab).
- Pagination footers centered at <lg with `px-28` gutter so floating Menu + AI Agent buttons don't overlap.

### Fixes

**Overall minimal-row used wrong SlabRow grade field**
- The tablet minimal-row table fell back to `row.grade` when `grade_label` was null, but `SlabRow` exposes the numeric grade as `numeric_grade` (matches `Inventory.tsx`). Railway's `tsc -b` caught it where local `tsc --noEmit` had silently let it pass. Swapped to `row.numeric_grade`.

## June 25, 2026

### Features

**Grading — full PSA half-grade support end-to-end**
- PSA does issue half grades (9.5, 8.5, 7.5, 6.5, 5.5, 4.5, 3.5, 2.5); the canonical PSA label maps only had 1.5. Added the missing half-grade entries to all four mirrored maps (`server/utils/grade-labels.ts`, `client/lib/grade-labels.ts`, `client/pages/SubReturns.tsx` `gradeLabel()` and `COMPANY_LABEL_MAP`) using the standard "+" suffix on the lower descriptor (`NM-MT+ 8.5`, `EX-MT+ 6.5`, etc.). Half-grade slabs now stamp with proper canonical labels instead of a bare `PSA 8.5` fallback.

### Fixes

**Catalog reassign silently skipped half-grade slabs**
- `catalog.service.ts reassignCatalogRow` casted grade to `::int`, which would silently drop any half-grade slab (8.5 → 8, miss-match, slab stranded under the old catalog). Cast to `::numeric(4,1)` to match the column type.

## June 21, 2026 — Audit-coverage sweep

### Features

**Audit log — request_id + reason for full mutation traceability**
- Two new `audit_log` columns, both nullable so existing call sites keep working. `request_id` (uuid) is generated once per authenticated HTTP request in `requireAuth` middleware and propagated via `AsyncLocalStorage`, so every audit row written during that request shares the same id — a cascading mutation (delete a `raw_purchase` that unlinks 50 ci rows) can now be queried as one unit: `WHERE request_id = $1`. Indexed for that lookup.
- `reason` (text) captures the "why" for a mutation. Picked up from audit-context by default; `logAudit()` also accepts an explicit override. Agent path populates it as `agent:<tool_name> | user: <last user message capped at 200 chars>` so any agent-driven write is traceable back to the conversation turn that triggered it. Replaces the previous habit of cramming context into `actor_name` ("sandond77 (data restore)").
- Migration 058 adds both columns + `idx_audit_log_request`.

### Fixes

**Audit-log coverage — closed silent-mutation gaps across sales, grading, listings, trades, raw lots, locations**
- 12+ sites across the server were mutating `card_instances.quantity` / `status` (and `sales` / `listings` rows) without calling `logAudit`, making post-incident reconstruction impossible. Two recent incidents (the agent silently selling a 1453-card legacy stash, and the Rayquaza phantom row that crept back from 0 → 1 with no breadcrumb) traced to exactly this gap.
- `sales.service`: `recordSale` partial-split source qty decrement + sold-sibling insert + full-row status flip + listing status flip; `updateSale` qty rebalance (both delta>0 and delta<0 branches including recreated source row); `deleteSale` ci status revert + listing revert.
- `grading-submissions.service`: `addItem` status='grading_submitted' flip; `deleteBatch` legacy-bucket re-credit + non-legacy status revert (gated on actual state change); `removeItem` revert; `relinkItem` old/new ci status flips; `updateItem` legacy qty rebalance; `processReturn` partial-decrement branch; `revertReturn` source restoration; `updateBatch` grading_cost propagation across `slab_details` + recomputed `sales.total_cost_basis`.
- `listings.service`: 5 sites covering `updateSetGroupPrices`, `cancelSingleListing` (listing + ci revert), `cancelSetGroup`, `updateListingsByGroup`, `cancelListingsByGroup`.
- `trades.service`: `createTradeInner` sale.trade_id link + ci.trade_id link; `deleteTrade` per-sale deletion + ci status/trade_id/location restore + listing revert.
- `raw-purchases.service`: `updateRawPurchase` per-row catalog/name/set/number backfill; `deleteRawPurchase` per-row raw_purchase_id unlink.
- `locations.service`: `deleteLocation` per-card location unassign + location deletion; `assignLocation` full ci diff covering location_id + is_card_show + card_show_added_at.
- Every existing sale, slab, and grading mutation now writes an append-only audit row with `before` / `after` snapshots so any past state can be reconstructed from the log alone.

**AI Agent — guard sales against legacy buckets + multi-qty drains**
- Two stacked safeguards after the agent silently sold an entire 1453-card legacy raw stash by calling `recordSale` without a `quantity` arg (recordSale defaults `sellQty` to the full row quantity).
- `record_sale` / `record_bulk_sale` schemas now accept `quantity` and instruct the agent to ask the user for it on any multi-qty source row.
- New `assertQuantitySpecifiedForMultiQty` refuses the tool call when the source row has quantity > 1 and the agent omitted `quantity`.
- New `assertNotLegacyBucket` refuses any agent sale on a `set_code=LEGACY` catalog row — split-and-orphan behavior fragments the stash beyond practical recovery; legacy sales must go through the UI.
- System-prompt rules #10 (legacy) and #11 (multi-qty) added.

**Grading — audit source-row qty changes on return + revert**
- `processReturn`'s partial-decrement branch and `revertReturn`'s source-row restoration were mutating `card_instances.quantity` without calling `logAudit`, which made silent qty drift after a return+revert impossible to trace. Discovered when investigating a phantom raw row that reappeared in the "Needs Grading Submission" widget after both Legend halves were already slabbed and sold: source qty went 0 → 1 with no audit entry. Both paths now log a full before/after.

**Dashboard — Needs Grading Submission widget showed qty=0 stubs**
- `getPendingGradingSub` returned every `status='inspected'` / `decision='grade'` row, including the qty=0 leftovers that `submit_to_grading` leaves behind once a source row is fully consumed. Added a `quantity > 0` filter so the widget only shows rows that actually still need submission.

## June 20, 2026

### Features

**Dashboard — channel tiles show Gross / Cost / Net (not just Net)**
- The eBay / Card Shows / Other tiles previously showed only the net profit. Extended both server (`reports.controller` channel query) and client (`ChannelRow` interface + tile render) so each tile shows a 3-column Gross / Cost / Net breakdown under the sales count. Net keeps the green/red color treatment; Gross + Cost are neutral zinc.

---



### Fixes

**Reorder — table auto-listed every bulk card in inventory, not just tracked alerts**
- `listBulkCardsWithThresholds` FULL OUTER JOINed `card_instances` (filtered to bulk) with `reorder_thresholds`, so any bulk card in stock auto-appeared as a roster candidate. The user got a 100+-row table dominated by cards they never asked to monitor, every row labeled green "Active" (because `AlertStatusBadge` fell through when `is_ignored` and `muted_until` were both null), and the Mute / Ignore / Trash actions correctly hid themselves on no-threshold rows — reading as a bug because the page surface implied every row was a tracked alert.
- Switched to INNER JOIN from `reorder_thresholds` → `card_catalog` so only rows the user explicitly added via "Add Card" surface. Inventory stays LEFT JOINed so `to_grade` / `inbound` counts still render when the catalog row has stock. Every row now has a `threshold_id`, so the actions and status badge are correct without extra fallbacks.

**Sales — eBay "Ship this cert" row hid the bin location**
- The Location field rendered on its own row below "Ship this cert", only when `selectedCard.location_name` was set. A slab without a location quietly dropped the field, easy to miss when prepping a shipment.
- Pulled Location inline next to the cert (graded path) and lot id (raw path), separated by a `·` mid-dot. When no location is assigned, render `No location` as muted italic so the eBay shipping flow always shows the field. Non-eBay platforms keep the original cert-only row.

### Features

**Reorder Alerts — Remove action on every surface**
- `ReorderActionButtons` on the manage page exposed Mute / Ignore / Reset but no Trash, so the only way to drop a threshold was to clear the Min Qty cell. The Dashboard `OrderMoreSection` and `GradeMoreSection` widgets were missing Remove buttons too.
- Added a `Trash2` button to all four surfaces — manage-page Reorder tab + Grade More tab, and the Dashboard Reorder Alerts widget + Grade More widget. Each hits the existing `DELETE /reorder/thresholds/<id>` (or `/grade-more/<id>`) endpoint that the manage page's MinQtyCell already used for its inline clear action.

## June 17, 2026

### Fixes

**Trades — outgoing sale_price double-counted `cash_from_customer`**
- `createTradeInner` distributed `cash_from_customer_cents` across each outgoing card's `sale_price`, but the client already sends `sale_price` as the user's full assigned trade value (i.e. the $125 Gengar includes the $80 Wiglett value + $45 cash that came back together). The server then added the $45 again, storing the Gengar's strike at $170. The Trades list flagged the row Unbalanced because `|$170 − $80 − $45| = $45`, and the slab's net profit reflected the inflated proceeds. The same pattern applied to `cash_to_customer` and incoming `purchase_cost`.
- Store `sale_price` and `purchase_cost` exactly as the client sent them. Cash from / to customer stays on `trades.cash_*_customer_cents` as a ledger memo only — it never lands on a per-card value. Balance check `|out_card_total + cash_to − in_card_total − cash_from| < 1` now reduces to comparing card-only sums on each side (cash terms cancel because they're already inside both stored prices). The Gengar example now stores `$125` and renders as Balanced.

**Sales — FIFO badge ignored grade and condition**
- The Record Sale cert picker rendered a single FIFO badge on the lowest-cert non-set copy across the entire card, so a PSA 8 sale that listed both a PSA 6 (#152584779) and a PSA 8 (#152584780) cert flagged the PSA 6 as FIFO. Same bug on the raw card picker — it flagged `idx === 0` regardless of condition, so an NM sale got pointed at the oldest LP lot.
- Track FIFO per `(company, grade_label)` bucket for graded and per `condition` bucket for raw. Each bucket gets its own badge on the earliest-cert / oldest-purchase non-set copy. Matches the per-grade picker already used in the listing-creation flow.

**Add Slab — `074/071` card-number drift created duplicate catalog rows**
- Auto-fill from a PSA label / pasted card name passed `s.card_number` to `setValue` verbatim and to `/catalog/search` verbatim. When the agent returned `"074/071"` (printed form with denominator), the catalog lookup couldn't match the stored `"074"` row, the badge flipped to "New part", and the user could end up proposing a duplicate catalog entry.
- New `lib/utils.ts` `normalizeCardNumber` helper mirrors `server/src/utils/card-number.ts`. AddSlabForm runs it on the auto-fill `setValue` AND on the catalog/search params so both stay in lockstep with what the server stores.

### Features

**Add Slab — manual part-number search + reuse of the shared catalog picker**
- AddSlabForm rolled its own debounced `/catalog/search` + Create-part badge that only resolved a SKU when card name + set + card number all aligned. There was no way to TYPE a known SKU and pin the slab to it (AddCardForm has that capability via the shared `PartNumberField`). The forked implementation also produced display drift — the inline badge showed `"PKMN-JP-S10A-074"` (agent's uppercase output) while the actual catalog row was `"PKMN-JP-S10a-074"` because the badge re-rendered the agent's returned SKU before the catalog lookup confirmed it.
- Dropped the local `partNumber` / `createdCatalogId` / `showCreatePartModal` state and the embedded useEffect + AddPartModal block. Mounted the shared `PartNumberField` the same way AddCardForm does. The agent's auto-fill now sets `catalogMatch` when `catalog_exists + catalog_id` are present so the existing catalog row is pre-selected. Manual search, "+ Create new", single-match auto-pick, and onSelect form-fill all come for free.

**Slabs — canonical grade-label library + auto-fill on Add / Edit**
- Slab inventory had drift like `"10"` and `"GEM MINT 10"` coexisting under PSA grade 10, splitting the Grade column into separate buckets. CGC and ARS each had multiple in-use formats.
- New `client/src/lib/grade-labels.ts` mirrors `server/src/utils/grade-labels.ts` — same canonical maps for PSA / BGS / CGC / SGC / HGA / ACE / ARS. Add Slab and Edit Slab auto-populate `slab_grade_label` when `grading_company` + numeric grade change (via `getCanonicalLabel`), and expose a `<datalist>` on the input with every option for the picked company (CGC `10 Pristine` vs `Gem Mint 10`, `ARS10+` vs `ARS10`). SubReturns already had its own canonical map + auto-derive fallback so the weak-CSV-match path stayed working without changes.

## June 16, 2026

### Fixes

**Inventory Summary — Part Numbers parent row picked a random instance name; case-only variants over-split**
- The Part Numbers parent picked `displayName = groupRows[0].card_name` which is `COALESCE(ci.card_name_override, cc.card_name)`. For PKMN-JP-S10a-074 (Gengar Dark Phantasma) the first sorted variant was a title-case PSA label, so renaming 4 raw instances to `"Gengar"` had no visible effect at the parent level — the parent stayed locked to the long uppercase PSA label. Level-2 buckets exposed case-only duplicates as separate variants ("2022 Pokemon..." title case vs "2022 POKEMON..." all caps for the same card).
- Server returns `cc.card_name AS catalog_card_name` so the client can prefer the catalog's canonical name on the parent display. New `collapseCaseVariants` runs at the level-2 bucket boundary — groups bucket rows by lowercased `card_name`, sums all qty fields, keeps the longest casing as the display. PSA 10 GENGAR's 74 uppercase + 61 title-case now reads as a single 135-card variant instead of "2 variants".

**Grading — Add Card picker re-exposed already-submitted cards in the next batch**
- The picker's status filter included `grading_submitted`. When a card is added to a batch and submitted, the server creates a sibling ci row at `status='grading_submitted'` for the qty being graded (the source ci's qty drops by that amount). Including `grading_submitted` meant those sibling rows — physically at PSA already — re-appeared in the next batch's search.
- Dropped `grading_submitted` from both pickers (Add Card + Edit Item Replace from Inventory). `purchased_raw + inspected` covers the eligible pool. Also added a `purchase_cost` `$N.NN/card` cell on each search-result row + selected row so the per-card raw cost is visible while picking.

**Dashboard — Avg days at graders read `ci.updated_at` instead of batch submitted_at**
- The Grading Pipeline tile's "Avg days at graders" stat was `AVG(NOW() − ci.updated_at)` over cards at `status='grading_submitted'`. `updated_at` gets bumped by any unrelated row update — the night-before's `decision='grade'` backfill on 221 cards rewound the average to **4d** on a screen where every visible active batch was 12–57d.
- Compute it card-weighted from the `activeBatches` result instead, which already uses `gb.submitted_at` for its per-batch `days_elapsed`. New value matches the visible batches (27d for the sample data vs. 4d before). Dropped the bad expression from the pipeline query.

**Org scoping — listings / locations / trades route handlers read `req.user!.id` instead of `req.dataUserId`**
- Three routers were querying with the session user's id directly instead of the org-owner resolution that `requireAuth` writes to `req.dataUserId`. Org-member sessions could see / mutate the wrong tenant's data via these endpoints.
- Switched every handler in `listings.routes.ts` / `locations.routes.ts` / `trades.routes.ts` to `req.dataUserId`. Matches the rule already enforced by `requireAuth` and stated in CLAUDE.md.

### UI

**Grading — Legacy tab label**
- Dropped the parenthetical "(no lot)" from the Legacy tab — the tab body explains what it covers, and the suffix was duplicating the heading.

## June 15, 2026

### Fixes

**Record Listing — case-only card name variants split a part number into two suggestions**
- The "Search Card" picker in Record Listing grouped suggestions by raw `card_name`, so the same `PKMN-JP-Svg-051` part rendered as two distinct entries: one for "...Charmander" (2 on show / 4 unsold) and another for "...CHARMANDER" (11 unsold). Picking one missed the other casing's copies in the cert step. Same bug existed in the set-listing slot picker.
- `SlabResult.sku` added to the response shape on the client. Both dedupe paths now key on `sku ?? lowercased(card_name)`; the canonical display name is the longest variant in the bucket. Phase 2 (cert picker) filters with the same key extractor, so a "Pokemon" selection collects "POKEMON" certs too.

**Part Numbers — SET column truncated while CARD wrapped, making adjacent rows look like they overlapped**
- All four row levels (single-grade, summary, level 2 bucket, level 3 variant) had `truncate whitespace-nowrap` on the SET cell but `whitespace-normal break-words` on CARD. Long set names like "Venusaur & Charizard & Blastoise Special Deck" got chopped to ellipsis while the matching card name wrapped to 2–3 lines, mismatching row heights and producing overlapping text from the next row.
- Switched all four SET cells to `whitespace-normal break-words` so heights match the CARD column.

**Sales — Edit Sale modal had no way to set/change the linked Card Show**
- When a card_show sale was recorded without picking a show (or against the wrong one), there was no in-app fix: the show couldn't be added later, so any show-grouped report under-counted those sales. Discovered after 4 May 31 sales on the user's account ended up dated Jun 1 with no `card_show_id`, missing the CardCon roll-up entirely.
- Added a Card Show `<select>` to the Edit Sale modal that mounts when `platform === 'card_show'`, reusing the `['card-shows']` query and the auto-fill-date behavior from Record Sale. Wired `card_show_id` through `PUT /sales/:id` — schema accepts UUID or `null` (set-or-clear), service spreads it through the update set, `RecordSaleInput.card_show_id` widened to `string | null`. Backfilled the 4 prod rows: `card_show_id = CardCon`, `sold_at = 2026-05-31`.

**Money inputs — `$` and `,` in price fields broke parsing inconsistently across modals**
- Bare `parseFloat("$38.58")` returns `NaN`, which then propagated through `Math.round(parseFloat(x) * 100)` and either submitted `NaN` to the server or zeroed display sums depending on the codepath. Some modals had their own local `toCents` with the same bug (e.g. `AddToCardShowModal`), others used inline `parseFloat`. Behavior diverged across Sales / Grading / Intake / Inspection / Add to Card Show.
- New `lib/utils.ts` exports `parseDollars` + `toCents` that strip every non-digit / non-decimal char before parsing — mirrors `server/src/utils/cents.ts` so client display matches what the server stores. Every money-field `parseFloat` callsite replaced: Sales (single + bulk + listed/CS price commits + Edit Sale), Grading (purchase_cost, estimated_value, grading_cost), Intake (per-line cost, fx_rate, total_cost_yen/usd), InspectionPanel (purchase_cost), AddToCardShowModal (allValid check). Validation lines that previously used `isNaN(parseFloat(...))` now check `/\d/` so a lone `"$"` still gets rejected — `parseDollars("$") === 0` would otherwise let it through.

**Grading — legacy-reassigned source rows showed `—` decision in the lot view**
- `addLegacyItem` (and the relink-from-legacy path that delegates to it) creates the reassigned source `card_instances` row at `status='grading_submitted'` but never set `decision`, so it landed `NULL`. In the lot view those rows rendered with an em-dash decision next to `qty=0` (or `qty=1` if still out at PSA), reading like a state-machine gap. The parent legacy bucket carried the real `decision='grade'`, but the child row didn't.
- Stamp `decision='grade'` on insert so the row reflects the same intent as the bucket it was pulled from, and matches what `processReturn` already writes when restoring source rows on revert (`status='inspected', decision='grade'`). Backfilled 221 existing rows on prod for the affected user.

## June 13, 2026

### Fixes

**Imports — `card_instances.card_game` always written as 'pokemon' regardless of catalog game**
- All three insert paths in `import.service.ts` (graded CSV, raw purchase, legacy cards) were hardcoded to write `card_game: 'pokemon'` when creating `card_instances` rows. Even though `pokemon_set_aliases` correctly tagged Weiss / Union Arena / Black Clover set codes (SAO, KGL, BCV, SPY, etc.) with the right game, and the resulting `card_catalog` row carried `game = 'weiss-schwarz'` / `union_arena` / etc., the inventory row attached to it was force-stamped Pokémon. Result: imports rendered correctly in the catalog but binned under Pokémon everywhere the frontend filtered on `ci.card_game` (Inventory Summary, Reports, listings).
- Surfaced by a prod user (wanchi) whose entire Weiss Schwarz collection appeared under Pokémon. 80 instance rows + 4 catalog rows reconciled (4 of the catalog rows were also mislabeled as `pokemon` for clearly non-Pokémon cards: Noelle Silva / Miku Nakano / Catwoman / Coco — all updated to weiss-schwarz).
- Fix reads `card_catalog.game` after `getOrCreateCatalogId` resolves and uses that for `card_game`. Falls back to 'pokemon' only when no catalog match exists (legacy import already supports an explicit `card_game` CSV column).

### Features

**Inventory — Add Card / Add Slab now have a dynamic game picker with inline "+ Add new game"**
- Both quick-add forms had hardcoded `<select>` lists (Add Card: pokemon / one_piece / mtg / other; Add Slab: pokemon / one_piece / other) that didn't include Weiss Schwarz, Union Arena, or any user-registered game. The "Other" escape hatch produced rows tagged with the literal string `other`, which was useless — they couldn't be filtered, attributed to a set, or rolled up against any catalog.
- New shared `CardGameSelect` component queries `/sets/games` (same query key as the Catalog page, so the dropdown stays in sync with the rest of the app) and renders one option per registered game. A "+ Add new game…" sentinel opens an inline name + SKU prefix panel that POSTs to `/sets/games` and refetches before assigning the new game to the form — same pattern as `AddPartModal`.
- "Other" removed entirely. Every game must now be registered in `card_games`, which keeps `card_catalog.game` and `card_instances.card_game` aligned on a known vocabulary.

**Slab Detail — cert-uniqueness guards on every write path**
- `processReturn` rejects payloads that reuse a cert within the same return or against any existing slab for the company (catches the May 6 PSA dupe import and the cert 145655318 sub-return collision that produced two slabs from one return).
- `createCard` (Add Slab API) and `updateCard` (Slab Detail edit) now check `(user_id, company, cert_number)` and 409 if the cert already exists on another slab.
- Graded CSV import path checks the same constraint per row inside the existing try/catch so a single bad row doesn't kill the whole import.

**Slab Detail — Personal Collection + Card Show mutual exclusion**
- Personal Collection (intent: not for sale) and Card Show (intent: actively selling) are contradictory. The modal now shows an inline warning when both are toggled and the server still accepts either independently — the warning is purely a UX guardrail.

**Card Number — normalize to numerator-only at every write site**
- Users were typing card numbers as printed on the card (`215/172`, `110/100`) instead of just the numerator. New `normalizeCardNumber` util splits on `/` and trims; applied at every write site (`cards.service`, `catalog.service`, `raw-purchases.service`, `grading-submissions.service`, `import.service`).
- UI placeholders updated: Add Slab "Card Number" placeholder changed from `e.g. 4/102` → `e.g. 4` with hint "numerator only — e.g. 4, not 4/102"; Add Part Number modal got the same hint inline.

## June 11, 2026

### Features

**Edit Line Item — three tabs: Fix Identity, Replace from Inventory, Replace from Legacy**
- The pending-sub Edit Line Item modal used to only let you change Qty / Expected Grade / Est. Value. When a wrong `card_instance` got accidentally linked at sub-add time, the only recovery was deleting the line and re-adding it — losing position and needing to retype every other field. Worse, by the time the sub came back as returned the misidentification was baked into the slab.
- New tabbed UI mirrors Add Card to Batch:
  - **Fix Identity** — auto-fill from a pasted card name, then edits the *existing* linked `card_instance`'s overrides (name, set, #, language) and re-resolves the catalog link via `createCatalogResolver`. Use when the typo is in the identity but the right physical card is linked. Drives the slab's display + catalog attribution on the next return because `processReturn` reads from the source ci.
  - **Replace from Inventory** — single-card picker that points `gbi.card_instance_id` at a different inspected raw card via the new `POST /grading-subs/:id/items/:itemId/relink` endpoint. Restores the old `card_instance` to `inspected` / `decision=grade` (guarded — only flips when current status is `grading_submitted`, mirroring removeItem's guard so a back-linked sold slab can't be clobbered). Moves the new one to `grading_submitted` and clears `location_id`. Validates qty against the new card's available stock minus any other batch items already using it.
  - **Replace from Legacy** — full PartNumberField + legacy bucket picker, same UX as Add Card → Legacy. Uses `POST /grading-subs/:id/items/:itemId/relink-legacy`, which delegates to `addLegacyItem` then deletes the old gbi, restores the old ci, and slides the new line into the old `line_item_num` slot so display order is preserved. Reordered so `line_item_num` capture happens *before* `addLegacyItem` runs — if the bucket-validation throws, the old gbi is untouched.
- Fix Identity gains a **Raw ID** input. Pass `raw_purchase_label` (e.g. `2025R109`) and the server looks up the matching `raw_purchases.id` and re-links the source `card_instances.raw_purchase_id`. Blank string detaches. 404s cleanly if the label doesn't match.
- Replace from Inventory placeholder updated to call out Raw ID search; **Exact** toggle renamed **Exact ID** with a tooltip. The `/cards` endpoint already supported `purchase_id` in both fuzzy and exact modes — this just makes the affordance obvious.
- `relinkItem` rejects terminal-state targets (`graded` / `sold` / `lost_damaged`) so a direct API call can't clobber a slab by silently flipping its status to `grading_submitted`.

**Part Numbers (Inventory Summary) — 3-level hierarchy + In Grading column**
- Same part number with multiple grades + name variants used to render as a flat list of (sku × name × grade) tuples — 5+ rows for a single Slowpoke. Defeats the point of the catalog roll-up.
- New hierarchy on the Part Numbers page:
  - **Level 1**: part number summary (unchanged structure).
  - **Level 2**: one row per `(grade_label, company)` for graded slabs, plus a single **Raw** row if any raw cards exist. Grade rows sort DESC; Raw goes at the bottom. Single-variant buckets render flat inline with no extra chevron; multi-variant buckets show `N variants` with an expand chevron.
  - **Level 3**: `card_name_override` variants under multi-variant buckets, surfaced when level 2 is expanded.
- Added an **In Grading** column. Server's `getInventorySummary` now splits the old unsold bucket: rows at `status='grading_submitted'` (cards in transit to PSA) move to `qty_in_grading` so they no longer inflate the "available stock" count. Invariant `qty_total = qty_unsold + qty_in_grading + qty_sold` verified to hold across every prod row. No other consumer reads `qty_unsold`. Returned slabs continue to count under their `(grade, company)` graded line; the original raw line (now `graded_out=true`, `quantity=0`) contributes 0 — so no double counting.

**Dashboard — Pipeline tile splits Sell-Through into Graded + Raw 50/50**
- Single Sell-Through number replaced with a 2-column micro-stat inside the same tile cell. Computed client-side from `cards.sold.graded / (cards.sold.graded + cards.unsold.graded)` and the same formula for raw. Underneath each %, a small `sold / total` count makes the underlying numbers visible without drilling in. No server change, no row-height change, no layout reshuffle.

### Fixes

**Grading — Edit Legacy form rows misaligned + auto-fill leaves stale catalog match**
- The Replace from Legacy / Add Card → Legacy forms had a Quantity field that drifted out of vertical alignment with the Cost / Card cell next to it whenever the Cost label wrapped to two lines. Grid rows now use `items-end` so the input baselines stay aligned regardless of label height.
- The Auto-fill button populated the form's identity fields but didn't reset `PartNumberField`'s cached match, so the stale lock-in stuck until the user manually clicked the X. Now clears `catalogMatch` + `catalogId` after a successful auto-fill so the field re-resolves against the freshly-filled identity.

**Inspection — returned-graded raw lots falsely reappear in Needs Inspection**
- `raw-purchases.service.listRawPurchases` and `reports.service` both computed a lot's processed count as `SUM(quantity) FROM card_instances WHERE raw_purchase_id = rp.id`. After `processReturn` zeroes the source raw row's quantity (graded_out=true) and creates the new slab `card_instance` with `raw_purchase_id = null`, that sum drops to zero — so a fully-graded raw lot fell back into the Needs Inspection filter on the Inspection page and into the dashboard's `awaiting_intake` gap.
- Verified against prod: every raw lot whose source went through either of the two PSA returns (June 6, 11 lots; June 10, 42 lots) was stuck this way. The bug actually predates migration 057 — the prior hard-delete behavior produced the same zero-row sum — it just hadn't been noticed because the first really large return was the 195-card one.
- Fix adds a slab-from-this-lot subcount to both the SELECT and the HAVING clauses: `+ COALESCE((SELECT COUNT(*) FROM slab_details sd JOIN card_instances src ON src.id = sd.source_raw_instance_id WHERE src.raw_purchase_id = rp.id), 0)`. Slab `raw_purchase_id` stays null so cost-basis reports and raw inventory totals are unchanged. Verified with the same prod query — all 53 affected lots now return processed = card_count.

## June 9, 2026

### Features

**Sub Returns — View Return modal with grade distribution + origin context**
- Returned-sub rows on the list page are now clickable; click anywhere on the row (except the Revert Return cell, which stops propagation so it stays a discrete action) to open a View Return modal styled to match the existing Review Return panel. Eye icon dropped — whole-row click felt more natural.
- New endpoint `GET /api/v1/grading-subs/:id/returned-slabs` joins `slab_details` → `card_instances` → `card_catalog` → original raw `card_instances` (via `sd.source_raw_instance_id`) → `raw_purchases` → `grading_batch_items` for one batch.
- Left pane lists every slab returned by that sub with Card / Cert # / Grade / Label / Raw ID / Expected Grade / Condition / Notes. Right pane shows a per-sub Grade / Count / % summary table (grade DESC, totals row). Expected-grade cell is colored green when the actual beat it and red when it missed. Slabs ordered by `cert_number` ascending so the list reads in natural cert order.

### Fixes

**Sub Returns — Cards column was counting line items, not cards**
- Returned-sub list table column labeled "Cards" was showing `item_count` (count of `grading_batch_items` rows). For a 195-card sub split across ~80 line items it read "80". Mirrored the Grading page pattern: split into "Line Items" + "Total Cards" so both numbers are visible at a glance. `Batch` type gained `total_qty` (already returned by `listBatches`). Select Submission modal subtitle also updated to show both ("N cards · M lines").

**Sub Returns — remap dropdown showed only the card name, slider scrollbar on Card column**
- Remap column options were just card name + line # — same card across two lines was ambiguous. Options now read `#{line} {Name — Set — #card}`. Card column had a horizontal scrollbar because the textarea was fixed-width with overflow; switched to inline `fieldSizing: 'content'` with `overflow-hidden` so it word-wraps and auto-grows. Card column widened from 260px → 325px and Remap shrunk 220px → 155px to balance the gain. Native `<select>` can't render multi-line text in its closed state, so Remap is now an invisible native select overlaid on a wrapped text display — keeps native click/keyboard behavior with full word-wrap on the selected label.

**Sub Returns — Select Submission modal listed newest sub first**
- Returns come back from PSA in submission order so the oldest sub is almost always the next one to record. Submitted batches in the modal are now sorted `submitted_at` ascending (earliest first) and each row shows the submit date next to the batch ID.

## June 8, 2026

### Features

**Dashboard — Today pill on the revenue window selector**
- Added a Today option in front of 30D / 60D / 90D / This Year / Lifetime on the Overview revenue strip. Boundary is calendar-day midnight server-local, not a rolling 24h — matches how a card-show / POS day is read (clean $0 morning, no carry-over from yesterday's afternoon). Server gains a `queryToday` + `channelQueryToday` that hit the same SQL with `sold_at >= todayStart` and reuses the existing `expensesQuery` from-date branch. Response gets a `today` arm at top level and inside `by_channel`. Client added one arm to the `SalesWindow` union, the `wk`-key derivation, and the `SALES_WINDOWS` array — no render changes; the stat-tile grid was already keyed off `windowData`.

**Dashboard — Card Shows by-channel tile shows graded/raw breakdown**
- eBay tile already displayed `N listed · X Graded / Y Raw` but Card Shows only had `N unsold · M total inventory`. `cardCounts` query now also returns `card_show_graded` and `card_show_raw` via the existing `slabCheck` EXISTS pattern. Dashboard renders the new breakdown in place of the old total-inventory line.

**Grading — returned-cert column + status filter tabs on sub detail / list**
- Sub detail items table renders a Returned Cert column only when `data.status === 'returned'`. Server `getBatch` selects the slab's cert number + grade label via two scalar subqueries on `slab_details` (`source_raw_instance_id` matched in scope — kept live by migration 057's soft-convert refactor).
- Sub list header gains All / Adding / Submitted / Returned tabs next to the title (later moved to the right side of the header next to the Start Sub button to match the Intake page's title-left/filters-right pattern). Each tab carries its own count. 'Adding' maps to `status='pending'` which already displayed as "Adding Cards". Empty state text adapts to the active filter.

**Sales — clicking a cert in eBay set sale auto-pulls the whole set**
- Recording a Set Listing sale required adding every cert one by one even though they all share the same eBay listing URL. Picking a graded row now: if `bulkIsEbay && r.listing_url` is non-null, GET `/listings/by-url/all`, add every sibling (deduped against the current cart) in one click. Toast confirms `Added N cards from set listing`. Falls back to single-card add if no URL or the fetch errors. `SlabResult` gained `listing_url`; URL-mode (Listing URL tab) was already a whole-set lookup and is unchanged.

### Fixes

**Sales — recordSale's slab guard + cache invalidation after sale + listings cert search**
- Three connected issues. (1) `recordSale` only checked `card.status === 'sold'`. Confirmed on prod: cert 141640159 had a May-6 card_show sale; audit shows the card was silently reverted to `'inspected'` on May 23 without the sale row being deleted; today a second card_show sale was recorded against the same card. Added a slab-only secondary guard: if `slab_details` exists for this `card_instance_id` and any sale row exists, reject with `"A sale already exists for this slab"`. Raw lots with quantity>1 legitimately accumulate multiple sales so the guard is slab-gated. Prod data for the affected card was fixed via direct UPDATE (`status -> 'sold'`); zero other orphan slabs found.
- (2) Only `['sales']` was invalidated on sale completion, leaving the card-name search, copies picker, bulk search, slab inventory, raw inventory, listings, and dashboard summary caches stale — letting the just-sold cert reappear in the picker on reopen until React Query's own `staleTime` kicked in. Centralized into `invalidateAfterSale()` covering all relevant keys and wired into the single-sale and bulk-sale completion sites.
- (3) Listings page search box matched only against card name. Searching cert `152584770` returned "No listings found" even though the cert was listed under that name. Extended `searchCond` to OR against `sd.cert_number::text`, `cc.sku`, and `rp.purchase_id`. The graded-set CTE gained a `certs_concat` STRING_AGG and matches it under the same ILIKE so set rows surface when any sub-cert matches the query.

**Grading — guard revert-to-inspected updates on batch_item removal (root cause of the May 23 corruption)**
- `deleteBatch` and `removeBatchItem` unconditionally set the linked card's `status='inspected', decision='grade'` when reverting a batch item, regardless of what state the card was actually at. A back-linked sold slab (`decision='already_graded'`, `status='sold'`) that ever passed through a batch and got removed would have its terminal status silently clobbered to `'inspected'` without anyone touching its sale row — producing the exact `sold -> inspected` audit event on cert 141640159 that set up today's double-sell pretext. Added a `WHERE status='grading_submitted'` clause to both UPDATEs so the revert only fires when the card is actually in flight to the grader. Terminal states (sold, graded, lost_damaged) are left alone.

**Sales — single-sale picker skips set-listing certs + auto-jumps on cert match**
- Two footguns in the single graded sale flow. (1) FIFO auto-picked set-listing certs. Detection moved server-side via `is_set_listing` on `/grading/slabs`: TRUE iff the slab's `ebay_listing_url` has at least one sibling active listing for a different card. Same-card multi-qty listings correctly do *not* trip the flag; real cross-card sets are flagged regardless of which card the picker is filtered to. Client renders a rose SET badge alongside any FIFO badge with a rose-tinted card border; FIFO auto-pick uses `firstNonSetCopy`. Clicking a SET row or hitting Continue with a SET selection opens a Modal-driven confirm (rose action button) explaining the orphan-listing risk and offering the Set Listing flow. (2) Typing a numeric cert (3+ digits) that exactly matches a row's `cert_number` now skips the names dropdown and navigates directly to the copies step with the cert pre-selected; SET-cert guard on Continue still applies.

**Sales — strike price re-pulls when switching certs in the picker**
- Auto-fill effect bailed with `if (strikePrice) return`, so the FIFO copy's listed price would set strikePrice once and subsequent cert clicks couldn't update it. User picked a $1,484.99 cert and got the FIFO's $1,169.99 in Strike. Replaced with a `strikePriceDirty` flag that flips true only on user keypress. Auto-fill effects now re-pull on every `selectedCard` / `selectedRawCard` change unless dirty, so picker switches keep Strike in sync and manual edits are preserved. Dirty flag set from the three Strike onChange handlers. Modal unmount-on-close resets the flag naturally for the next sale.

**Grading — lock line + details edits when sub is not pending**
- Two leaks on the sub detail page allowed edits to a locked sub. Per-row trash gate was `data.status !== 'submitted'`, so it still rendered on `'returned'` subs and any future intermediate status. Edit Details button had no gate at all. Both now require `data.status === 'pending'`. For submitted subs the existing Unlock Sub button reverts to pending. For returned subs, unlocking requires reverting the return first (separate flow); the header shows a small *"Locked — revert the return to unlock"* note in place of the gone buttons so the path is obvious.

### Refactor

**UI — every native dialog call replaced with the styled Modal**
- `window.confirm` / `window.alert` / `window.prompt` produce un-styled OS chrome that breaks the dark theme and is generally bad JS practice (blocks main thread, untestable, inconsistent across browsers). Converted the three remaining sites: (1) Sales single-sale set-cert confirm now uses a `setConfirm` state with `'pick' | 'continue'` context so OK does the right thing; (2) Grading Add Card tab-switch warning uses a `confirmSwitchTo` state with a red "Discard & switch" action; (3) Intake `addNewSetForLine` uses a Modal with a styled uppercase input, Enter-to-submit / Escape-to-cancel, and a saving spinner. CLAUDE.md gained a hard rule forbidding native dialogs with rationale and Modal/toast pointers. Codebase verified free of `window.confirm` / `alert` / `prompt` calls.

### Security

**GitGuardian incident — Railway Postgres URL leak**
- `.claude/settings.json` got committed with a literal `postgresql://postgres:<password>@shinkansen.proxy.rlwy.net:22787/railway` baked into one of the auto-allow Bash patterns. GitGuardian flagged it within minutes of push. Credential rotated in Railway (auto-propagated to linked services). File scrubbed in a follow-up commit; `git rm --cached` untracked it; `.claude/settings.json` + `settings.local.json` added to `.gitignore`. Secret still exists in commit `6f08968` history but the credential is dead so it no longer matters.
- CLAUDE.md gained a "Secret handling (non-negotiable)" section: never inline literal secrets anywhere outside `server/.env`; always resolve prod DB via `railway variables --kv` at runtime; tripwire substrings (`postgres://`, `sk-`, `_SECRET=`, etc.) that should pause before any commit; rotate-first recovery playbook.

### Docs

**CLAUDE.md — header layout, filter-pill styling, and dialog rules**
- Recurring back-and-forth on filter placement and button styling (twice in the same session for the Grading page alone) prompted a mandatory pattern in CLAUDE.md. Header is `flex items-center justify-between px-6 py-4 border-b border-zinc-800` — title left, filters + primary action grouped right in a single `flex items-center gap-3` wrapper, modeled on `Intake.tsx`. Filter pills use exact class set: `px-3 py-1 text-xs rounded-md font-medium transition-colors` with `bg-indigo-600 text-white` active / `bg-zinc-800 text-zinc-400 hover:text-zinc-200` inactive. Count spans inside pills use `ml-1.5 text-[10px]` with `text-indigo-200` / `text-zinc-500`. Variations explicitly forbidden.

## June 7, 2026

### Features

**Grading — raw cards are soft-converted on return instead of hard-deleted (migration 057)**
- `processReturn` used to hard-delete the source raw card_instances when all copies were fully consumed by grading. The deletes cascaded two ways: `slab_details.source_raw_instance_id` (ON DELETE SET NULL) nulled out the slab's link back to its origin, and `grading_batch_items.card_instance_id` (FK dropped in migration 055 to even allow the delete) was left holding a dangling UUID. End result: reverted subs came back empty, audit-log re-insertion was needed to put cards back, and `revertReturn` had a 100-line audit-restore branch with edge cases. Worse, even a successful return left the sub detail page empty because the batch_items pointed at the deleted source.
- Migration 057 adds `card_instances.graded_out boolean default false` + a partial index on the true subset, and relaxes `card_instances_quantity_check` from `> 0` to `>= 0` so a fully-consumed row can carry `quantity = 0`. `processReturn` now flips the source to `graded_out=true, quantity=0` instead of DELETE. The source row stays alive forever, slab linkage stays valid, batch_items references stay live, and the sub detail page can JOIN through them for lifecycle display.
- `revertReturn` simplifies dramatically: no more audit-log re-insertion branch. For each batch_item, look up the live source and `UPDATE … SET graded_out=false, quantity = quantity + N, status='inspected', decision='grade'` where N is the count of slabs we just deleted from that source. Slabs are still found via `grading_batch_id` for the delete pass; `source_raw_instance_id` is also valid now (no cascade-to-null), so per-source attribution is exact.
- Filter rules: raw inventory queries now default to `graded_out = false` so soft-converted rows don't double-count against the slabs they produced. `/cards` list endpoint gains an `include_graded_out` opt-in for lifecycle/audit surfaces that intentionally want them. `listCardsGroupedByPart`, the Raw Cards dashboard's `inventoryByType` / `condition` / `pipeline` / `sales` / `turnover` queries, and the global Pipeline's `at_graders` / `unsubmitted` / `unsubmitted_cost` / `avg_days_at_graders` all picked up the filter.
- One-off prod cleanup: sub `26395859` had 11 orphan batch_items pointing at hard-deleted card_instances from before this migration. Restored the 11 sources from the audit-log snapshots with original UUIDs at `graded_out=true, quantity=0`, repointed the 11 slabs' `source_raw_instance_id` back via cert-number ordering, in a single Railway transaction. Sub view shows its line items again with correct slab linkage.

### Fixes

**Catalog — set picker token scoring**
- The Set Name / Set Code combobox in Add Part Number was doing a single substring `.includes(query)` match, so multi-word inputs (e.g. "2025 Taruka Hoppip") returned zero suggestions when the relevant alias only contained "Taruka". Replaced with a small scoring model: 4 pts for full-string substring, 2 for code prefix, 1 per token hit in name or code; pure 4-digit year tokens ignored to avoid year-name pollution; sort score desc, tie-break shortest name.

## June 6, 2026

### Fixes

**Grading — revert of a returned sub actually undoes the return**
- `revertReturn` looked up slabs to delete by `slab_details.source_raw_instance_id`, which has `ON DELETE SET NULL`. When `processReturn` hard-deletes a fully-consumed source raw card (every qty went to grading), the cascade sets every linked slab's `source_raw_instance_id` to NULL. So `revertReturn`'s per-source query returned zero rows, `slabsDeleted` stayed 0, and the per-batch_item `continue` skipped the source-restore step too — while the batch status flip still happened and the success toast still fired. End result: slabs lingered in graded inventory, sources weren't restored, reverted sub came back empty, and the user had to clean up manually.
- Fix: slab cleanup now keys on `grading_batch_id` (preserved through any source-raw deletes), tracking per-source deletion counts for the restore step. Both restore paths (partial-consumption update; fully-consumed audit-log re-insert) now set `status='inspected', decision='grade'` so the sub reopens with its cards visible and re-routable. Locked slabs (sold or listed) still survive and are reported via `kept_slabs`.
- One-off prod cleanup: the `26395859` batch on prod had 11 orphan `grading_batch_items` (lines 1–11) pointing at hard-deleted card_instances from the broken revert. Deleted the orphans and renumbered the surviving 11 items down from 12–22 to 1–11 in a scoped transaction (sandond77 only).

**Grading — Edit Submission Details modal now lets you change the name**
- The Create modal auto-generates a submission name from date + company + tier, but the Edit modal didn't expose it. Once a batch was created you were stuck with whatever auto-name it got. Added a `Submission Name` input at the top of the Edit modal pre-filled with `batch.name`, included in the PATCH body. The server's `updateBatch` already accepts the field; client just wasn't sending it.

**Grading — Add Card to Batch lets you re-add the same card up to inventory qty**
- PSA grades cards under one line item sequentially (one cert, qtys 1-of-N through N-of-N of the same card). If a user has N copies of a card and wants each graded as its own cert, they need N separate line items at qty=1. The Add Card modal hard-blocked re-adding the same `card_instance` with an `alreadyInBatch` filter — once added at qty=1, the card disappeared from search and the user couldn't add another line item for it.
- Client: filter removed. Track per-card_instance qty already in the batch and per-card_instance qty already in the current modal selection. Cap the row's qty input at `inventory − in-batch − pending`. Search result rows show `in batch: N` and `pending: N` chips and disable when the remaining qty hits zero.
- Each `BulkAddRow` now carries a unique `rowId`, so the same `card_instance_id` can appear in multiple selection rows in one add — supporting the workflow where you click the same card 13 times to create 13 separate line items.
- Server: `addItemsBulk` validates total qty across all batch_items for a `card_instance` can't exceed `card_instance.quantity`, combining this call with what's already in the batch. Returns a clear 400 with the remaining qty if over-allocated.

## June 5, 2026

### Features

**Mass Import — Migration Guide + persistent Field Reference sidebar**
- Onboarding gap reported by a beta user: the importer assumed you already knew the schema. New users had no scaffolding to prepare their CSV or understand what each column should contain. Added a Migration Guide card on the upload screen that lists the four import types (Graded Cards, Raw Purchases, Bulk Sales, Expenses), each with a one-line "when to use this" description, color-coded required/recommended field chips, and a per-type Template download link. The chips carry per-field `title` tooltips so hovering any field name surfaces what to put in it.
- New page-level layout splits the Import page into a 3-column main area (75%) and a persistent Field Reference sidebar (25%). Reference is always visible — initial upload state, preview state, and after-result — so users can map columns without losing the field documentation. Uses a CSS Grid with an absolutely-positioned reference Card inside its grid cell, so the row height is determined by the main column alone and the reference fills that height (and scrolls internally when its content is taller). `lg:min-h-[50vh]` keeps the sidebar from collapsing when the main column is short.
- Field Reference content: every mapping target field gets a one-line description (`card_name` → "Full card name as printed. Required for graded + raw imports. For PSA labels, paste the entire label.", `cost` → "Total cost of the order. Use for raw purchase imports (sums per row × quantity).", etc). Grouped by Card / Graded / Purchase / Sale / Listing / Expense / Bulk Sale. On the mapping screen the same descriptions render inline under each active dropdown, and the `<option>` elements carry per-field `title` tooltips for hover.

### Fixes

**Edit Listing — sub-row click opens a per-listing modal instead of a batch editor**
- Clicking a sub-row in the aggregated listings table previously opened the `EditListingModal` in group-edit mode — the modal showed every listing in the rollup and the bottom URL + Price fields would PATCH every one of them. Editing one price rewrote them all. `editRow` state now tracks both the parent row and the clicked `cert`; when a `cert` is provided the modal scopes to just that listing: header reads "1 listing", the listing list shows only the clicked one, bottom URL + Price are pre-filled with that listing's values, and save calls `PATCH /listings/${listingId}` instead of the group endpoint. Delete becomes "Cancel this listing" and routes to the single-listing endpoint. Parent click on a non-aggregated row still opens group-edit (which targets the one underlying listing) and graded set rollups still get the batch flow since a set is one eBay listing with one shared URL + total price.

**Raw Overall — hide graded children from the lot sub-row breakdown**
- The Raw Overall view expanded each raw lot to show its commerce breakdown (raw_for_sale, sold, grading_submitted, graded, lost_damaged). But `graded` children are also surfaced in graded-slab inventory — leaving them in the raw lot view double-counted them visually and was confusing. Added `'graded'` to the sub-row exclusion list alongside `'inspected'` and `'purchased_raw'`. `grading_submitted` stays since those cards are still raw, in flight to a grader.

**Raw listings — aggregate by part number, expand to per-listing details**
- The non-set listings query was grouping raw rows by `sku + condition + platform + currency + list_price + ebay_listing_url`, so two listings of the same SKU at the same condition + price + URL collapsed into one row but anything that varied — different conditions, different prices, different eBay URLs — fanned out into separate rows. A card with one LP / one NM / two NM- listings showed as three rows. There was no way to drill into which underlying listings rolled up since the graded chevron didn't render on raw rows. Now raw rows aggregate by `sku + platform + currency` (matches graded single behavior), so all listings of the same card on the same platform collapse to one row.
- The chevron renders on any row whose `cert_details` has more than one entry, regardless of tab. Raw rows now carry per-listing details: removed the `FILTER (WHERE sd.id IS NOT NULL)` guard on the cert_details `JSON_AGG`, added `condition` and `raw_purchase_label` (the `RP-YYYY-NNN` form) to each element. `CertDetail` on the client picked up both as optional fields.
- Parent row always blanks per-listing fields (Purchase ID, Condition, Platform, Price, eBay URL) regardless of listing count — only Part #, Card Name, # Listed, and # Sold render. Mirrors the graded singles UX where the parent is the summary and the sub-rows are the individual listings.
- Chevron renders on every raw row with at least one listing (was: only when count > 1). Click on the parent row always toggles inline expansion — the edit modal no longer opens on parent click. To edit a specific listing, expand and click the sub-row, which opens the existing `EditListingModal` with per-listing cancel buttons.
- New raw expansion render block matches the graded expansion layout (vertical-line indicator under Part#, indented `Purchase 2026R223` label that mirrors the graded `Cert #...` convention, empty trailing cells so column alignment stays intact). Each sub-row shows the purchase ID, condition, individual price, and individual eBay URL. Platform stays on the parent since it's part of the GROUP BY (each row is one platform).

## June 4, 2026

### Fixes

**Graded Set listings — # Listed / # Sold now count sets, not cards**
- The Graded Set tab's # LISTED column read `COUNT(DISTINCT l.id)` against the listing_group_id rollup, so a 3-card set showed `3` even though it was one set listing — easy to misread as "I have 3 set listings." # SOLD was hard-coded to `0`, so a sold set with the same composition (different physical certs) silently disappeared instead of surfacing on the matching active row.
- Rewrote the query with a two-stage CTE: `per_group` rolls up each `listing_group_id` and emits a sorted **composition signature** (`{name, grade, company}` tuples), `has_active`, and `all_sold` flags. `comp_counts` aggregates by composition: `num_listed = COUNT(WHERE has_active)`, `num_sold = COUNT(WHERE all_sold)`. The display still emits one row per active group — so $375 and $337.50 versions of the same set stay as separate rows — but each row carries the composition-wide counts. The previously-sold Snivy/Servine/Serperior set now surfaces as **# Sold = 1** on the still-active row, and the # Listed column counts sets rather than constituent cards. Cancelled groups are excluded from both counts. Search filter applies against a `names_concat` rollup so any card name in the set matches the whole row instead of dropping non-matching component listings.

**Graded Set listing flow — on-show indicator + non-show first ordering**
- The Set-mode cert picker (separate code path from the single-slab picker fixed earlier) had no on-show indicator. Same UX as the single flow now: card-name search results show an "N on show" badge next to unsold count; cert picker sorts off-show certs first; each cert row displays a fuchsia **On Show** badge when applicable. Manual click still works on any cert — only `takenElsewhere` (already picked in another slot) blocks selection.

**Raw-purchase import — type=raw rows now create matching `card_instances`**
- `executeRawPurchaseImport` only inserted a `raw_purchases` row per CSV line; the matching `card_instances` was never created. Every imported single-card raw order showed up under "Orders → Received" but **zero cards in inventory**, which is what made the Raw Cards dashboard look broken (Raw filter empty, Bulk view only showing the few cards that had been added by hand via the inspection panel). Fix: when `type='raw'`, also `INSERT INTO card_instances` with `purchase_type='raw'`, `status='purchased_raw'`, `quantity=card_count`, the imported cost, language, catalog/override fields, and `raw_purchase_id` pointing back at the new order. Bulk imports are unchanged — bulk is a lot, intake happens later via inspection.
- Local backfill: 13 orphan raw orders (`2025R1`–`2025R2`, `2026R1`–`2026R11`) got their missing `card_instances` rows inserted via a one-shot scoped `INSERT ... SELECT`. Prod was checked and had zero orphans, so no prod backfill was needed.

**Raw Cards dashboard — surface the bulk intake gap**
- New **Awaiting Intake** row in the Pipeline → Orders block, rendered in amber, only shown when `> 0`. Computed server-side as `SUM(GREATEST(rp.card_count − SUM(ci.quantity), 0))` over received raw_purchases, type-filtered like the rest of the panel. So Bulk view shows how many cards from received lots still haven't been split into `card_instances` (e.g. a 50-card bulk that's been partially inspected reports `card_count − sum(quantity)` outstanding). Raw view normally reads 0 once each raw order has its instance. `ordersQuery` was rewritten as a CTE so both `card_count` and per-rp `gap` could be summed in one trip.



**Card Show Inventory · Raw tab — replace inline CS Price input with row-click modal**
- The Raw tab's inline CS Price `<input>` + per-row × button shipped with May 31 didn't match the rest of the app — every other inventory surface uses a row-click → detail modal pattern. CS Price column is now read-only emerald text and clicking the row opens `CardDetailModal` in a new `cardShowMode`.
- `CardDetailModal` gains a `cardShowMode` prop that mirrors `SlabDetailModal`'s card-show behavior: view mode shows a CS Price row in the details grid; **Edit** collapses the form to a single CS Price (USD) input with a "to change card details, edit from Raw Overall" hint so card-show editing doesn't accidentally touch cost / condition / location; the footer's Delete button is replaced by **Remove from Card Show** with a two-step confirm that PATCHes `{ is_card_show: false, card_show_price: null }`.
- Dead code dropped from `Overall.tsx`: `rawPriceDraft` state, `rawPriceMut` + `rawRemoveMut` mutations, `commitRawPrice` helper, and the now-unused `useMutation` / `toast` imports. Pagination footer math (which keys off `cardShowMode && cardType === 'raw'`) is unchanged.

### Features

**AI Agent — `get_card_show_report` tool with multi-day prompt flow**
- Mirrors the existing `/reports/card-show-breakdown/:showId` endpoint as an agent-callable tool, so the agent can summarize a show end-to-end the same way the Reports page does — slab + raw counts, gross revenue, net revenue, total cost basis, profit. Previously the agent could only recite the sales it had personally recorded that session and silently missed anything entered via the browser.
- Multi-day shows get a prompt loop. When the show has multiple days and the agent calls the tool without a `day` arg, the response includes the overall totals **plus** a `days_available: [1, 2, 3]` array and a `note` field instructing the agent to ask the user whether they want the overall report or a specific day. A follow-up call with `day=2` returns just that day's slice. Single-day shows skip the prompt and return overall directly.

**AI Agent — eBay order URL parsing on Record Sale**
- Pasting an eBay order-details URL into the **Order Details Link** field now auto-fills **Order #** from the `orderid` query param. `parseEbayOrderId()` swallows malformed URLs and only fills when Order # is currently empty, so a manually-typed order number isn't clobbered. Wired into both the single-card eBay sale form and the eBay set bulk-review form — one less copy-paste step on every eBay sale.

**AI Agent — `update_sale`, `delete_sale`, `list_card_shows` tools + `card_show_id` filter on `list_sales`**
- The agent could record sales but couldn't edit or remove them. Added `update_sale` (partial update on platform / sale_price / fees / shipping / sold_at / etc.) and `delete_sale` (which routes through the existing service so the underlying card is restored to inventory — graded → graded slot, raw → raw quantity refund).
- `list_card_shows` returns active + past shows so the agent can resolve a show by name without the user having to paste an ID.
- `list_sales` gained a `card_show_id` filter and its default limit was bumped from 20 → 50 (cap 50 → 500). Previously summarizing a show only saw the most recent 20 sales and silently truncated older browser-entered ones — now the agent can pull a full show's worth in one tool call.

### Fixes

**Delete Sale confirmation — wrong label for raw sales**
- The confirmation modal said *"returned to inventory as graded"* even for raw sales. Now keys off `sale.cert_number` (`"graded"` when present, `"raw"` otherwise) so the label matches what the server actually restores when delete is confirmed.

**Listings page — raw rows of same SKU collapsed across conditions**
- Two raw listings of the same card in different conditions (e.g. NM + LP) were merging into a single grouped row because the `GROUP BY` only used `cc.sku + grade_label`. Added `CASE WHEN sd.grade_label IS NULL THEN ci.condition END` to the grouping key so raw rows split by condition while graded rows still group by grade.

**Record Sale on eBay — CS Price input was redundant**
- eBay sales hid the CS Price (per-card sticker) input — Listed Price is the only reference that's relevant on that platform, and showing both was confusing. CS Price still renders on all other platforms.

**eBay listing flow — FIFO auto-pick now avoids card-show certs + click-to-swap**
- When listing a multi-copy graded card on eBay, the cert picker's FIFO default would happily auto-select a cert that was already sitting on the card-show table — easy to miss, and the only way to override was to bump qty up, click the cert you actually wanted, then drop qty back down and deselect the original. Now FIFO sorts `is_card_show=false` first before slicing to `qty`, so the auto-pick skips on-show certs whenever an off-show one is available. Falls through to picking on-show certs only when they're the only option.
- Click-to-swap at limit. Previously clicking an unselected cert when you were already at `qty` was a no-op (cursor-not-allowed). Now it swaps in place — drops the first-inserted entry from the selection and adds the clicked one — so changing your mind is a single click instead of a deselect-then-reselect dance.
- **On Show** indicator surfaces in three places: a fuchsia badge next to the cert number on the per-cert row, an inline "· N on show" tag in the count summary on the cert pick step ("5 unlisted PSA 10 copies · 2 on show"), and an "N on show" badge on each card-name row at the search step so you can see at a glance which titles have show inventory before drilling in.



### Features

**Record Sale modal — set CS / Listed prices without leaving the flow**
- For any sale platform, once a card is picked the details step renders a **CS Price (sticker)** form line above Strike Price. Saves on blur via `PATCH /cards/:id`, updates `selectedRawCard` / `selectedCard` locally so the "CS: $X" summary line above re-renders without a refetch, and invalidates `['sale-raw-search']` + `['card-show-raw']` so other surfaces stay in sync. Helper text underneath notes it persists to the card automatically and is independent of the Strike Price recorded for this sale.
- For eBay sales specifically, a second **Listed Price (eBay)** form line renders next to CS Price (two-column grid on `sm+`, stacked below). Editable: saves on blur via the new `PATCH /listings/:listingId` endpoint, reflects into `selectedRawCard.listed_price` / `selectedCard.listed_price` so the summary re-renders, and invalidates `['sale-raw-search']` + `['listings']`. Disabled with `— no active listing —` placeholder when the card isn't currently listed; empty value is rejected with a toast suggesting the Listings page cancel flow instead of nulling the price.
- New endpoint **`PATCH /api/v1/listings/:listingId`** accepts `{ list_price }` (dollars, coerced to cents server-side). Calls the existing `updateListing` service so an audit-log entry is written. Same shape as the existing group-update endpoint but scoped to a single listing — the new editable form line uses this.
- `listCards` (`/cards`) now exposes `al.id as listing_id` on every row alongside the existing `listed_price`, so the client can target the active listing for a raw card pick. `SlabResult` already had `listing_id` from the slabs query; `RawCardResult` on the client picked it up to match.

**Card Show Raw inventory — inline CS Price edit + remove button**
- Each row in the Raw tab of Card Show Inventory has its CS Price as an editable input (was static text). Type a new value, **Enter** or blur to save (`PATCH /cards/:id`), **Escape** cancels. Negative or non-numeric values rejected; empty clears the sticker to `NULL`. Draft state stays local until commit, so typing is responsive without round-tripping each keystroke.
- New per-row **×** button calls `PATCH /cards/:id` with `is_card_show=false, card_show_price=null` — mirrors how the SlabDetailModal removes a graded card from the show.

### Fixes

**Card Show Inventory pagination — Raw tab read graded counts**
- The pagination footer at the bottom of Card Show Inventory always read from the graded query's `data` object. On the Card Show > Raw tab the graded query is disabled, so the footer either rendered stale graded totals or — worse — clicking **Next** pushed `page` beyond the raw query's actual page count and the table rendered empty rows. Footer now picks `rawData` when `cardShowMode && cardType === 'raw'`, otherwise `data`; the Next button is properly disabled when there's no next page. Tab switching already resets `page` to 1, so no additional sync was needed.

## May 28, 2026

### Features

**Sub Returns rebuilt around a per-cert slot model (PSA CSV-driven)**
- PSA returns one row per physical slab and shuffles the order — the previous one-row-per-sub-line return form fell apart on multi-qty subs and on mixed legacy/non-legacy batches. The form now expands each sub-line of qty N into N independent **slots** (one per physical card). Server `processReturn` accepts a per-cert input array, groups entries by `batch_item_id`, creates one `card_instances` row (qty=1) + one `slab_details` row per graded entry, then decrements the source raw by the entries-in-payload count.
- **Multi-signal CSV matcher.** Replaces the line-number-then-name fallback with a scoring matcher: card name substring (4) + Jaccard token overlap fallback (up to 2), card # match (+3, **−3 on explicit mismatch**), year (1), set token overlap (up to 1.5), language (1), line position (1). Card # is now extracted from PSA's Description column when no separate column exists (PSA's CSV has Cert/Type/Description/Grade/After Service/Images — everything's embedded in Description). Greedy one-to-one assignment by score descending; the −3 mismatch penalty keeps confidently-wrong rows out of the picker. Confidence tiers Strong (≥8) / Good (≥5) / Weak (≥2) / Manual — each row's dot + score is visible in a Match column.
- **Preview + remap without re-upload.** After CSV match, every slot is editable in a wide table: Line · Card · ID · Cost · Exp · Cert # · Grade · Label · Match · Remap · Disposition. The **Remap** column is a dropdown listing every batch item so a mis-assigned slot can be reassigned in memory — no need to fix the CSV and re-upload.
- **Four dispositions per slot:** `graded` (default — creates the slab), `not_graded` (card returned ungraded — creates a new raw `card_instances` row back in inventory with cost = original + grading_cost), `lost` (write-off — consume source, no new row), `not_submitted` (never actually shipped — creates a new raw row with cost = original, no grading fee). Per-row **Ignore (×)** button drops a slot from the payload entirely (qty mismatch — source stays in `grading_submitted` to be handled in a future return). Only graded slots require cert # + grade; the others can submit blank.
- **CSV-import lock + per-row override.** Cert #, Grade, and Label are locked (read-only) once a CSV upload populates them so a user can't accidentally retype PSA's authoritative values. A small lock icon on each CSV-matched row toggles override — 🔒 (locked, default) → 🔓 (amber, editable). Manual rows are always editable.
- **Label dropdown sourced from `server/src/utils/grade-labels.ts`** — the same map the Dashboard's Grade Distribution chart uses. PSA `GEM MINT 10 / MINT 9 / NEAR MINT-MINT 8 / ...`, BGS `PRISTINE / GEM MINT 9.5 / ...` with full half-grade scale, CGC with both pre-2024 (Perfect 10, Gem Mint 9.5) and post-2024 (Pristine 10, Gem Mint 10, Mint+ 9.5) forms in the same list so legacy slabs and new submissions both resolve. ARS has no descriptive labels — UI shows the grade as plaintext. handleConfirm detects grade-inclusive labels (ARS) and skips re-appending.
- **Inputs validated server-side.** Empty `items` array → `400 Return must include at least one item`. Per-graded-item: `cert_number` must match `^\d{1,12}$`; `grade` must be a finite number in `[0, 10]`. Stops a typo from poisoning a half-applied return.

**Grading-cost edits propagate to existing slabs**
- Migration **056** adds `slab_details.grading_batch_id` (UUID → `grading_batches`, ON DELETE SET NULL). `processReturn` stamps it on every slab going forward. `updateBatch` now fans out any `grading_cost` change to every linked slab AND recomputes `sales.total_cost_basis` (via `computeCostBasis`) for slabs that have since been sold — so edit-after-return keeps cost basis correct on held inventory AND historical profit numbers correct on sold inventory. `grading_cost` is coerced to integer cents and validated `≥ 0` before update; comparison uses the coerced value so propagation only fires on real changes. Legacy slabs (created before migration 056) have NULL `grading_batch_id` and stay frozen at their snapshot value — no way to back-fill without traversing the audit log.

**Delete a sub now rolls back everything**
- For a **returned** batch: `revertReturn(skipLockedSlabs: true)` runs first — deletes every slab not currently sold or actively listed and restores the original raw `card_instances` from the audit log. Slabs that are sold or listed stay intact (you'd lose revenue records otherwise) and are reported back as `kept_slabs`. For each restored / still-pending batch_item, the card is then routed: **legacy** (`legacy_source_catalog_id` set) → quantity is credited back to an existing grade-decision stash row under the same bucket (or a fresh stash row is created), then the row is hard-deleted; **non-legacy** → status flips to `inspected/grade-decision` (the previous behavior). Batch row deleted, audit entry written.
- Client surfaces what happened: clean delete → "Batch deleted"; legacy credit → "Batch deleted. N card(s) credited back to legacy bucket."; sold/listed slabs survived → orange warning toast "Batch deleted. X sold, Y listed slab(s) kept in inventory." (6s). `revertReturn` standalone (Revert Return button on the Sub Returns list) now throws a specific 400 — `"Cannot revert — line 5 slab is sold. Unwind first or use Delete Batch."` — instead of silently failing on the dropped FK.

**Add to Card Show — multi-select cap + inspection notes on price step**
- The picker now caps at **5 cards** (down from unlimited) — counter reads `N of 5 selected`, rows beyond the cap dim to 40% with `cursor-not-allowed`. The price step's selected-card cell shows an **Inspection:** line under each raw card: amber notes when `condition_notes` / `notes` are populated, muted italic `no notes recorded` placeholder when empty so it's obvious nothing was captured. Graded cards don't show the line. `/cards` listing now returns `ci.condition_notes` alongside the existing `ci.notes` to feed this.

### Fixes

**`processReturn` FK violation on full-consume returns (migration 055)**
- `grading_batch_items.card_instance_id` had a no-action FK to `card_instances(id)`. When a qty-1 sub-line was fully returned, the original card_instance was deleted — but the FK from the historical batch_item blocked it with constraint `23503`. The same bug existed in the previous single-line code path but rarely surfaced; the per-cert rewrite triggers it on every typical return. Migration **055** drops the FK constraint entirely; the column keeps its UUID value and NOT NULL as a soft reference (which `revertReturn` already looks up via the audit log to restore the original on revert).

**Closed/Returned sub allowed Add Card + re-adding existing items**
- The Add Card and Close Sub buttons rendered on any non-`submitted` batch — including `returned` and `cancelled`. Now they render only when `status === 'pending'`. Submitted batches still show Unlock Sub. The From Inventory picker also filters out any `card_instance_id` already in this batch (read from the React Query cache) so even on a pending batch you can't accidentally re-add the same card.

**Match-column labels misread as no-match for valid CSV matches**
- The Match column was reading "No match (3.0)" for rows that had clearly been populated from the CSV — confusing because the matcher actually had assigned them, just at a low score. Relabeled the bands as **Strong (≥8) / Good (≥5) / Weak (≥2) / Manual (<2)** with colored dots (green / lime / amber / grey), and lowered the assignment threshold to 2 so anything below that stays Manual rather than auto-filling a bad pick.

**Per-cert form columns + Card cell wrapping**
- The form was sized for the old one-row-per-sub-line model. Padding tightened from `px-4` → `px-2` on every non-Card column to free horizontal space; Card column got `min-w-[260px]` and the input swapped to a `<textarea rows={2}>` with `whitespace-normal break-words leading-snug` so full PSA labels wrap to two lines instead of being truncated. Remap dropdown lost its `max-w-36` cap (was hiding most of the card name when closed) and got `min-w-[220px]` on the column header. Three new columns — **ID** (RP-YYYY-NNN), **Cost** (per-card basis, right-aligned), **Exp** (expected grade) — were added so the user can correlate which lots are producing which grades; review modal widened to `max-w-6xl` to fit them.

**Missing migrations 049–054 on local DB**
- Several migrations had never been applied locally — `legacy_source_catalog_id does not exist` was erroring `/cards/by-part`, the Grading tab, and Ungraded Inventory. Applied 049 (rename EN promo set codes to `XX-P`), 050 (split JP `L1` into `L1HG` / `L1SS`), 051 (backfill multi-qty `total_cost_basis`), 052 (add `grading_batch_items.expected_grade`), 053 (seed per-user Legacy catalog buckets), 054 (add `card_instances.legacy_source_catalog_id`). All idempotent — production needs to land them too at deploy time.

## May 26, 2026

### Features

**Legacy bucket workflow — pull pre-Reactor stash directly via the legacy part #**
- The Legacy tab in Add Card to Batch now has two part-number fields that mirror the actual mental model: **Legacy Part #** picks the catalog entry your stash sits under (`set_code='LEGACY'`) — the dropdown shows current stash qty + per-card cost — and **Card Part #** assigns the real card identity for what you're actually grading, which is the part the slab ultimately lands under. No `raw_purchases` lot abstraction in between. Picking a legacy bucket auto-fills language + per-card cost (read-only), and the quantity input is capped by the bucket's remaining stash.
- Server-side: `addLegacyItem` now accepts `legacy_catalog_id`. When provided it finds your existing stash card_instance under that catalog entry (status not in grading/graded/sold), decrements its `quantity` by the pull amount, carries that row's `purchase_cost` onto the new grading row, and uses the real `catalog_id` as the slab's destination part. No phantom lot created. Leaving the field blank falls back to the original phantom-lot behavior for one-off backdated cards.
- Cost-basis flow is automatic: stash `qty × purchase_cost` is the bucket's reported raw cost (e.g. `1000 × $10 = $10,000`). Pull 1 → stash becomes `999 × $10 = $9,990`, grading row carries `1 × $10` in flight. Return → slab carries `1 × $10`. Standard status-based report rollups handle the rest — raw cost shrinks, graded cost grows, total cost basis stays equal to original spend. Nothing to chase; the stash row is the single source of truth.

**`GET /api/v1/catalog/legacy-buckets`**
- New endpoint returning the user's legacy catalog entries (`set_code='LEGACY'`) with their aggregated stash snapshot — `stash_qty` (sum of child `card_instances.quantity` for rows that haven't moved to grading/graded/sold) and `per_card_cost` (from the largest stash row). Powers the Legacy Part # dropdown.

**Legacy cross-tally on grading return**
- The slab that comes back from grading lands under its real `catalog_id`, but the legacy bucket it was pulled from also needs to see "1 graded" so its lifecycle counts add up. Migration **054** adds `legacy_source_catalog_id` to `card_instances` — a nullable FK back to the legacy catalog entry. `addLegacyItem` stamps it on the new grading row at submit; `processReturn` copies it onto the new slab. The per-catalog grouping in `cards.service.ts:listCardsGroupedByPart` now does a cross-tally: for any row with `status='graded' AND legacy_source_catalog_id` set, the slab's quantity is also added to that legacy bucket's `returned_count`. Total inventory counts under the slab's real part are unchanged — this is a tracking dimension on top, not a duplicate inventory record.
- End state in the inventory view: a legacy bucket shows `to_grade_count` shrinking as you pull, `returned_count` growing as slabs come back — even though those slabs themselves now live under their proper parts. Cumulative legacy pulls visible at a glance.

**Returned column on To Be Submitted**
- The "To Be Submitted" inventory page now shows a **Returned** column alongside Total / To Grade / Submitted / Sold. The data was already computed (`returned_count` on the group rollup) — just exposed in the UI. Sortable like the others.

**Legacy picker / pull scoped to `decision='grade'` only**
- Cards on the same legacy bucket but marked for raw sale (`decision='sell_raw'`) were inflating the dropdown's "left" count and could be accidentally drained by a grading pull. The picker query (`/catalog/legacy-buckets`) and the pull-side stash finder in `addLegacyItem` both now filter to `decision='grade'`, so raw-sale inventory stays out of the grading flow.

**Bulk Add to Batch — up to 10 cards per submit (From Inventory tab)**
- Add Card to Batch's **From Inventory** tab now accepts multi-select. Search-result rows click into a Selected list (max 10) instead of replacing a single pick. Each selected row has its own inline **Qty** (bounded by that card's available quantity), **Expected Grade**, and **Est. Value / Card** inputs plus an `×` remove button. Submit button reads `Add N to Batch` and posts the whole list at once. Picking the same card twice is rejected — the per-row Qty field is the right knob for multiple copies.
- New endpoint `POST /api/v1/grading-subs/:id/items/bulk` accepts `{ items: [{ card_instance_id, quantity, expected_grade?, estimated_value? }, …] }`. Server validates duplicates and the 10-item cap, then runs the same per-item logic the single-add endpoint uses (status flip to `grading_submitted`, line_item_num assignment, location cleared). Modal widened to `max-w-2xl` to fit the row layout. Legacy (no lot) tab is unchanged.

**Auto-recalc per-card cost when inspection-line qty changes (single-line lot)**
- After relaxing the R-purchase qty=1 rule, changing an inspection line's quantity from 1 → 2 left the line's `purchase_cost` at the lot's full total (e.g. lot total $131.13, line qty=2, cost/card still $131.13) — even though the avg/card displayed elsewhere correctly recalculated to $65.57. `updateInspectionLine` now auto-derives `purchase_cost = round(lot.total_cost_usd / lot.card_count)` when the user changes qty on the **only** line of a lot and doesn't explicitly pass a new `purchase_cost`. Multi-line lots are left alone so custom per-line allocations (e.g. one chase card at $50 + commons at $1) aren't clobbered. Explicit `purchase_cost` in the request is always respected.

**R-purchase qty=1 invariant relaxed**
- The May 18 rule that forced R (single-raw) purchases to `card_count = 1` and rejected any inspection-line qty != 1 turned out to be too rigid in practice. Removed the four server-side hard rejects (`createRawPurchase`, `updateRawPurchase`, `addInspectionLine`, `updateInspectionLine`) and the B→R conversion block. The Intake form's # of Cards / Quantity Received / multi-line row qty inputs are no longer read-only for raw type. Switching a line from Bulk to Raw no longer snaps qty back to 1. A soft warning ("Bulk (B) is recommended for >1 card") with an amber input border appears whenever an R-type line has qty > 1, but it's just a UX hint — submit isn't blocked.

### Fixes

**Bulk Add to Batch — column headers + clearer placeholders**
- The first cut of the bulk picker labelled each row's inputs with placeholder text only ("Qty", "Grade", "$ / card"). "$ / card" read like cost-per-card rather than the estimated graded value. Added a header strip above the rows (`Card / Qty / Expected Grade / Est. Value / Card`) so the columns are labelled once, and the inputs use neutral hints (`1`, `e.g. 9`, `0.00`) that don't conflict with the headers.

**Part Numbers — `GRADE` column counted raw sub-rows as grades**
- A part with multiple raw sub-rows (e.g. two raw lots of the same card at different conditions) was rendering "2 grades" in the GRADE column even though `grade` is `NULL` on both — the multi-row summary did `groupRows.length` unconditionally. Now counts only sub-rows where `grade IS NOT NULL`, renders `—` when none, and pluralizes correctly (`1 grade` vs `2 grades`). Also cleaned up the GRADER cell so placeholder `—` company values don't appear in the comma-joined list.

**Sub detail header — `Cards` split into `Line Items` + `Total Cards`**
- The header pill labelled `Cards: N` was rendering `data.items.length` (line-item count). Renamed to `Line Items` for clarity and added a separate `Total Cards` pill showing the sum of per-line quantities (the actual physical card count). Server `getBatch` now exposes `stats.totalQty` alongside the existing cost stats.

**Edit Line Item — qty edit for legacy-sourced lines now pulls/returns from the bucket's stash**
- The Edit Line Item modal was capping qty at the line's `available_quantity`. For a card pulled via the Legacy tab the underlying `card_instance.quantity` equals what was originally pulled (often 1), so the max stayed `1` and there was no way to grade more without deleting + re-adding. The modal now uses `available_quantity + legacy_stash_remaining` as the cap for legacy-sourced lines and reads `… — N in bucket` in the label. On save, the server moves the delta between the stash row and the line's card_instance: increase qty → pull from stash and grow the line; decrease qty → return to stash. The grading_batch_items row updates atomically with both sides; stash-row updates are logged to the audit table. From-Inventory lines behave the same as before.
- Required to expose two new fields on each batch item from `getBatch`: `legacy_source_catalog_id` and a subquery-computed `legacy_stash_remaining` (sum of grade-decision stash rows under the legacy bucket, status not in terminal states).

**Legacy tab — Auto-fill (paste card name → AI parses fields)**
- After redesigning Card Part # to use `PartNumberField`, the paste-anything entry from the old bespoke search was missing. Added an **Auto-fill** input + button at the top of the Legacy form (same `/agent/auto-fill` endpoint Add Slab uses). Paste a PSA-label-style card name like `2024 Pokemon Indonesian SV-P Promo 154 Pikachu` and the agent parses it into Card Name / Set Name / Card # / Language; the `PartNumberField` below then auto-resolves against the catalog. If no match, the "+ Create new part #" affordance opens `AddPartModal` pre-filled with the parsed fields.

**Legacy tab — Card Part # picker redesigned to match Add Card / Add Slab**
- The bespoke search input + separate "Generate part" badge in the Legacy tab were confusing — the dropdown's "click Generate part" hint *looked* like a button but wasn't, and the actual Generate-part button sat in a banner that was often hidden behind the dropdown. Replaced both with the shared **`PartNumberField`** component (the same one [`AddCardForm`](client/src/components/inventory/AddCardForm.tsx) and the part-resolver on [`AddSlabForm`](client/src/components/inventory/AddSlabForm.tsx) use). Card Name / Set Name / Card # / Language now drive the part lookup directly; if no match, a "+ Create new part #" affordance opens the full `AddPartModal` (with SetCombobox, set-code resolution, and the complete language list) pre-filled from those same fields. Created parts auto-select back into the form. Consistent UX with every other part-creation flow in the app.

**Add Card to Batch — Legacy required, expanded languages, Strict Match, hidden picker filter bug**
- **Legacy Part # is now required** in the Legacy tab. The optional fallback was confusing — leaving it blank silently dropped into the phantom-lot path. Submit is blocked unless a bucket is picked; the placeholder reads `— Pick a legacy bucket to pull from —`.
- **Language dropdown** in the Legacy tab now matches `AddPartModal`'s full list — adds **ID** (Indonesian) and FR/DE/IT/ES/PT/PL/NL/RU/TH alongside the existing EN/JP/KR/ZH-TW/ZH-CN, with clearer labels (`EN — English`). Picked legacy entries with non-EN/JP/KR/Chinese languages now render correctly in the dropdown instead of falling back to a wrong value.
- **Strict Match checkbox** under the From Inventory search — same pattern as Sales/Listings. When ticked, passes `exact=true` to `/cards` so e.g. `2026R2` won't pull in `2026R20`/`2026R248`.
- **Long-standing schema gap fixed:** `cardFiltersSchema` didn't include `decision`, so the `decision='grade'` / `decision='sell_raw'` params Grading/Sales/Listings have all been sending were being silently stripped by Zod. The decision filter actually applies now.
- **Grading picker status filter broadened** to include `purchased_raw`. Grade-decision cards that hadn't been promoted to `status='inspected'` yet (e.g. mass-imported rows that bypass the Inspection Panel) are findable instead of needing a manual delete-and-re-add as a workaround.

### Reverted

**Lot-based legacy bucket picker (`45bd2bf`)** — the original first cut required maintaining a separate `raw_purchases` lot per legacy catalog entry with its own `card_count` and `total_cost_usd` decremented on return. The lot abstraction didn't fit — the catalog entry alone is the natural bucket and the stash card_instance is the natural source of truth. Migration 053 (per-user EN/JP legacy seed) and the auto-relink on grading return (set_code='LEGACY' detection) were both kept since they're still useful for the simpler model.

---

## May 23, 2026

### Features

**Legacy part numbers — sentinel buckets for unnumbered / orphan raw cards**
- Convention for cataloging legacy raw inventory (vintage cards, cards already in subs that were never in the system) without trying to catalog each one properly. Create one per language with **Set Code = `LEGACY`** in the Add Part modal — you'll get `PKMN-JP-LEGACY-…`, `PKMN-EN-LEGACY-…`, etc. The raw rows you add against them carry their own purchase cost, so submitting them to grading and bringing them back keeps cost basis intact.

**Auto-relink on grading return when source was bucketed under a legacy part**
- Previously the grading-return flow only re-resolved a card's catalog link if the raw was completely unlinked (`catalog_id IS NULL`). Cards intentionally linked to a legacy bucket stayed on the legacy bucket forever, so a slab that came back with a corrected name would still display under `PKMN-JP-LEGACY-…` instead of its real part. The return resolver in [grading-submissions.service.ts:453](server/src/services/grading-submissions.service.ts#L453) now also fires when the source is linked to a `set_code = 'LEGACY'` catalog row (case-insensitive). If the resolver finds a real match the new slab picks up that catalog_id; if not, the legacy link is preserved (no silent drop to unlinked). Cost basis flows through `card_instances.purchase_cost` exactly as before — only the catalog pointer changes.

### Fixes

**Grading sub detail page 500 — missing `expected_grade` column**
- `GET /api/v1/grading-subs/:id` selected `gbi.expected_grade` ([grading-submissions.service.ts:99](server/src/services/grading-submissions.service.ts#L99)) and the TypeScript type declared it, but no migration ever created the column on `grading_batch_items`. Any DB that didn't receive an out-of-band ALTER hit `column gbi.expected_grade does not exist` → 500 the moment you clicked into a sub (the list page didn't reference the column, so subs looked fine until you opened one). Migration **052** adds `expected_grade NUMERIC(4,1)` (matches `slab_details.grade` precision so half-grades round-trip) — idempotent via `IF NOT EXISTS`, existing rows get `NULL`.

**Inspection Line modal — Already Graded UX cleanup**
- Two friction points when back-linking an existing slab to a lot via the inspection-line modal:
  - The **Condition** dropdown was still shown for the Already Graded decision even though a slab's condition isn't meaningful (and the submit handler ignored it). Now hidden whenever Decision = Already Graded; the Decision dropdown takes the full row. Condition state is preserved if you switch back to Sell Raw / Grade.
  - **Editing an existing `Grade` / `Sell Raw` line and switching it to Already Graded failed** with "Only 0 cards remaining in lot" — the original line still occupied its slot during the back-link's capacity check. The edit flow now deletes the original line first (via the inspection-line delete endpoint) before posting the back-link, freeing the slot. Same delete-then-post pattern the existing `_replace_slab_id` swap uses.

**Add Part — `no card # (unnumbered)` left the Part # field blank**
- `autoSku` short-circuited to empty whenever the unnumbered checkbox was ticked, so creating a sentinel like `PKMN-JP-LEGACY` produced no SKU at all (saved as `sku = NULL`, displayed only via the synthesized `… (no #)` label at render time). For real bucket parts you want an addressable SKU. The generator now substitutes a normalized form of the **Card Name** for the missing card-number segment — `Legacy Cards` under set code `LEGACY` → `PKMN-JP-LEGACY-LEGACYCARDS`. Normalization is `[A-Z0-9]`-only, uppercase, truncated to 24 chars; if the name yields no ASCII chars the SKU falls back gracefully to `prefix-lang-setcode`. The Part # field also updates live as you type the Card Name now (previously the name didn't influence the SKU at all).

---

## May 22, 2026

### Features

**Card show inventory can be cross-listed on eBay**
- The eBay listing picker excluded any card flagged `is_card_show` (graded single + set modes), so a card sitting in card-show inventory couldn't also be listed online. Removed that exclusion — card-show cards now appear in the listing flow and can be cross-listed. The raw-card listing path already allowed it; this brings graded in line. A card stays in card-show inventory while listed (true cross-listing); only personal-collection and already-listed copies remain excluded.

**Part-level reassign — move a whole part's cards at once**
- The existing Reassign only moved one grade-row at a time and was reachable solely from a multi-grade part's expanded sub-rows — so consolidating a mis-filed part meant repeating it row by row. Edit Part now has a **Reassign** button: pick a target part and *every* card under the current part (raw + graded, all grades) moves in one action via the new `PATCH /catalog/reassign-part`. Afterward it reports how many cards moved and offers to delete the now-empty source part. Makes the "A different part number already exists with this Set + Card #… Use Reassign" error actionable instead of a dead end.

### Fixes

**Catalog page crash — `M.map is not a function` after opening Add Part**
- `AddPartModal` shared the React Query cache key `['card-games']` with the catalog page's game queries but fetched a different endpoint: `/card-games` returns `{ data: [...] }` while `/sets/games` returns a bare array. Opening the modal overwrote the shared cache with the object shape, and the catalog page's `gameOptions = gamesData.map(...)` then ran `.map` on an object → hard crash (recovered only on page refresh). `AddPartModal` now uses `/sets/games` like every other consumer, so the cached shape is consistent.

**Edit Part modal — broken "Set" field in custom-set mode**
- The custom set-code input carried both `w-full` (from the shared input class) and `w-28`; Tailwind's `w-full` wins, so the input took the whole row and squeezed the set-name input into an unusable sliver. Stripped `w-full` from that input.

**Add Slab — "no card #" didn't surface the part-number resolver**
- Ticking "no card # (unnumbered)" didn't re-run the catalog lookup (the `unnumbered` flag wasn't a resolver dependency, and clearing an already-empty field is a no-op), and the resolver only offered "Create part" when a card number was present. So unnumbered cards never got a Create-part badge — you had to type a digit and delete it to nudge it. The resolver now reacts to the unnumbered toggle and offers Create part for unnumbered cards; the create modal opens with "no card #" pre-ticked.

**Graceful shutdown — faster, cleaner deploy rollover**
- The SIGTERM handler called `server.close()`, which ignores idle keep-alive sockets — so the old container always waited the full 10s hard timeout before exiting. Added `server.closeIdleConnections()` so the close callback fires immediately, and the pg pool is now drained on shutdown. The old container exits 0 promptly, well inside Railway's grace window.

---

## May 19, 2026

### Fixes

**Import card-number parser — wrong SKU on PSA labels with numeric set names**
- Labels like `2023 POKEMON JAPANESE SV2a-POKEMON 151 168 CHARMANDER` were getting stamped as `PKMN-JP-SV2a-151` because the parser took the **first** 3-digit match — and "Pokemon 151" (the set name) contains `151`. The actual card number is `168` (PSA labels always put the card # right before the card name). Switched `threeDigit` / `twoDigit` matchers to use the **last** match. Going forward, new imports are correct; existing rows with bad SKUs (Squirtle, Charmander stuck at `-151`) need a manual fix via the Part Numbers manager.

**Card Trend — "No data" on cards with short canonical names**
- Trend was joining strictly by `card_instances.catalog_id = seed.catalog_id`. When imports produced duplicate catalog rows for the same physical card (e.g. canonical `"Squirtle"` + full PSA-label variant `"2023 Pokemon Japanese SV2a 170 Squirtle…"` sharing the same SKU), the search returned one row but instances were linked to the other → empty trend. Joins now OR-match across four arms: `catalog_id` ∪ `sku` ∪ `(set_code + card_number)` ∪ `card_name_override ILIKE seedName`. Same fix on the cost-history side.

**Card Trend — x-axis label crowding**
- Sales clustered on close dates were piling labels on top of each other (`Dec 24 25`, `Mar 26 Apr 26` etc.). Added `minTickGap={60}` + `interval="preserveStartEnd"` so the renderer skips ticks until each label has ~60px of breathing room. First/last dates always preserved so the range is still readable.

**Raw Overall sub-rows — commerce-only**
- Expanded lot sub-rows were including transient `inspected` and `purchased_raw` workflow states, cluttering the view. Now only commerce-relevant statuses (`raw_for_sale`, `sold`, `grading_submitted`, `graded`, `lost_damaged`) appear in the breakdown.

---

## May 18, 2026 (PM)

### Features

**$0 sales are valid (giveaways / total losses)**
- Every price validation across the sale flows relaxed to reject only empty / NaN / negative — `0` is now an accepted value. Covers single Record Sale (raw + slab), bulk cart sticker, bulk review final, and the bulk eBay total-strike field. Server `/sales/batch` `sale_price` schema flipped from `.positive()` → `.nonnegative()`. The sticker→final cascade in review also respects an intentional `0`.

**In-app re-add confirm**
- Replaced the native browser `window.confirm()` with a proper Reactor-styled modal when re-adding a raw lot that's already in the bulk-sale cart. Sits on `z-[60]` over the parent Record Sale modal with a backdrop click-away. Same content (`X is already in the cart (N of LOT). Only add another if a second copy sold at a different price.`) just without the OS chrome.

### Fixes

**Bulk-sale Review & Confirm button flicker / silent disable**
- Disabled state was evaluated on every render, so intermediate keystrokes (e.g. emptying a field to retype) flipped the button off mid-typing — making it look permanently broken when in fact a single off-screen row had `0` or empty `final`. Validation now runs on click; the button stays enabled, and clicking with invalid data toasts the offending card names (`Missing final price: Chespin`). The earlier diagnostic `console.warn` is gone.

**Record Sale — stale Sell qty silently sold whole lot**
- `rawSaleQty` persisted across `selectedRawCard` changes. If you typed `5` for a 5-card lot then picked a different lot via raw-select, the input still held `5`. When the new lot's quantity matched, validation passed and `sellQty == card.quantity` skipped the split path → whole stack flipped sold. `rawSaleQty` now resets to `1` on every `selectedRawCard.id` change.

**Bulk-sale re-add visibility**
- "in cart ×N" amber badge on the raw search-result row when the lot already has cart entries — clicking pops the new confirm prompt. Multi-add still available for cards that legitimately sold at different prices.

---

## May 18, 2026

### Features

**Bulk sale — multi-add per source lot**
- A single B-lot can now be added to the bulk-sale cart **multiple times**, one entry per discrete sale, each with its own price. Solves the "two Piplups sold at $15 and $5 got averaged to $10" problem — the prior cart forced one consolidated row with one price field. New `cart_entry_id` keeps React keys + edit helpers stable across duplicate source IDs. Cross-entry validation: cart-row qty input, Add button on the search list, and the Review Sale button all use the per-source sum (`sum of all cart entries for source X ≤ X.lot_quantity`). Warning reads "Each lot's cart qty must fit within its remaining inventory."
- **Record Sale always shows Sell qty for raw** (read-only when lot=1) so users can see/confirm what's about to flip sold. Was hidden whenever the picked lot had only 1 card left.

**Strict search**
- New **Strict Match** checkbox in the bulk-sale search panel. As the catalog has grown, the default `ILIKE '%term%'` fuzzy match returns too many false positives when you know the exact value (e.g. `2026R2` matched `2026R20`, `2026R248`…). Strict mode switches to case-insensitive whole-term equality across the same searched fields (card name, set name, cert #, purchase_id). Server `/cards` accepts `exact=true`.

**R-purchase invariant: single card always qty=1**
- Domain rule: R-type purchases represent one card; only B (bulk) and L can carry qty ≥ 1. Enforced everywhere — `createRawPurchase` + `updateRawPurchase` reject `card_count != 1` for type='raw' and block in-flight B → R flips when child quantities already exceed 1. `addInspectionLine` / `updateInspectionLine` reject `quantity != 1` on raw parents. Client `Intake.tsx`: # of Cards input + Receive modal Quantity + multi-line row qty input all read-only/grayed for raw, with type-flip snapping qty back to 1.

**JP set codes — L1 split**
- Added `L1HG` (HeartGold Collection) and `L1SS` (SoulSilver Collection) as standalone codes; legacy `L1` preserved for already-imported data (to be reclassified by hand). Migration 050 seeds both for every existing JP user.

### Fixes

**Cost basis math**
- `computeCostBasis()` now multiplies `purchase_cost × quantity` (+ grading_cost) instead of returning per-card cost as-is. Every multi-qty raw sale was writing one card's basis into `sales.total_cost_basis`, overstating profit by `(qty - 1) × per_card_cost`. Slabs are always qty=1 so no-op for graded.
- **Migration 051** backfills `total_cost_basis` for every existing sale whose linked `card_instance.quantity > 1`.
- **Edit Sale qty edit now recomputes basis** and writes it back — without this, a sale edited from qty=11 down to qty=1 kept the original $42 basis and the Net column went wildly negative.

**Bulk sale qty payload — "sold whole lot" bug**
- Cart was submitting `quantity: item.quantity > 1 ? item.quantity : undefined`. When you added a B-lot to the cart (default cart qty=1), `undefined` got sent, and server's `recordSale` defaulted to `card.quantity` (full lot count) — flipping the entire stack sold. Always send the cart qty now.

**Display alignment — totals everywhere**
- Sales list `Raw Cost` cell now multiplies `× qty` so all money columns are sale-totals (was per-card, mismatched against per-sale Strike/Net).
- Raw Overall lot-aggregate main row uses `raw_cost × totalQty`; single-instance main row uses `raw_cost × first.quantity` (NetCell + RoiCell follow). Sub-rows on expanded lots stay per-instance as the granular view.
- Bulk-sale cart + review steps show `total — ≈ $X.XX per card` hint under multi-qty price inputs.
- Bulk-cart warning text reads "total per line, not per card."
- Sales `Grade / Cond.` column shows `Raw NM` for raw rows to match the `PSA GEM MINT 10` format on graded rows.
- Sales `Qty` column is now sortable.

**Record Sale — Listed price cue**
- `/cards` was returning `is_listed` but never the actual `list_price` from the active-listing subquery, so the `Listed: $X` line in Record Sale never appeared. Subquery now selects `list_price` and exposes it as `listed_price`.

**Form glitch — empty-string location_id blocks Add Slab / Add Card**
- The Location `<select>` emits `''` for "— No location —", but the Zod schema was `z.string().uuid().optional().nullable()` — `.optional()` only allows `undefined`, so `''` failed `.uuid()` and quietly blocked submit with a confusing focus highlight on the (supposedly optional) field. Preprocess `''` → `undefined` before the uuid check.

**Docs**
- `CLAUDE.md` corrected: `card_instances` is hard-deleted (no `deleted_at` column — dropped in migration 014). The stale soft-delete claim led to a 500 yesterday when a new sales subquery filtered on the phantom column.

---

## May 17, 2026

### Features

**Lot-quantity invariant — single source of truth**
- **Edit Sale qty rebalances the lot.** Changing a sale's quantity now finds the source sibling in the same `raw_purchase + condition + catalog` and shifts the delta between them, so the lot's original inspection-set total stays constant. If the whole lot had been sold off, shrinking a sale recreates a `raw_for_sale` sibling for the leftover. Increases beyond `source.qty` are rejected.
- **Quantity is no longer freely editable.** Removed the Quantity input from the shared `CardDetailModal` — qty is set at intake/inspection and only changes through sale splits. Server `cards.updateCard` strips any `quantity` from the patch payload as defense-in-depth.
- **Dynamic max-bound validation in Edit Sale.** Sales list now returns `lot_available_qty` (sum of non-sold sibling qty in the same lot via correlated subquery). Modal shows max in the label, live inline error, live preview ("Will pull 2 more from the source lot" / "Will return 1 to the source lot"), and disables Save until valid.

**Raw Overall — Total / Unsold / Sold columns**
- Replaced the single Qty column with three (Total / Unsold / Sold, 65px each). Lot mainrows sum across siblings; single-instance rows put qty in the matching column; sub-rows under expanded lots do the same. Much easier to scan than the prior crammed `10 (3 sold · 7 left)` cell.

**Raw Overall — flat-tab lot grouping**
- All flat tabs (All / Unsold / Sold / For Sale / To Grade / Submitted) now group consecutive rows by `(raw_purchase_label, condition)`. Lots split by partial sales render as one main row with aggregate totals + a chevron to expand the underlying instances. Single-instance lots render unchanged.

**Sales page**
- **Qty column** added to the sales table.
- **Grade / Cond. column** added (was missing for raw sales).
- **Bulk sale modal** now has a per-item Qty input (with `1 ≤ qty ≤ lot_quantity` validation) when the picked card is a raw lot with multiple copies.
- **Bulk sale pre-flight check** lists every already-sold card in the cart by name in the 409 error, instead of failing mid-loop and leaving the batch partially committed.

### Fixes

**Numeric input rounding (cents)**
- App-wide swap of `type="number" step="0.01"` → `type="text" inputMode="decimal"`. Browsers were snapping `175` → `174.98` on scroll. Affects every price/cost input that feeds `toCents()`.

**Raw Overall**
- `/cards/raw-flat` now returns `ci.quantity` + `ci.status` (was missing, causing NaN in Qty and an `undefined.replace` crash on row expand).

**Sales placeholder text**
- Sales search placeholder no longer suggests the nonexistent `RP-#` format — purchase IDs are `2026R…` / `2026B…` / `2026L…`.

---

## May 16, 2026

### Features

**Raw card sales**
- **Partial-quantity sales** — Record Sale (raw) now has a **Sell qty** input when the picked lot has more than 1 card. Selling fewer than the row holds splits the source `card_instance`: shaves the sold qty off the original, inserts a sibling instance with `status='sold'` + `quantity=sellQty`, and links the sale to the sibling. Selling 1 of 6 HP no longer flips the whole stack sold.
- **Strike-price label clarifies "total"** when selling multiple copies, with a small "≈ $X.XX per card" hint underneath.
- **CS / Listed price surfaced** on the raw card summary in Record Sale: shows `CS Price: $X` for card-show platform or `Listed: $X` for eBay, matching the existing graded-side cue.

**Raw Overall**
- **Lot-aggregation for split siblings** (option C / hybrid). When a partial sale has split a lot (e.g. qty=5 raw_for_sale + qty=1 sold sibling), Raw Overall renders one consolidated row with combined per-status counts and a "split ×N" indicator instead of two separate rows. Click to expand and see the individual sibling instances. Single-instance lots render unchanged. Sales analytics still point at the sibling UUIDs.

### Fixes

**Part # search / autofill**
- **Fallback when set filter zeroes out** — if `card_name` + `card_number` are present and the set filter produces 0 results, retry without the set filter. Rescues cases where the autofill returned a set label that doesn't appear in the catalog row (e.g. "Legendary Holo Collection" when the row is stored as "Legendary Shine Collection").
- **Autofill canonicalizes set_name** from the resolved set_code via the seeded set list — and now exposes the resolved `set_code` to the client. So autofilling "Dialga CP2 012" lands in the form as `Legendary Shine Collection` (canonical JP name), not whatever the AI hallucinated.
- **`XY-CP4` seed corrected** to "Champions Premium Pack" (was incorrectly mapped to "Hyper Metal Chain Deck").

**Sales**
- **Bulk raw sale at card shows** wasn't finding anything — required `status='raw_for_sale'` AND `is_card_show='yes'`. Raw cards aren't pre-tagged to shows in this workflow, so the filter hid every sellable card. Loosened to match the individual raw sale flow (any of `purchased_raw` / `inspected` / `raw_for_sale` with decision `sell_raw`).

---

## May 15, 2026

### Features

**Part Numbers manager**
- Now **counts raw cards** in Total/Unsold/Sold — previously it was inner-joined to `slab_details`, hiding every raw `card_instance` from the page. Raw rows aggregate under a single "no grade / no company" row per part number.

**Catalog / Set codes**
- **Standardized set code format** to "generation - set" everywhere. EN promo codes `PROMO-XY`, `PROMO-BW`, `PROMO-HGSS`, `PROMO-DP`, `PROMO-EX`, `PROMO-WOTC` renamed to `XY-P`, `BW-P`, `HGSS-P`, `DP-P`, `EX-P`, `WOTC-P` (consistent with `SV-P`, `SWSH-P`, `SM-P`). Migration 049 rewrites existing `card_catalog.set_code` and `sku` rows, dedup'ing first when both the old and new code already exist.
- **Mega era carved out** — JP M-series sets (M1L, M1S, M2, M2a, M3, M4, M5, Mbg) now show under their own *Mega Series Era* group in the Set Codes manager, separate from Scarlet & Violet. EN side gets *Mega Evolution Era*.

### Fixes

**Part # search (Intake/Add Card/Edit Purchase)**
- **`card_number` over-narrowing** — exact-equality match meant "051" wouldn't find a catalog row stored as "51". Now strips leading zeros on both sides.
- **Set name over-narrowing** — substring match meant "Tag Team All Stars" wouldn't match "Tag Team GX All Stars". Now tokenized: each word in the set field must appear in `set_name` *or* `set_code`. As a side effect, typing a set code (`sm12a`) into the Set Name field also resolves.

**Purchase → inspection-line backfill**
- Editing a purchase and saving now **propagates `catalog_id`, `card_name`, `set_name`, and `card_number`** down to any child inspection lines whose corresponding column is still NULL. Runs on every save (not just when those fields change) so a re-save fixes lines created before the parent had a part #.

**Inspection page**
- **Sort headers actually sort** — the click handler was hardcoded to a no-op; clicking did nothing. Now wires `sortCol`/`sortDir`/`handleSort` matching the Purchases page pattern, persists to filter-store, threads through to the server.

**Part Numbers manager crash**
- Page no longer crashes with `Cannot read properties of null (reading 'toLowerCase')` when raw rows are present — `companyOptions` / `languageOptions` now strip nulls before going into the filter dropdown.

### Migrations
- `049_rename_en_promo_set_codes` — renames `PROMO-XX` set codes to `XX-P` in both `set_codes` and `card_catalog`, plus rewrites `card_catalog.sku` prefixes. Deletes collisions first so the rename can't trip the unique constraint.

---

## May 14, 2026

### Features

**Purchases**
- **Uncancel button** for cancelled rows on the Purchases page — hover-reveal `RotateCcw` icon flips the purchase back to Ordered. Same UX pattern as the Unreceive button. A mistakenly-cancelled purchase isn't dead-ended anymore.

**Add Card / Add Slab consistency**
- Add Card (raw) now uses the shared **`PartNumberField`** component — same auto-detect + manual search dropdown + inline "Create new part #" flow that Intake's Add Purchase, Trades' Add Incoming Card, and Edit Purchase already had. You can now type a partial card name and pick from a catalog dropdown instead of having to fill in name/set/# perfectly to trigger auto-match.

### Fixes

**Inspection / Purchases**
- Cancelled purchases no longer appear on the Inspection page (any tab). The All tab used to leak them in because no status filter was applied — added an explicit `exclude_cancelled` filter that Inspection always passes.
- `addInspectionLine` now rejects with a clear 409 when the parent purchase is `cancelled`. Previously a cancelled lot still accepted inspection lines silently.

**Forms — double-submit prevention**
- **Add Purchase** Save button now has a ref-based double-click guard (same as the Inspection Add Line modal). Ref mutates synchronously so a rapid second click can't double-add before React renders the disabled state.
- **Mark Received** form got the same ref-based guard.
- Audited the rest of the app's submit buttons; everything else (Add Slab, Add Card, Sales, Grading, Listings, Expenses, Locations) was already disable-on-submit. SubReturns "Review & Process" just opens a review modal — the real Confirm Return inside is already isPending-disabled.

---

## May 13, 2026

### Features

**Inspection**
- New condition grades available everywhere a condition is picked: **NM-, LP+, LP-, MP+, MP-** (slotted between the existing NM / LP / MP / HP / DMG tiers). DB column is plain text, so no migration required — also wired into the AI agent's tool schemas and prompt.

### Fixes

**Inspection**
- Over-allocation guard on inspection lines — `addInspectionLine` and `updateInspectionLine` now reject any input that would push the sum of allocated quantities above the purchase's `card_count`. Returns a 409 with the exact remaining capacity. Previously you could allocate 13 cards against a 12-card lot with no pushback.
- Rapid double-click on the Save button in the Add/Edit Inspection Line modal no longer double-adds. The submit guard now lives in a ref so a second click in the same tick short-circuits synchronously (React state batching meant the previous state-based guard didn't catch this).
- Toast error messages for Add/Update Line now surface the actual server error (e.g. the over-allocation 409) instead of generic "Failed to update". The raw-purchases controller forwards errors through the error middleware so AppError status codes reach the client intact.

**Listings / Sales**
- Slab `is_listed` and the "Listed?" filter now only count **active** listings. Historical sold/cancelled listings no longer make a card report as listed, and the slab search no longer hands back a stale `listing_id` that could route a sale to the wrong listing row.
- Yanked the Record Set cert-auto-select feature added on May 12 — its all-digit guard tripped on partial cert prefixes as you typed, picking the wrong slab and clearing your input. Record Set search now reverts to the original name → cert two-step.

---

## May 10–12, 2026

### Features

**Card Games**
- Editable game abbreviations now cascade to `card_catalog.sku` — `PUT /sets/games/:id` rewrites every prefix for that game in place, so future renames stay in sync without another migration
- Card Games tab shows the Abbreviation column and an explicit "Edit" affordance on each row

**Purchases**
- Unreceive button on Purchases for accidentally-received orders (hover-reveal `RotateCcw` icon on `received` rows with no inspection lines; single-confirm amber modal; gated by the existing no-inspection-lines guard on `POST /raw-purchases/:id/unreceive`)

**Listings**
- Bulk sale "Find All Cards in Listing" now works for set listings — added `GET /listings/by-url/all` so one eBay URL resolves every slab tied to that set (was previously called by the client but never existed on the server, so set sales via URL always toasted "Could not find listing")
- Record Set per-card search supports cert numbers (backend was already cert-aware via `fuzzyNameClause`; placeholder now reads "Search card name or cert #…")

### Fixes

**Purchases**
- Card column widened (280 → 400) with long names wrapping instead of being truncated

**Listings**
- Record Listing modal widened (`max-w-2xl` → `max-w-3xl`); search result rows wrap so full PSA labels are readable

### Migrations
- `048_consolidate_games` — collapses Weiss Schwarz aliases into one `weiss-schwarz` row (abbreviation `WC`), adds `union_arena` (UA), drops unused `old_maid`, re-syncs any drifted `card_catalog.sku` prefix via game→abbreviation JOIN

---

## May 9, 2026 (afternoon)

### Features

**Trades**
- Part Number selector/search/generator added to the Add Incoming Card form (same component used in Intake — auto-search by name/set/#, manual search, or "Create new part #" inline)

**Catalog**
- Card game dropdown in Add Part Number is now driven by the `card_games` table instead of a hardcoded list — Weiss Schwarz, plus any other games you have in catalog, now show up automatically

### Fixes

**Trades**
- `deleteTrade` now reverts inventory 100%:
  - Outgoing card status restored intelligently (graded slabs → graded; listed/card-show/decision=sell_raw → raw_for_sale; to-grade → inspected; otherwise → purchased_raw — was always falling back to purchased_raw)
  - Cards that came from card show inventory return to the Card Show location
  - Trade-source `raw_purchases` lots are deleted instead of being left behind as ghost rows on the Purchases page

**Part Numbers / SKUs**
- Non-Pokémon catalog rows no longer get a `PKMN-` prefix. Weiss Schwarz cards now generate `WS-JP-…`, One Piece `OP-…`, etc. — the prefix is pulled from `card_games.abbreviation`
- SQL fallback paths (when `card_catalog.sku` is null) also game-aware

### Migrations
- `044_cleanup_ghost_trade_lots` — one-shot cleanup for any orphan `source='trade'` `raw_purchases` rows left behind by pre-fix `deleteTrade`
- `045_card_games_abbreviations` — seeds known game abbreviations (`pokemon=PKMN`, `weiss-schwarz/weiss=WS`, `one_piece=OP`, `old_maid=OM`), inserts rows for any other games already in catalog, and rewrites `card_catalog.sku` so prefixes match the game (only touches rows whose prefix was wrong)

---

## May 6 → May 9, 2026

### Features

**Card Show**
- Auto-link `platform=card_show` sales to shows by sale date (skips eBay-URL sales)
- Card show breakdown shows per-day rows for multi-day shows
- Auto-seed a "Card Show" root location per user (undeletable); adding cards to card show assigns them there
- Auto-pick part number when catalog search returns exactly one match

**Inventory & Sets**
- Legacy grading flow: "Already Graded" inspection decision with multi-select slab picker to back-link existing slabs to raw lots
- Editable per-user set codes (modal in Inventory Summary — edit name, aliases, reset to default)
- Manual part number search dropdown in Edit Purchase modal

**Search & Filters**
- Status filter on Purchases (All / Not Received / Received / Cancelled)
- Sales search matches cert number, SKU, raw purchase ID, and order ID

### Fixes

**Card Show**
- Card show inventory delete no longer wipes the slab from main inventory — it now "Removes from Card Show" instead
- CS Price input no longer rounds (e.g. 55 → 54.98) — switched away from `type=number step=0.01` quirks
- In card show mode, slab edit is restricted to CS Price only (other fields edited from Overall Slabs)
- Card-show backfill + report label honor multi-day show date ranges

**Sales**
- Cert-search FIFO auto-pick no longer clobbers user's manual override
- Card show breakdown includes unassigned `platform=card_show` sales

**Catalog & Imports**
- "Link to Catalog" uses original `card_name` for matching; added "Show Unlinked" filter
- Edit Purchase shows saved part number as locked-in match (no more "1 match — select one")
- Part number badge shows card name instead of set name
- Edit-part SKU collision returns 409 with a clear message

**Data & Reliability**
- Cache invalidation after Add Card / Add Slab so lists refresh immediately
- Reassign card row no longer 500s on graded cards
- Removed bogus JP BW10 set; seeded `set_codes` entries can now be deleted
- Migration runner supports `-- @no-transaction` directive (for `ALTER TYPE ADD VALUE` etc.)
- Set Postgres timezone as startup option (silences pg@9 deprecation warning)
- Graceful SIGTERM handler stops Railway deploy-failure emails

### Migrations
- `040_raw_purchase_legacy_type` — adds `legacy` to raw purchase type enum
- `041_decision_already_graded` — adds `already_graded` to decision enum
- `042_set_codes_table` — per-user editable set codes
- `043_seed_card_show_location` — seeds Card Show root location + backfills existing card-show inventory locations

---

## Release notes (May 6 cont'd)

### Card Shows / Reports
"By Card Show" breakdown now actually shows your sales. Previously the INNER JOIN required a `card_show_id` on every sale, so any sale imported before the matching show existed (or whose show was added later) got silently excluded — the totals strip showed 2,578 sales but the table said "No sales data". Switched to a LEFT JOIN with an "Unassigned (no show linked)" bucket so nothing disappears.

Sales auto-link to card shows by date. Adding or editing a show now scans your past `platform='card_show'` sales and links any whose `sold_at` falls within that show's date range. Sales import does the same in reverse (after the import, link any unassigned card-show sales to shows that already exist). The matcher skips sales whose `order_details_link` looks like an eBay URL, so an eBay sale that happened to fall on a card-show date can't get mis-attributed. Prod data has been backfilled — about 1,400 sales linked across both passes.

Multi-day shows are honored. Schema already had `show_date` / `end_date` / `num_days`, but the backfill only matched the start date and the report label only printed the start date. Now matches the full range (`show_date` through `end_date` inclusive) and the label reads "Mon DD–Mon DD, YYYY" for multi-day shows. Editing a show's `end_date` or `num_days` re-runs the link pass.

### Part Numbers / Catalog
Reassign Card no longer 500s on graded slabs. The grade WHERE clause used a parameter Postgres couldn't infer a type for (`$N IS NULL` with no column context), causing a generic 500 instead of running. Replaced with `sd.grade IS NOT DISTINCT FROM ${grade}::int`.

Edit Part SKU collisions now return a clear 409 instead of "Internal server error". Editing a row to use a Set + Card # combo that already exists on a different catalog entry gets the message: "A different part number already exists with this Set + Card #. Use Reassign to merge the cards into that part instead."

---

## Release notes (May 3 → May 6, 2026)

### Card Trender (Reports)
Card Trend tooltip no longer shows nonsense numbers like "$1,729,382,400,000.00". The raw millisecond timestamp from the x-axis was being run through the currency formatter. Tooltip now shows date + price + grade label, one row per hover.

### Deploys / Ops
Server now handles SIGTERM gracefully on Railway. Each deploy was previously emitting an "npm ERR! Lifecycle script failed … signal SIGTERM" message because npm wrapped Node and Railway flagged it as a failed shutdown — generating a deploy-failure email every push. Server now drains in-flight requests and exits 0 on signal, so deploys are quiet.

### Part Numbers / Catalog
"Link to Catalog" actually links cards now. Editing the card name in the modal to clean up an OCR-mangled name used to result in "Linked 0 cards" plus an orphaned new catalog entry, because the server matched against the edited name instead of the original stored name. The modal now sends both the original (for matching existing instances) and the cleaned-up name (for the catalog row), and rewrites `card_name_override` on linked instances so the clean name appears in the UI right away.

New "Show Unlinked" toggle on the Part Numbers page next to Show Empty. Filters to rows with no catalog link so you can sweep through OCR-corrupted imports / mass-link to a single canonical entry.

### Performance / UX
Adding a slab or raw card now refreshes the list and dashboard counts on the same page automatically. Previously a buggy invalidation key meant the Add Card form on the Raw Overall page never refreshed at all (had to reload the page or wait for the staleTime). Add Slab from one page also left counts stale on others. All inventory mutations now route through a shared query-invalidation map so future regressions of this kind don't recur.

---

## May 3, 2026

### Unnumbered Cards
- Every part-number form (AddPart, AddCard, AddSlab, single + multi-line PurchaseForm) has a "no card # (unnumbered)" checkbox. Multiple unnumbered cards in the same set no longer collide on the SKU constraint.
- Unnumbered linked entries display as `PKMN-LANG-CODE (no #)` everywhere — Raw Overall, To Be Submitted, Inspection, Inventory Summary — instead of `—`.
- Catalog auto-match no longer fires on blank card numbers, so unnumbered receipts can't silently link to the wrong card.

### Inspection Page
- New two-row header: state tabs (Needs Inspection / Inspected / All) on top, Type filter on bottom.
- Card column widened with proper text wrapping for long set names.
- Trash icon removed — records persist now. Each row gets a context-aware revert: clears inspection lines on inspected rows, or rolls a received purchase back to ordered.
- "Sell raw" → "grade" decision flip now correctly puts the card back in the Grading queue (was previously losing the inspection state).

### Locations
- Add Slab and the inspection line form expose a Location dropdown with parent → child nesting.
- Submitting a card to grading clears its location (the card is physically gone). User re-assigns on return.
- Location Manager redesign:
  - Container locations no longer ask for a card type — the Type column shows "Container" instead.
  - Containers display rolled-up totals (graded + raw) summed across all sub-locations.
  - New eye icon opens a modal listing the cards inside. For containers, it recurses into all sub-locations and shows which one each card lives in.
  - Cleaner column layout: Name / Cards / Type / Actions.

### Misc
- Removed duplicate PCG-P set entry causing React duplicate-key warnings.
- Save button on multi-line modal now toasts validation errors instead of failing silently.
- Receipt images on multi-line save are parse-only and aren't persisted.

---

## May 2, 2026

### Intake & Purchases
- New auto-fill panel on Add Purchase: drop a receipt image or single card image and the form populates Card Name, Set, Card #, Cost, FX, etc.
- Multi-line mode for receipts with multiple cards — each line becomes its own raw purchase with per-row Type (raw/bulk), currency (¥/$), Set, Part #, Qty, Cost.
- Per-line catalog auto-match shows a green ✓ when a card is already on file. Inline "Create part" when it isn't, plus inline "Add set" when the receipt mentions a set we don't have yet.
- Set Name and Set Code are both searchable dropdowns sharing the same list. Pick from either and the other syncs.
- Japanese / Korean receipts auto-translate card and set names to English; printing language is still captured.
- Long set names in the Intake table now wrap instead of being clipped.
- Add Part modal: Part # field is read-only and live-generated from set code + card #.

---

## April 28, 2026

### AI Agent
- Save-image follow-up no longer creates duplicate expense records. The mobile agent's "yes save it" reply on a prior expense now resolves correctly via display ID lookup.

---

## April 26, 2026

### Purchases
- Sort buttons on the Purchases table actually sort now (were no-ops).

---

## April 25, 2026

### Imports
- Raw purchase CSV import: each row creates its own raw purchase entry (no longer merged by order #).
- Raw imports now resolve catalog (part number) the same way graded imports do.

### Purchases
- Pagination styling on Purchases now matches the rest of the inventory views.

### Raw Overall
- Sort buttons fixed for Part #, Listed?, Strike Price, Net (were silently falling back to `created_at`).

---

## April 24, 2026

### AI Agent
- `lookup_catalog` now runs before any add operation, so cards/slabs land linked to the right catalog entry instead of orphaned.
- Established card names come from the oldest matching inventory record so a bad AI-generated PSA name can't overwrite the canonical name. Server enforces this for `add_graded_card`.
- Required fields enforced in tool schemas (`purchased_at`, `currency`, `source`, `purchase_cost`) — agent must collect them before calling.
- Slab cert # in Add Slab is now a clickable link to PSA / BGS / CGC / SGC's lookup page.
- Image previews in the agent panel work for all image types (JPEG, HEIC, etc.) and on Railway (CSP fix).
- Add Slab properly links to the right catalog entry (was creating slabs unlinked when auto-fill found a match).
- Removed image-save prompt for cards (cert link covers it).

### Reports / Sales
- Card show NET column shows true profit (gross − cost basis) instead of gross.
- Card show Reports exposes the Graded/Ungraded card type filter.
- Reverting a sale picks the right status (`raw_for_sale` vs `graded`) based on whether the card has a slab.
- Price-change card compares within the dominant grade/series (e.g. PSA 10 vs PSA 10) instead of mixing grades.
- Trend-line regression no longer overflows into nonsense values like $1.7T.
- Removed redundant Graded filter from Overall page.

### Personal Collection Guard
- Personal-collection cards hidden from every raw picker (Sales, Listings, Trades, Card Show).
- Sale and listing creation return 400 if the card is flagged personal collection — must uncheck first.

### Alerts
- eBay Listings and Card Show alerts gained a delete button; ignored items stay visible (dimmed) with an undo.
