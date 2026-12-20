import { useState, useCallback, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { Plus, X, Loader2, Pencil, Trash2, ExternalLink } from 'lucide-react';
import { api, type PaginatedResult, apiErrorMessage } from '../lib/api';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { Modal } from '../components/ui/Modal';
import { formatCurrency, formatDate, cn, parseDollars, toCents, compareCertAsc } from '../lib/utils';
import { loadFilters, saveFilters } from '../lib/filter-store';
import { ColHeader, ColumnFilter, useColWidths, colMinWidth } from '../components/ui/TableHeader';
import { FilterDrawer, FilterDrawerLauncher } from '../components/ui/FilterDrawer';
import toast from 'react-hot-toast';

interface Sale {
  id: string;
  card_name: string | null;
  set_name: string | null;
  platform: string;
  sale_price: number;
  platform_fees: number;
  shipping_cost: number;
  net_proceeds: number;
  total_cost_basis: number | null;
  profit: number;
  currency: string;
  sold_at: string;
  grade: number | null;
  grade_label: string | null;
  grading_company: string | null;
  condition: string | null;
  quantity: number;
  lot_available_qty: number;
  cert_number: string | null;
  raw_purchase_label: string | null;
  unique_id: string | null;
  unique_id_2: string | null;
  raw_cost: number;
  grading_cost: number | null;
  listed_price: number | null;
  order_details_link: string | null;
  card_show_id: string | null;
  card_show_name: string | null;
}

interface SaleFilterOptions {
  platforms: string[];
}

interface SlabResult {
  id: string;
  card_name: string | null;
  set_name: string | null;
  company: string | null;
  grade_label: string | null;
  numeric_grade: number | null;
  cert_number: string | null;
  currency: string;
  raw_purchase_date: string | null;
  listed_price: number | null;
  listing_id: string | null;
  listing_url: string | null;
  is_listed: boolean;
  is_set_listing: boolean;
  is_personal_collection: boolean;
  location_name: string | null;
  card_show_price: number | null;
  is_card_show: boolean;
}

type SortDir = 'asc' | 'desc';

// Every React Query key whose data becomes stale the moment a sale is
// recorded. The single sale path only invalidated ['sales'] which left
// just-sold certs visible in the picker/bulk-search caches until they
// became stale on their own — letting a user click through and re-attempt
// a sale that the server then 409'd. Call this from every recordSale /
// /sales/batch completion site so the next picker open is fresh.
function invalidateAfterSale(qc: ReturnType<typeof useQueryClient>) {
  for (const key of [
    'sales',
    'card-name-search',         // graded single-sale name dropdown
    'card-copies',              // graded single-sale FIFO picker
    'sale-raw-search',          // raw single-sale search
    'bulk-sale-search',         // bulk graded search (eBay set + card show)
    'bulk-sale-raw-search',     // bulk raw search
    'card-show-raw',            // card show raw inventory chip
    'inventory-slabs',          // /grading/slabs paginated tables
    'raw-inventory-grouped',    // Raw Overall + grouped queries
    'raw-overall',              // dashboard raw counts
    'listings',                 // listings page (status flips to sold)
    'inventory-summary',        // top-level dashboard counts
    'sales-summary',            // dashboard sales totals
    'audit-log',                // shows the new entry
  ]) {
    qc.invalidateQueries({ queryKey: [key] });
  }
}

const PLATFORMS = [
  { value: 'ebay',       label: 'eBay' },
  { value: 'card_show',  label: 'Card Show' },
  { value: 'local',      label: 'Private' },
  { value: 'other',      label: 'Other' },
] as const;

function platformLabel(value: string) {
  return PLATFORMS.find(p => p.value === value)?.label ?? value;
}

// Parse the orderid query param out of an eBay order-details URL. Used to
// auto-fill the Order # field when the user pastes a link like
//   https://www.ebay.com/mesh/ord/details?mode=SH&srn=1711&orderid=03-14727-75926&source=…
// Returns null when the URL is malformed or has no orderid param so the
// caller can leave the existing value alone.
function parseEbayOrderId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    return u.searchParams.get('orderid');
  } catch {
    return null;
  }
}

interface RawCardResult {
  id: string;
  card_name: string | null;
  set_name: string | null;
  card_number: string | null;
  condition: string | null;
  quantity: number;
  purchase_cost: number | null;
  currency: string;
  raw_purchase_label: string | null;
  is_listed: boolean;
  listed_price: number | null;
  listing_id: string | null;
  card_show_price: number | null;
  location_name: string | null;
}

// Row shape from GET /listings/by-url/all — every active listing sharing one
// eBay URL. `sku` and `numeric_grade` are what let the client tell a multi-qty
// listing (N copies of one card) from a set listing (N different cards).
interface BulkUrlRow {
  id: string;
  listing_id: string;
  card_name: string | null;
  set_name: string | null;
  cert_number: string | null;
  grade_label: string | null;
  numeric_grade: number | null;
  company: string | null;
  sku: string | null;
  raw_purchase_label: string | null;
  card_show_price: number | null;
  condition: string | null;
  list_price?: number | null;
  listed_price?: number | null;
}

interface BulkCartItem {
  cart_entry_id: string;  // unique per cart row; lets the same card_instance be added multiple times
  id: string;             // card_instance_id (the source lot — may repeat across entries)
  listing_id?: string | null;
  card_name: string | null;
  set_name: string | null;
  cert_number: string | null;
  grade_label: string | null;
  company: string | null;
  raw_purchase_label: string | null;
  sticker_price_input: string;  // raw string
  final_price_input: string;    // raw string, used at submit
  card_type: 'graded' | 'raw';
  /** For raw lots: how many cards from this lot to sell (defaults to 1). */
  quantity: number;
  /** Source lot quantity — cap for the qty input. Always 1 for graded. */
  lot_quantity: number;
  // Standing reference prices on the underlying card / listing — surfaced
  // inline so the user can edit them right from the cart without leaving
  // the bulk flow. NOT the same as sticker_price_input above (which is
  // this sale's per-row price).
  card_show_price: number | null;
  listed_price: number | null;
  is_listed: boolean;
  // Local draft state for the inline CS/Listed price inputs. Empty when
  // not actively editing; populated on focus so blur can detect changes.
  cs_price_draft?: string;
  listed_price_draft?: string;
}

interface RawCardShowResult {
  id: string;
  card_name: string | null;
  set_name: string | null;
  condition: string | null;
  card_show_price: number | null;
  listed_price: number | null;
  listing_id: string | null;
  is_listed: boolean;
  raw_purchase_label: string | null;
  quantity: number;
}

// ── Record Sale Modal ─────────────────────────────────────────────────────────

function RecordSaleModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<'platform-type' | 'type' | 'search' | 'copies' | 'raw-search' | 'raw-select' | 'other-lookup' | 'details' | 'bulk-search' | 'bulk-review' | 'bulk-confirm'>('platform-type');
  const [saleMode, setSaleMode] = useState<'graded' | 'raw'>('graded');

  // Step 1a — card name search (graded)
  const [gradedSearchMode, setGradedSearchMode] = useState<'name' | 'url'>('name');
  const [cardSearch, setCardSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedCardName, setSelectedCardName] = useState<string | null>(null);
  const [listingUrl, setListingUrl] = useState('');
  const [urlLookupLoading, setUrlLookupLoading] = useState(false);

  // Step 1b — copy selection (graded)
  const [selectedCard, setSelectedCard] = useState<SlabResult | null>(null);
  const [listedOnly, setListedOnly] = useState(true);
  // Grade filter mirrors the Record Listing pattern — when a card has copies
  // at multiple grades (say PSA 9 + PSA 10), tabs at the top let the user
  // narrow the picker. null = first grade, otherwise the picked grade key.
  const [saleGradeFilter, setSaleGradeFilter] = useState<string | null>(null);
  // When the user clicks a SET cert, or hits Continue with one selected, we
  // park the candidate here and render a Modal-based confirm (no window.confirm).
  // confirmContext distinguishes the two paths so OK does the right thing.
  const [setConfirm, setSetConfirm] = useState<{ copy: SlabResult; context: 'pick' | 'continue' } | null>(null);

  // Raw mode
  const [rawSearchMode, setRawSearchMode] = useState<'name' | 'id' | 'url'>('name');
  const [rawSearch, setRawSearch] = useState('');
  const [debouncedRawSearch, setDebouncedRawSearch] = useState('');
  const [selectedRawCardName, setSelectedRawCardName] = useState<string | null>(null);
  const [selectedRawCard, setSelectedRawCard] = useState<RawCardResult | null>(null);
  const [rawListingUrl, setRawListingUrl] = useState('');
  const [rawUrlLookupLoading, setRawUrlLookupLoading] = useState(false);

  // Bulk sale state
  const [bulkCart, setBulkCart] = useState<BulkCartItem[]>([]);
  const [bulkSearch, setBulkSearch] = useState('');
  const [debouncedBulkSearch, setDebouncedBulkSearch] = useState('');
  const [bulkExactMatch, setBulkExactMatch] = useState(false);
  const [bulkDiscount, setBulkDiscount] = useState('');
  // Final Total is a mirror of the summed per-card finals — either the user
  // drives from this side (types $900, we distribute), or from the discount %
  // side, or by editing individual rows. Kept as its own state so decimals
  // in progress (typing "9." before adding "5") don't get stripped by the
  // parseDollars round-trip that would happen if we derived it from bulkCart.
  const [bulkFinalTotal, setBulkFinalTotal] = useState('');
  const [bulkTab, setBulkTab] = useState<'graded' | 'raw'>('graded');
  const [bulkSearchMode, setBulkSearchMode] = useState<'search' | 'url' | 'paste'>('search');
  const [pasteText, setPasteText] = useState('');
  const [pasteImage, setPasteImage] = useState<{ data: string; media_type: 'image/jpeg' | 'image/png' | 'image/webp' } | null>(null);
  const [pasteLoading, setPasteLoading] = useState(false);
  interface ParsedOrderMatch {
    card_instance_id: string;
    listing_id: string | null;
    card_name: string | null;
    cert_number: string | null;
    grade_label: string | null;
    company: string | null;
    listed_price: number | null;
    raw_purchase_label: string | null;
  }
  interface ParsedOrderResult {
    extracted: { title: string; cert_number: string | null };
    matched: ParsedOrderMatch | null;
    candidates: ParsedOrderMatch[];
  }
  const [pasteResults, setPasteResults] = useState<ParsedOrderResult[]>([]);
  const [pasteResolved, setPasteResolved] = useState<Set<number>>(new Set());
  const [bulkUrl, setBulkUrl] = useState('');
  const [bulkUrlLoading, setBulkUrlLoading] = useState(false);
  // Quantity prompt for a multi-qty listing URL — N copies of ONE card under a
  // single URL. The URL can't say how many of them sold, so we ask instead of
  // guessing. (A set listing, N *different* cards on one URL, needs no prompt:
  // one of each is the only sensible reading.) Rows are pre-sorted FIFO, so
  // answering "2" takes the two lowest certs.
  const [urlQtyPrompt, setUrlQtyPrompt] = useState<{
    cardName: string;
    gradeLabel: string | null;
    company: string | null;
    rows: BulkUrlRow[];
    qty: string;
  } | null>(null);
  // Re-add confirmation for the bulk raw cart — replaces window.confirm so the
  // prompt matches the rest of the app's styling.
  const [reAddPrompt, setReAddPrompt] = useState<{
    cardName: string;
    usedQty: number;
    lotQty: number;
    onConfirm: () => void;
  } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedBulkSearch(bulkSearch), 300);
    return () => clearTimeout(t);
  }, [bulkSearch]);

  // Step 2 — sale details
  const [platform, setPlatform] = useState<string>('');
  const [cardShowId, setCardShowId] = useState<string>('');
  const [showArchived, setShowArchived] = useState(false);
  const [strikePrice, setStrikePrice] = useState('');
  // Becomes true once the user actually types into the Strike input. The
  // auto-fill effects below check this instead of `if (strikePrice)` so
  // switching certs in the picker re-pulls the strike from the newly
  // selected card; only a user-typed value is left alone.
  const [strikePriceDirty, setStrikePriceDirty] = useState(false);
  const [rawSaleQty, setRawSaleQty] = useState('1');
  // Reset Sell qty whenever the picked raw card changes so a stale value
  // (e.g. '5' typed for a prior 5-card lot) can't quietly flip the whole
  // stack sold on the next card.
  useEffect(() => {
    setRawSaleQty('1');
  }, [selectedRawCard?.id]);

  // Auto-fill Strike Price from the card's existing reference price when a
  // raw card is picked — CS sticker for card_show, list price for ebay.
  // Always re-pulls when the selected card changes; only the user-typed
  // dirty flag suppresses it so manual edits aren't clobbered.
  useEffect(() => {
    if (!selectedRawCard) return;
    if (strikePriceDirty) return;
    const ref = platform === 'card_show'
      ? selectedRawCard.card_show_price
      : platform === 'ebay'
        ? selectedRawCard.listed_price
        : null;
    setStrikePrice(ref && ref > 0 ? (ref / 100).toFixed(2) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRawCard?.id, platform]);

  // Same auto-fill for graded — keep strike in sync with whichever cert is
  // selected unless the user has typed a custom value.
  useEffect(() => {
    if (!selectedCard) return;
    if (strikePriceDirty) return;
    const ref = selectedCard.listed_price;
    setStrikePrice(ref && ref > 0 ? (ref / 100).toFixed(2) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCard?.id]);

  // Sync the CS/Listed Price form inputs with whichever card is currently
  // selected. Empty string when no value is set so the placeholder shows.
  useEffect(() => {
    const activeCard = saleMode === 'raw' ? selectedRawCard : selectedCard;
    setCsPriceInput(activeCard?.card_show_price ? (activeCard.card_show_price / 100).toFixed(2) : '');
    setListedPriceInput(activeCard?.listed_price ? (activeCard.listed_price / 100).toFixed(2) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRawCard?.id, selectedCard?.id, saleMode]);
  const [orderEarnings, setOrderEarnings] = useState('');
  const [ebayLink, setEbayLink] = useState('');
  // Bulk pricing mode drives the eBay bulk flow shape:
  //   'split' → Set Listing: user enters total strike + total after fees,
  //             price split evenly across N cards on one listing group.
  //   'per_item' → Combined Order: N independent listings bought by one
  //                buyer with combined shipping. Sale price for each cert
  //                is its own list_price; user enters ONE net total for
  //                the whole order and fees are auto-distributed
  //                proportionally to each cert's list_price share.
  const [bulkPricingMode, setBulkPricingMode] = useState<'split' | 'per_item'>('split');
  // Combined Order: when eBay splits a buyer's combined-shipping order into
  // multiple order-detail URLs, the user needs a per-cert override for
  // order # + order details link. Toggle exposes an inline column in the
  // review page; when a row's override is blank the shared value at the
  // top of the form applies.
  const [splitOrderDetails, setSplitOrderDetails] = useState(false);
  const [orderDetailsOverrides, setOrderDetailsOverrides] = useState<Record<string, { unique_id?: string; order_details_link?: string }>>({});
  const [notes, setNotes] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [soldAt, setSoldAt] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Card Show sticker + eBay list price inputs — shown as labeled form
  // lines above Strike Price. Both save on blur via dedicated mutations
  // and reflect updates back into the local selectedRawCard / selectedCard.
  const [csPriceInput,     setCsPriceInput]     = useState('');
  const [listedPriceInput, setListedPriceInput] = useState('');
  const csPriceMut = useMutation({
    mutationFn: ({ id, cents }: { id: string; cents: number | null }) =>
      api.patch(`/cards/${id}`, { card_show_price: cents }),
    onSuccess: (_data, vars) => {
      if (selectedRawCard && selectedRawCard.id === vars.id) {
        setSelectedRawCard({ ...selectedRawCard, card_show_price: vars.cents });
      } else if (selectedCard && selectedCard.id === vars.id) {
        setSelectedCard({ ...selectedCard, card_show_price: vars.cents });
      }
      // Fan out to bulk cart rows pointing at the same card_instance so they
      // reflect the new sticker without a refetch. Also propagate into
      // sticker_price_input / final_price_input so the review step picks up
      // the value the user just typed — matches the auto-fill that happens
      // at add-to-cart time. cs_price_draft cleared so next focus re-inits
      // from the new value.
      setBulkCart(prev => prev.map(c => {
        if (c.id !== vars.id) return c;
        const stickerStr = vars.cents != null ? (vars.cents / 100).toFixed(2) : '';
        return {
          ...c,
          card_show_price: vars.cents,
          sticker_price_input: stickerStr,
          final_price_input:   stickerStr,
          cs_price_draft: undefined,
        };
      }));
      queryClient.invalidateQueries({ queryKey: ['sale-raw-search'] });
      queryClient.invalidateQueries({ queryKey: ['card-show-raw'] });
      toast.success('CS price updated');
    },
    onError: () => toast.error('Failed to update CS price'),
  });
  function commitCsPrice() {
    const activeCard = saleMode === 'raw' ? selectedRawCard : selectedCard;
    if (!activeCard) return;
    const current = activeCard.card_show_price ?? null;
    const trimmed = csPriceInput.trim();
    const cents = trimmed === '' ? null : toCents(trimmed);
    if (cents !== null && (!Number.isFinite(cents) || cents < 0)) {
      toast.error('Enter a valid CS price');
      return;
    }
    if (cents === current) return;
    csPriceMut.mutate({ id: activeCard.id, cents });
  }
  const listedPriceMut = useMutation({
    mutationFn: ({ listingId, cents }: { listingId: string; cents: number }) =>
      api.patch(`/listings/${listingId}`, { list_price: cents / 100 }),
    onSuccess: (_data, vars) => {
      if (selectedRawCard && selectedRawCard.listing_id === vars.listingId) {
        setSelectedRawCard({ ...selectedRawCard, listed_price: vars.cents });
      } else if (selectedCard && selectedCard.listing_id === vars.listingId) {
        setSelectedCard({ ...selectedCard, listed_price: vars.cents });
      }
      // Fan out to bulk cart rows pointing at the same listing.
      setBulkCart(prev => prev.map(c => c.listing_id === vars.listingId
        ? { ...c, listed_price: vars.cents, listed_price_draft: undefined }
        : c));
      queryClient.invalidateQueries({ queryKey: ['sale-raw-search'] });
      queryClient.invalidateQueries({ queryKey: ['listings'] });
      toast.success('Listed price updated');
    },
    onError: () => toast.error('Failed to update listed price'),
  });
  // Per-row commit helpers for the bulk cart's inline CS / Listed inputs.
  function commitCartCsPrice(cartEntryId: string) {
    const row = bulkCart.find(c => c.cart_entry_id === cartEntryId);
    if (!row || row.cs_price_draft === undefined) return;
    const trimmed = row.cs_price_draft.trim();
    const cents = trimmed === '' ? null : toCents(trimmed);
    if (cents !== null && cents < 0) {
      toast.error('Enter a valid CS price');
      return;
    }
    if (cents === (row.card_show_price ?? null)) {
      setBulkCart(prev => prev.map(c => c.cart_entry_id === cartEntryId ? { ...c, cs_price_draft: undefined } : c));
      return;
    }
    csPriceMut.mutate({ id: row.id, cents });
  }
  function commitCartListedPrice(cartEntryId: string) {
    const row = bulkCart.find(c => c.cart_entry_id === cartEntryId);
    if (!row?.listing_id || row.listed_price_draft === undefined) return;
    const trimmed = row.listed_price_draft.trim();
    if (trimmed === '') {
      toast.error('Listed price cannot be empty — cancel the listing on the Listings page instead');
      setBulkCart(prev => prev.map(c => c.cart_entry_id === cartEntryId ? { ...c, listed_price_draft: undefined } : c));
      return;
    }
    const cents = toCents(trimmed);
    if (cents < 0) {
      toast.error('Enter a valid listed price');
      return;
    }
    if (cents === (row.listed_price ?? null)) {
      setBulkCart(prev => prev.map(c => c.cart_entry_id === cartEntryId ? { ...c, listed_price_draft: undefined } : c));
      return;
    }
    listedPriceMut.mutate({ listingId: row.listing_id, cents });
  }

  function commitListedPrice() {
    const activeCard = saleMode === 'raw' ? selectedRawCard : selectedCard;
    if (!activeCard?.listing_id) return;
    const current = activeCard.listed_price ?? null;
    const trimmed = listedPriceInput.trim();
    if (trimmed === '') {
      toast.error('Listed price cannot be empty — cancel the listing on the Listings page instead');
      setListedPriceInput(current != null ? (current / 100).toFixed(2) : '');
      return;
    }
    const cents = toCents(trimmed);
    if (cents < 0) {
      toast.error('Enter a valid listed price');
      return;
    }
    if (cents === current) return;
    listedPriceMut.mutate({ listingId: activeCard.listing_id, cents });
  }

  const { data: cardShowsData } = useQuery<{ data: Array<{ id: string; name: string; show_date: string; end_date: string | null; num_days: number; location: string | null }> }>({
    queryKey: ['card-shows', Intl.DateTimeFormat().resolvedOptions().timeZone],
    queryFn: () => api.get('/card-shows', { params: { tz: Intl.DateTimeFormat().resolvedOptions().timeZone } }).then((r) => r.data),
    enabled: platform === 'card_show',
  });

  const selectedShow = cardShowId ? (cardShowsData?.data ?? []).find((s) => s.id === cardShowId) : null;
  const showDateMin = selectedShow?.show_date.slice(0, 10) ?? undefined;
  const showDateMax = selectedShow ? (selectedShow.end_date?.slice(0, 10) ?? selectedShow.show_date.slice(0, 10)) : undefined;

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(cardSearch), 300);
    return () => clearTimeout(t);
  }, [cardSearch]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedRawSearch(rawSearch), 300);
    return () => clearTimeout(t);
  }, [rawSearch]);

  // Phase 1: search for card names (deduped by name in the dropdown).
  // for_sale=yes restricts to cards that are actually available to sell
  // (active listing OR on the card show table) so the picker doesn't
  // surface cards sitting idle in inventory that the user can't be trying
  // to record a sale for.
  const { data: searchResults, isFetching: isSearching } = useQuery<PaginatedResult<SlabResult>>({
    queryKey: ['card-name-search', debouncedSearch],
    queryFn: () => api.get('/grading/slabs', {
      params: { search: debouncedSearch, limit: 100, status: 'unsold', for_sale: 'yes', sort_by: 'card_name', sort_dir: 'asc', personal_collection: 'no' },
    }).then(r => r.data),
    enabled: debouncedSearch.length >= 2 && (step === 'search' || (step === 'other-lookup' && saleMode === 'graded')),
  });

  // Phase 2: fetch all copies of selected card name, sorted by cert number (FIFO)
  const { data: copiesResult, isFetching: isLoadingCopies } = useQuery<PaginatedResult<SlabResult>>({
    queryKey: ['card-copies', selectedCardName],
    queryFn: () => api.get('/grading/slabs', {
      params: { search: selectedCardName, limit: 200, status: 'unsold', for_sale: 'yes', sort_by: 'cert_number', sort_dir: 'asc', personal_collection: 'no' },
    }).then(r => r.data),
    enabled: !!selectedCardName && step === 'copies',
  });

  // Raw card search — same for_sale scoping as the graded search above.
  const { data: rawResults, isFetching: isRawSearching } = useQuery<PaginatedResult<RawCardResult>>({
    queryKey: ['sale-raw-search', debouncedRawSearch],
    queryFn: () => api.get('/cards', {
      params: { search: debouncedRawSearch, decision: 'sell_raw', status: 'purchased_raw,inspected,raw_for_sale', for_sale: 'yes', limit: 100, sort_by: 'card_name', sort_dir: 'asc', is_personal_collection: 'no' },
    }).then(r => r.data),
    enabled: debouncedRawSearch.length >= 2 && (step === 'raw-search' || step === 'raw-select' || (step === 'other-lookup' && saleMode === 'raw')),
  });

  // Bulk search: card show graded inventory
  const bulkIsEbay = platform === 'ebay';
  // eBay Set Listing filters to cards grouped into a listing_group; Combined
  // Order (bulkPricingMode='per_item') must NOT — a Combined Order can mix
  // any eBay-listed inventory the buyer picked, most of which is solo listings.
  // Both flows share this one query; splitting the filter here is what makes
  // that work.
  const bulkIsEbaySet = bulkIsEbay && bulkPricingMode === 'split';
  const bulkIsEbayCombined = bulkIsEbay && bulkPricingMode === 'per_item';
  // Combined Order is always restricted to inventory with an active listing,
  // and this is not a preference. Two reasons it can't be widened:
  //
  //   1. Submit already refuses any cert without a live listing — the order's
  //      net total is split across certs in proportion to list_price, so a
  //      cert with no list_price has no basis for allocation. Surfacing such
  //      cards only let a user add something guaranteed to be rejected at the
  //      end of the flow.
  //   2. Worse, they poisoned FIFO. Identity groups collapse to one row whose
  //      head is the lowest cert; with unlisted copies in the pool that head
  //      can be an unsellable cert while the sellable one hides behind it.
  //      93 groups in production hold both, and in 26 the unlisted cert sorts
  //      first — so FIFO would have recommended the wrong cert outright.
  //
  // There was a user-facing "Already-listed only" toggle here, defaulting on.
  // It was added a month after the submit guard, so its widened state never
  // worked; removed rather than kept as a trap.
  const bulkCombinedListedOnly = bulkIsEbayCombined;
  const { data: bulkSearchResults, isFetching: isBulkSearching } = useQuery<PaginatedResult<SlabResult>>({
    queryKey: ['bulk-sale-search', debouncedBulkSearch, bulkIsEbay, bulkIsEbaySet, bulkExactMatch, bulkCombinedListedOnly],
    queryFn: () => api.get('/grading/slabs', {
      params: bulkIsEbay
        ? {
            search: debouncedBulkSearch, limit: 50, status: 'unsold',
            // Set Listing only: restrict to grouped listings. Combined Order
            // gets no set filter so solo listings surface too.
            ...(bulkIsEbaySet ? { in_set_listing: 'yes' } : {}),
            // Combined Order default: only show cards that already have an
            // active listing. User can widen via the toggle.
            ...(bulkCombinedListedOnly ? { is_listed: 'yes' } : {}),
            sort_by: 'card_name', sort_dir: 'asc', personal_collection: 'no',
            exact: bulkExactMatch ? 'true' : undefined,
          }
        : { search: debouncedBulkSearch, limit: 50, status: 'unsold', is_card_show: 'yes', sort_by: 'card_name', sort_dir: 'asc', personal_collection: 'no', exact: bulkExactMatch ? 'true' : undefined },
    }).then(r => r.data),
    enabled: step === 'bulk-search' && bulkTab === 'graded',
  });
  // Bulk search: raw inventory
  // For card shows, we don't enforce is_card_show=yes — users don't pre-tag
  // raw cards to a show, so the filter would hide everything sellable.
  // Status list matches the individual raw sale flow so inspected/awaiting
  // cards are reachable from bulk too.
  const { data: bulkRawResults, isFetching: isBulkRawSearching } = useQuery<PaginatedResult<RawCardShowResult>>({
    queryKey: ['bulk-sale-raw-search', debouncedBulkSearch, bulkIsEbay, bulkIsEbaySet, bulkExactMatch, bulkCombinedListedOnly],
    queryFn: () => api.get('/cards', {
      params: bulkIsEbay
        ? {
            search: debouncedBulkSearch || undefined, limit: 50,
            // Same split as the graded branch: Set Listing filters to
            // grouped listings; Combined Order sees all raw eBay inventory
            // unless the "already listed" default is on.
            ...(bulkIsEbaySet ? { in_set_listing: 'yes' } : {}),
            ...(bulkCombinedListedOnly ? { is_listed: 'yes' } : {}),
            status: 'purchased_raw,inspected,raw_for_sale', decision: 'sell_raw',
            is_personal_collection: 'no', exact: bulkExactMatch ? 'true' : undefined,
          }
        : { search: debouncedBulkSearch || undefined, limit: 50, status: 'purchased_raw,inspected,raw_for_sale', decision: 'sell_raw', is_personal_collection: 'no', exact: bulkExactMatch ? 'true' : undefined },
    }).then(r => r.data),
    enabled: step === 'bulk-search' && bulkTab === 'raw',
  });
  const bulkSearchRows = bulkSearchResults?.data ?? [];
  const bulkRawRows = bulkRawResults?.data ?? [];

  // Combined Order: collapse same-identity certs (card + company + grade)
  // into one row whose head is the FIFO copy — earliest cert number not yet
  // in the cart. This mirrors the individual-sale picker, which dedupes to
  // card names and auto-selects FIFO rather than making the user choose a
  // cert. Without it, a card with 3 listed copies shows 3 byte-identical
  // rows and the seller has to know which cert to click, which is exactly
  // the decision FIFO exists to make for them. Clicking the row again picks
  // up the next cert, so a buyer who genuinely bought 2 copies still works.
  //
  // Scoped to Combined Order only. Set Listing auto-pulls every sibling
  // under a listing URL on click, so collapsing there would hide members of
  // the set the user needs to see; card-show bulk is a separate workflow.
  // Tiebreak on the cert string: by the time this runs the rows are already
  // narrowed to one identity, so every card_name matches and only the cert
  // can separate two non-numeric entries.
  const certAsc = (a: SlabResult, b: SlabResult) =>
    compareCertAsc(a, b) || (a.cert_number ?? '').localeCompare(b.cert_number ?? '');
  const bulkCartIds = new Set(bulkCart.map(c => c.id));
  const { gradedDisplayRows, groupRemaining } = useMemo(() => {
    if (!bulkIsEbayCombined) {
      return { gradedDisplayRows: bulkSearchRows, groupRemaining: new Map<string, number>() };
    }
    const groups = new Map<string, SlabResult[]>();
    for (const r of bulkSearchRows) {
      const key = `${r.card_name ?? '—'}|${r.company ?? '—'}|${r.grade_label ?? '—'}`;
      const list = groups.get(key);
      if (list) list.push(r); else groups.set(key, [r]);
    }
    const heads: SlabResult[] = [];
    const remaining = new Map<string, number>();
    for (const list of groups.values()) {
      const sorted = [...list].sort(certAsc);
      const unAdded = sorted.filter(r => !bulkCartIds.has(r.id));
      // Head is the FIFO un-added cert; when the whole group is in the cart
      // we still render rows[0] so the row shows as disabled rather than
      // vanishing mid-session.
      const head = unAdded[0] ?? sorted[0];
      heads.push(head);
      remaining.set(head.id, unAdded.length);
    }
    return { gradedDisplayRows: heads, groupRemaining: remaining };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bulkIsEbayCombined, bulkSearchRows, bulkCart]);

  const uniqueRawCardNames = rawResults
    ? Array.from(
        rawResults.data.reduce((map, c) => {
          const name = c.card_name ?? 'Unknown';
          map.set(name, (map.get(name) ?? 0) + 1);
          return map;
        }, new Map<string, number>())
      )
    : [];
  const rawCopiesForName = (rawResults?.data ?? []).filter(c => c.card_name === selectedRawCardName);

  // Deduplicate search results by card_name
  const uniqueCardNames = searchResults
    ? Array.from(
        searchResults.data.reduce((map, s) => {
          const name = s.card_name ?? 'Unknown';
          if (!map.has(name)) map.set(name, 0);
          map.set(name, map.get(name)! + 1);
          return map;
        }, new Map<string, number>())
      )
    : [];

  // Filter copies to exact name match, then optionally to listed-only (eBay only)
  const allCopies = copiesResult?.data.filter(c => c.card_name === selectedCardName && !c.is_personal_collection) ?? [];
  const copiesBeforeGrade = (platform === 'ebay' && listedOnly) ? allCopies.filter(c => c.is_listed) : allCopies;
  const listedCount = allCopies.filter(c => c.is_listed).length;

  // Grade breakdown for the filter tabs. Formatted as "COMPANY LABEL" to
  // distinguish PSA MINT 9 vs BGS MINT 9 when both exist on the same card.
  const saleGradeBreakdown = copiesBeforeGrade.reduce((map, c) => {
    const key = [c.company, c.grade_label].filter(Boolean).join(' ') || 'Ungraded';
    map.set(key, (map.get(key) ?? 0) + 1);
    return map;
  }, new Map<string, number>());
  const saleGradeKeys = Array.from(saleGradeBreakdown.keys());
  const activeSaleGrade = saleGradeFilter ?? saleGradeKeys[0] ?? null;
  const copies = saleGradeKeys.length > 1 && activeSaleGrade
    ? copiesBeforeGrade.filter(c => {
        const key = [c.company, c.grade_label].filter(Boolean).join(' ') || 'Ungraded';
        return key === activeSaleGrade;
      })
    : copiesBeforeGrade;

  // Set-listing detection comes from the server (is_set_listing): true when
  // the slab's ebay_listing_url has at least one sibling active listing for
  // a DIFFERENT card identity. Multiple copies of the same card on one URL
  // (a qty-N single listing) is NOT a set and must not be flagged.
  const setMemberIds = new Set(copies.filter(c => c.is_set_listing).map(c => c.id));
  const firstNonSetCopy = copies.find(c => !setMemberIds.has(c.id)) ?? null;
  // FIFO is per (company, grade_label) bucket: the FIFO badge should mark the
  // earliest-cert non-set copy within each grade so the picker doesn't suggest
  // a PSA 6 when the user is recording a PSA 8 sale.
  const fifoIdByGrade = new Map<string, string>();
  for (const c of copies) {
    if (setMemberIds.has(c.id)) continue;
    const key = `${c.company ?? '—'}|${c.grade_label ?? '—'}`;
    if (!fifoIdByGrade.has(key)) fifoIdByGrade.set(key, c.id);
  }
  const fifoIds = new Set(fifoIdByGrade.values());

  // Auto-select FIFO — first NON-set-listing copy. Skipping set members
  // means clicking Record Sale on a card that happens to lead with a set
  // never accidentally puts that cert in the cart.
  // Use functional setState so we don't clobber a user's manual click on
  // every render (copies is a fresh array ref each render).
  useEffect(() => {
    if (step !== 'copies') return;
    setSelectedCard(prev => {
      if (prev && copies.some(c => c.id === prev.id)) return prev;
      return firstNonSetCopy;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copies, step]);

  // Auto-jump on exact cert-# search: when the user types a numeric cert #
  // (3+ digits) into the graded search and it matches exactly one row's
  // cert_number, skip the names dropdown and navigate straight to the
  // copies step with that cert pre-selected. The set-member confirm gate
  // on Continue still applies, so a set cert won't slip through silently.
  useEffect(() => {
    if (step !== 'search') return;
    const term = debouncedSearch.trim();
    if (!/^\d{3,}$/.test(term)) return;
    const match = searchResults?.data.find(s => String(s.cert_number ?? '') === term);
    if (!match || !match.card_name) return;
    setSelectedCardName(match.card_name);
    setCardSearch(match.card_name);
    setSelectedCard(match);
    setStep('copies');
     
  }, [searchResults, debouncedSearch, step]);


  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cardId = saleMode === 'raw' ? selectedRawCard?.id : selectedCard?.id;
    if (!cardId) { toast.error('Select a card'); return; }
    // Empty is invalid; 0 is allowed (giveaway / total loss). Reject inputs
    // that strip to nothing (e.g. "$") so we don't silently submit 0.
    if (!strikePrice.trim() || !/\d/.test(strikePrice) || parseDollars(strikePrice) < 0) {
      toast.error('Enter a strike price (0 is OK for giveaways)'); return;
    }
    // Raw lots can carry quantity > 1; validate the user-entered qty.
    let qtyToSell: number | undefined;
    if (saleMode === 'raw' && selectedRawCard) {
      const max = selectedRawCard.quantity;
      const qty = parseInt(rawSaleQty || '1', 10);
      if (!Number.isFinite(qty) || qty < 1) { toast.error('Quantity must be at least 1'); return; }
      if (qty > max) { toast.error(`Only ${max} of these in inventory; can't sell ${qty}`); return; }
      qtyToSell = qty;
    }
    const strikeCents = toCents(strikePrice);
    const earningsCents = platform === 'ebay' && orderEarnings ? toCents(orderEarnings) : strikeCents;
    const feesCents = Math.max(0, strikeCents - earningsCents);
    setSubmitting(true);
    try {
      await api.post('/sales', {
        card_instance_id: cardId,
        listing_id: saleMode === 'raw' ? undefined : (selectedCard?.listing_id ?? undefined),
        platform,
        card_show_id: platform === 'card_show' && cardShowId ? cardShowId : undefined,
        sale_price: strikePrice,
        platform_fees: feesCents > 0 ? String(feesCents / 100) : undefined,
        currency,
        sold_at: soldAt || undefined,
        unique_id: platform === 'ebay' ? (orderNumber || undefined) : undefined,
        unique_id_2: notes || undefined,
        order_details_link: platform === 'ebay' ? (ebayLink || undefined) : undefined,
        quantity: qtyToSell,
      });
      toast.success('Sale recorded!');
      invalidateAfterSale(queryClient);
      onClose();
     
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to record sale'));
    } finally {
      setSubmitting(false);
    }
  }

  // Identity for URL-lookup rows: part number + numeric grade + company, the
  // same key the pricing and @show queries use. Previously this matched on
  // card_name + grade_label, both of which fragment — grade_label because PSA
  // 10 appears under four different label strings, card_name because overrides
  // differ in casing between import sources. Falls back to the name only when
  // a row has no part number.
  function urlRowIdentity(r: BulkUrlRow): string {
    return `${r.sku ?? r.card_name ?? ''}|${r.numeric_grade ?? r.grade_label ?? ''}|${r.company ?? ''}`;
  }

  function bulkItemFromUrlRow(r: BulkUrlRow): BulkCartItem {
    return {
      cart_entry_id: crypto.randomUUID(),
      id: r.id,
      listing_id: r.listing_id,
      card_name: r.card_name,
      set_name: r.set_name,
      cert_number: r.cert_number,
      grade_label: r.grade_label ?? r.condition,
      company: r.company,
      raw_purchase_label: r.raw_purchase_label,
      sticker_price_input: r.card_show_price ? (r.card_show_price / 100).toFixed(2) : '',
      final_price_input: r.card_show_price ? (r.card_show_price / 100).toFixed(2) : '',
      card_type: r.cert_number ? 'graded' : 'raw',
      quantity: 1,
      // URL-lookup path doesn't return the source lot quantity; default to
      // 1 (the lookup is per-listing, which is usually one card anyway).
      lot_quantity: 1,
      card_show_price: r.card_show_price ?? null,
      listed_price: r.list_price ?? r.listed_price ?? null,
      is_listed: true,  // came from /listings/by-url so it IS listed
    };
  }

  async function handleBulkUrlLookup() {
    if (!bulkUrl.trim()) return;
    setBulkUrlLoading(true);
    try {
      const res = await api.get('/listings/by-url/all', { params: { url: bulkUrl.trim() } });
      const rows: BulkUrlRow[] = res.data.data;
      if (!rows.length) { toast.error('No active listings found for that URL'); return; }
      const alreadyAdded = new Set(bulkCart.map(c => c.id));
      const available = rows
        .filter(r => !alreadyAdded.has(r.id))
        .sort((a, b) => compareCertAsc(a, b) || (a.cert_number ?? '').localeCompare(b.cert_number ?? ''));
      if (!available.length) { toast('All cards from that URL are already in the cart'); return; }

      const identities = new Set(available.map(urlRowIdentity));

      // Multi-qty listing: every remaining row is the SAME card, so the number
      // that sold is genuinely unknown and has to be asked. Previously these
      // collapsed to a single row and the rest were dropped silently, which
      // under-recorded the sale and left the other copies showing as in stock.
      if (identities.size === 1 && available.length > 1) {
        const head = available[0];
        setUrlQtyPrompt({
          cardName: head.card_name ?? 'this card',
          gradeLabel: head.grade_label,
          company: head.company,
          rows: available,
          qty: String(available.length),
        });
        return;
      }

      // Set listing (or a single card): one per identity is the only sensible
      // reading — a buyer taking the set takes one of each.
      const seen = new Set<string>();
      const newItems = available
        .filter(r => {
          const key = urlRowIdentity(r);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .map(bulkItemFromUrlRow);

      setBulkCart(prev => [...prev, ...newItems]);
      toast.success(`Added ${newItems.length} card${newItems.length !== 1 ? 's' : ''} from listing`);
      setBulkUrl('');

    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not find listing'));
    } finally {
      setBulkUrlLoading(false);
    }
  }

  // Commit the answer to the multi-qty prompt: take the first N rows, which are
  // already cert-ascending, so "2 sold" means the two oldest certs.
  function confirmUrlQty() {
    if (!urlQtyPrompt) return;
    const n = Math.min(Math.max(parseInt(urlQtyPrompt.qty, 10) || 0, 1), urlQtyPrompt.rows.length);
    const picked = urlQtyPrompt.rows.slice(0, n).map(bulkItemFromUrlRow);
    setBulkCart(prev => [...prev, ...picked]);
    toast.success(`Added ${n} of ${urlQtyPrompt.rows.length} cop${urlQtyPrompt.rows.length === 1 ? 'y' : 'ies'}`);
    setUrlQtyPrompt(null);
    setBulkUrl('');
  }

  // ── Step: platform-type ───────────────────────────────────────────────────

  if (step === 'platform-type') return (
    <div className="space-y-3">
      <p className="text-xs text-zinc-500">Where is this sale from?</p>
      <div className="grid grid-cols-2 gap-3">
        <button type="button"
          onClick={() => { setPlatform('ebay'); setListedOnly(true); setStep('type'); }}
          className="rounded-xl border-2 border-indigo-500 bg-indigo-500/10 px-4 py-5 text-left hover:bg-indigo-500/20 transition-colors">
          <p className="text-sm font-semibold text-indigo-300">eBay</p>
          <p className="text-xs text-zinc-500 mt-0.5">Listed inventory, FIFO cert selection</p>
        </button>
        <button type="button"
          onClick={() => { setPlatform('card_show'); setListedOnly(false); setStep('type'); }}
          className="rounded-xl border-2 border-zinc-700 bg-zinc-800/40 px-4 py-5 text-left hover:border-zinc-500 hover:bg-zinc-800 transition-colors">
          <p className="text-sm font-semibold text-zinc-200">Other</p>
          <p className="text-xs text-zinc-500 mt-0.5">Card shows, private sales, etc.</p>
        </button>
      </div>
      <div className="flex justify-end pt-1">
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );

  // ── Step: type ────────────────────────────────────────────────────────────

  if (step === 'type') return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 mb-1">
        <button type="button" onClick={() => setStep('platform-type')} className="text-xs text-zinc-500 hover:text-zinc-300">← Back</button>
        <span className="text-xs text-zinc-600">{platform === 'ebay' ? 'eBay' : 'Other'}</span>
      </div>
      <p className="text-xs text-zinc-500">What type of card are you selling?</p>
      <div className={cn('grid gap-3',
        platform === 'ebay' ? 'grid-cols-4'
        : platform === 'card_show' ? 'grid-cols-3'
        : 'grid-cols-2')}>
        <button type="button"
          onClick={() => { setSaleMode('graded'); setStep(platform === 'ebay' ? 'search' : 'other-lookup'); }}
          className="rounded-xl border-2 border-indigo-500 bg-indigo-500/10 px-4 py-5 text-left hover:bg-indigo-500/20 transition-colors">
          <p className="text-sm font-semibold text-indigo-300">Graded</p>
          <p className="text-xs text-zinc-500 mt-0.5">PSA, BGS, CGC slabs</p>
        </button>
        <button type="button"
          onClick={() => { setSaleMode('raw'); setStep(platform === 'ebay' ? 'raw-search' : 'other-lookup'); }}
          className="rounded-xl border-2 border-zinc-700 bg-zinc-800/40 px-4 py-5 text-left hover:border-zinc-500 hover:bg-zinc-800 transition-colors">
          <p className="text-sm font-semibold text-zinc-200">Raw</p>
          <p className="text-xs text-zinc-500 mt-0.5">Ungraded cards</p>
        </button>
        {platform === 'card_show' && (
          <button type="button"
            onClick={() => { setBulkCart([]); setBulkSearch(''); setBulkDiscount(''); setBulkFinalTotal(''); setBulkUrl(''); setBulkSearchMode('search'); setStep('bulk-search'); }}
            className="rounded-xl border-2 border-teal-600/60 bg-teal-500/10 px-4 py-5 text-left hover:bg-teal-500/20 transition-colors">
            <p className="text-sm font-semibold text-teal-300">Bulk Sale</p>
            <p className="text-xs text-zinc-500 mt-0.5">Multiple cards, one transaction</p>
          </button>
        )}
        {platform === 'ebay' && (
          <button type="button"
            onClick={() => { setBulkPricingMode('split'); setBulkCart([]); setBulkSearch(''); setBulkDiscount(''); setBulkFinalTotal(''); setBulkUrl(''); setBulkSearchMode('search'); setStep('bulk-search'); }}
            className="rounded-xl border-2 border-teal-600/60 bg-teal-500/10 px-4 py-5 text-left hover:bg-teal-500/20 transition-colors">
            <p className="text-sm font-semibold text-teal-300">Set Listing</p>
            <p className="text-xs text-zinc-500 mt-0.5">Multiple cards, total split evenly</p>
          </button>
        )}
        {platform === 'ebay' && (
          <button type="button"
            onClick={() => { setBulkPricingMode('per_item'); setBulkCart([]); setBulkSearch(''); setBulkDiscount(''); setBulkFinalTotal(''); setBulkUrl(''); setBulkSearchMode('search'); setOrderEarnings(''); setStrikePrice(''); setSplitOrderDetails(false); setOrderDetailsOverrides({}); setStep('bulk-search'); }}
            className="rounded-xl border-2 border-sky-600/60 bg-sky-500/10 px-4 py-5 text-left hover:bg-sky-500/20 transition-colors">
            <p className="text-sm font-semibold text-sky-300">Combined Order</p>
            <p className="text-xs text-zinc-500 mt-0.5">Multiple listings, one buyer</p>
          </button>
        )}
      </div>
      <div className="flex justify-end pt-1">
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );

  // ── Step 1a: Search by card name (graded) ─────────────────────────────────

  if (step === 'search') return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setStep('type')} className="text-xs text-zinc-500 hover:text-zinc-300">← Back</button>
          <span className="text-xs text-zinc-600">Graded</span>
        </div>
        {platform === 'ebay' && (
          <div className="flex gap-1">
            {(['name', 'url'] as const).map((m) => (
              <button key={m} type="button" onClick={() => setGradedSearchMode(m)}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${gradedSearchMode === m ? 'bg-indigo-600 text-white' : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'}`}>
                {m === 'name' ? 'Name' : 'Listing URL'}
              </button>
            ))}
          </div>
        )}
      </div>

      {(platform !== 'ebay' || gradedSearchMode === 'name') ? (
        <>
          <div className="relative">
            <Input label="Search Card" placeholder="Card name or cert number…"
              value={cardSearch} onChange={(e) => setCardSearch(e.target.value)}
              autoComplete="off" autoFocus />
            {isSearching && <Loader2 size={13} className="absolute right-3 top-[30px] animate-spin text-zinc-500" />}
          </div>
          {debouncedSearch.length >= 2 && (
            uniqueCardNames.length > 0 ? (
              <div className="rounded-lg border border-zinc-700 overflow-hidden">
                {uniqueCardNames.map(([name, count]) => (
                  <button key={name} type="button"
                    className="w-full text-left px-4 py-3 hover:bg-zinc-800 border-b border-zinc-700/40 last:border-0 flex items-center justify-between gap-3 transition-colors"
                    onClick={() => { setSelectedCardName(name); setCardSearch(name); setSelectedCard(null); setSaleGradeFilter(null); setStep('copies'); }}>
                    <span className="text-sm text-zinc-200 truncate">{name}</span>
                    <span className="shrink-0 text-[10px] text-zinc-500 tabular-nums">{count} unsold</span>
                  </button>
                ))}
              </div>
            ) : !isSearching ? (
              <p className="text-xs text-zinc-500 px-1">No unsold copies found.</p>
            ) : null
          )}
        </>
      ) : (
        <>
          <Input label="eBay Listing URL" type="url" placeholder="https://www.ebay.com/itm/…"
            value={listingUrl} onChange={(e) => setListingUrl(e.target.value)} autoFocus />
          <Button type="button" disabled={!listingUrl || urlLookupLoading}
            onClick={async () => {
              setUrlLookupLoading(true);
              try {
                const res = await api.get('/listings/by-url', { params: { url: listingUrl } });
                setSelectedCard(res.data.data);
                setStep('details');
              } catch {
                toast.error('No active listing found for that URL');
              } finally {
                setUrlLookupLoading(false);
              }
            }}>
            {urlLookupLoading ? <Loader2 size={14} className="animate-spin" /> : null}
            Find Card
          </Button>
        </>
      )}

      <div className="flex justify-end pt-1">
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );

  // ── Step 1b: Select copy (all unsold, FIFO pre-selected) ──────────────────

  if (step === 'copies') return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <button type="button" onClick={() => { setStep('search'); setSelectedCard(null); setSelectedCardName(null); setSaleGradeFilter(null); }}
            className="text-xs text-zinc-500 hover:text-zinc-300 shrink-0">← Back</button>
          <p className="text-xs font-medium text-zinc-300 truncate">{selectedCardName}</p>
        </div>
        {/* Listed-only toggle */}
        <button type="button"
          onClick={() => setListedOnly(v => !v)}
          className={`shrink-0 flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full border transition-colors ${
            listedOnly
              ? 'bg-green-500/15 border-green-500/30 text-green-400'
              : 'bg-zinc-800 border-zinc-700 text-zinc-400 hover:text-zinc-200'
          }`}>
          <span className={`w-1.5 h-1.5 rounded-full ${listedOnly ? 'bg-green-400' : 'bg-zinc-600'}`} />
          {listedOnly ? `Listed (${listedCount})` : `All (${allCopies.length})`}
        </button>
      </div>

      {/* Grade filter tabs — only shown when there's more than one grade */}
      {saleGradeKeys.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {saleGradeKeys.map(grade => (
            <button key={grade} type="button"
              onClick={() => { setSaleGradeFilter(grade); setSelectedCard(null); }}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                activeSaleGrade === grade
                  ? 'border-indigo-500 bg-indigo-500/15 text-indigo-300'
                  : 'border-zinc-700 bg-zinc-800/40 text-zinc-400 hover:text-zinc-200 hover:border-zinc-600'
              }`}>
              {grade}
              <span className={`ml-1.5 tabular-nums ${activeSaleGrade === grade ? 'text-indigo-400' : 'text-zinc-600'}`}>
                {saleGradeBreakdown.get(grade)}
              </span>
            </button>
          ))}
        </div>
      )}

      {isLoadingCopies ? (
        <div className="flex items-center justify-center py-8 text-zinc-600 text-sm">
          <Loader2 size={16} className="animate-spin mr-2" /> Loading copies…
        </div>
      ) : copies.length === 0 ? (
        <div className="py-6 text-center space-y-1">
          <p className="text-sm text-zinc-500">
            {listedOnly ? 'No listed copies found.' : 'No unsold copies found.'}
          </p>
          {listedOnly && allCopies.length > 0 && (
            <button type="button" onClick={() => setListedOnly(false)}
              className="text-xs text-indigo-400 hover:text-indigo-300">
              Show all {allCopies.length} unsold copies
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
          {copies.map((copy) => {
            const isFifo     = fifoIds.has(copy.id);
            const isSet      = setMemberIds.has(copy.id);
            const isSelected = selectedCard?.id === copy.id;
            return (
              <button key={copy.id} type="button"
                onClick={() => {
                  if (isSet && (!selectedCard || selectedCard.id !== copy.id)) {
                    setSetConfirm({ copy, context: 'pick' });
                    return;
                  }
                  setSelectedCard(copy);
                }}
                className={`w-full text-left rounded-lg border px-3 py-2.5 transition-colors ${
                  isSelected
                    ? 'border-amber-500/50 bg-amber-500/10'
                    : isSet
                      ? 'border-rose-500/30 bg-rose-500/5 hover:bg-rose-500/10'
                      : 'border-zinc-700/50 bg-zinc-800/40 hover:bg-zinc-800'
                }`}>
                <div className="flex items-center gap-2">
                  {isFifo && (
                    <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded px-1 py-0.5">FIFO</span>
                  )}
                  {isSet && (
                    <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded px-1 py-0.5">SET</span>
                  )}
                  <span className="text-sm font-mono text-zinc-200">
                    {copy.cert_number ? `#${String(copy.cert_number).padStart(8, '0')}` : 'No cert'}
                  </span>
                  <span className="text-xs text-zinc-400">{copy.company} {copy.grade_label}</span>
                  {copy.listed_price && (
                    <span className="text-xs text-zinc-500">{formatCurrency(copy.listed_price, copy.currency)}</span>
                  )}
                  {isSelected && <span className="ml-auto text-[10px] text-amber-400 font-medium">Selected</span>}
                </div>
                {copy.raw_purchase_date && (
                  <p className="text-[10px] text-zinc-600 mt-0.5">
                    Purchased {formatDate(copy.raw_purchase_date)}
                  </p>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="button" disabled={!selectedCard} onClick={() => {
          // Final guard: if the user reached Continue with a set-listing cert
          // selected (e.g. via the cert-search auto-jump), prompt via the
          // styled Modal below so individual sale of a set member is never
          // silent. window.confirm is forbidden — see CLAUDE.md UI rules.
          if (selectedCard && setMemberIds.has(selectedCard.id)) {
            setSetConfirm({ copy: selectedCard, context: 'continue' });
            return;
          }
          setStep('details');
        }}>
          Continue →
        </Button>
      </div>

      <Modal
        open={!!setConfirm}
        onClose={() => setSetConfirm(null)}
        title="Set listing cert">
        {setConfirm && (
          <div className="space-y-4">
            <p className="text-sm text-zinc-300 leading-relaxed">
              Cert <span className="font-mono text-zinc-100">#{setConfirm.copy.cert_number ?? '?'}</span> is part of
              an eBay <span className="text-rose-400 font-medium">set listing</span> (multiple different cards under
              one URL). Selling it on its own will leave the rest of the set inside the listing.
            </p>
            <p className="text-xs text-zinc-500 leading-relaxed">
              Use the <span className="text-zinc-300">Set Listing</span> sale flow (Record Sale → eBay → Set Listing)
              to sell the whole set in one go. Or continue here to sell just this cert.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={() => setSetConfirm(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                className="bg-rose-600 hover:bg-rose-500 text-white border-0"
                onClick={() => {
                  setSelectedCard(setConfirm.copy);
                  const next = setConfirm.context;
                  setSetConfirm(null);
                  if (next === 'continue') setStep('details');
                }}>
                Sell single cert anyway
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );

  // ── Step: raw-search ─────────────────────────────────────────────────────

  if (step === 'raw-search') return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setStep('type')} className="text-xs text-zinc-500 hover:text-zinc-300">← Back</button>
          <span className="text-xs text-zinc-600">Raw</span>
        </div>
        <div className="flex gap-1">
          {(['name', 'id', 'url'] as const).map((m) => (
            <button key={m} type="button" onClick={() => setRawSearchMode(m)}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${rawSearchMode === m ? 'bg-indigo-600 text-white' : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'}`}>
              {m === 'name' ? 'Name' : m === 'id' ? 'Purchase ID' : 'Listing URL'}
            </button>
          ))}
        </div>
      </div>

      {rawSearchMode === 'url' ? (
        <>
          <Input label="eBay Listing URL" type="url" placeholder="https://www.ebay.com/itm/…"
            value={rawListingUrl} onChange={(e) => setRawListingUrl(e.target.value)} autoFocus />
          <Button type="button" disabled={!rawListingUrl || rawUrlLookupLoading}
            onClick={async () => {
              setRawUrlLookupLoading(true);
              try {
                const res = await api.get('/listings/by-url', { params: { url: rawListingUrl } });
                const d = res.data.data;
                setSelectedRawCard({
                  id: d.id,
                  card_name: d.card_name,
                  set_name: d.set_name,
                  card_number: null,
                  condition: d.condition ?? null,
                  quantity: 1,
                  purchase_cost: null,
                  currency: d.currency,
                  raw_purchase_label: d.raw_purchase_label ?? null,
                  is_listed: true,
                  listed_price: d.listed_price ?? null,
                  listing_id: d.listing_id ?? null,
                  card_show_price: d.card_show_price ?? null,
                  location_name: d.location_name ?? null,
                });
                setStep('details');
              } catch {
                toast.error('No active raw listing found for that URL');
              } finally {
                setRawUrlLookupLoading(false);
              }
            }}>
            {rawUrlLookupLoading ? <Loader2 size={14} className="animate-spin" /> : null}
            Find Card
          </Button>
        </>
      ) : (
        <>
          <div className="relative">
            <Input
              label="Search Card"
              placeholder={rawSearchMode === 'name' ? 'Card name or part number…' : 'Purchase ID (e.g. 2026R10)…'}
              value={rawSearch} onChange={(e) => setRawSearch(e.target.value)}
              autoComplete="off" autoFocus
            />
            {isRawSearching && <Loader2 size={13} className="absolute right-3 top-[30px] animate-spin text-zinc-500" />}
          </div>

          {debouncedRawSearch.length >= 2 && (
            rawSearchMode === 'name' ? (
              uniqueRawCardNames.length > 0 ? (
                <div className="rounded-lg border border-zinc-700 overflow-hidden">
                  {uniqueRawCardNames.map(([name, count]) => (
                    <button key={name} type="button"
                      className="w-full text-left px-4 py-3 hover:bg-zinc-800 border-b border-zinc-700/40 last:border-0 flex items-center justify-between gap-3 transition-colors"
                      onClick={() => { setSelectedRawCardName(name); setSelectedRawCard(null); setStep('raw-select'); }}>
                      <span className="text-sm text-zinc-200 truncate">{name}</span>
                      <span className="shrink-0 text-[10px] text-zinc-500 tabular-nums">{count} card{count !== 1 ? 's' : ''}</span>
                    </button>
                  ))}
                </div>
              ) : !isRawSearching ? (
                <p className="text-xs text-zinc-500 px-1">No raw cards found for sale.</p>
              ) : null
            ) : (
              (rawResults?.data ?? []).length > 0 ? (
                <div className="rounded-lg border border-zinc-700 overflow-hidden">
                  {(rawResults?.data ?? []).map((card) => (
                    <button key={card.id} type="button"
                      className="w-full text-left px-4 py-3 hover:bg-zinc-800 border-b border-zinc-700/40 last:border-0 transition-colors"
                      onClick={() => { setSelectedRawCard(card); setStep('details'); }}>
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-mono text-sm text-indigo-300">{card.raw_purchase_label ?? '—'}</span>
                        {card.condition && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-zinc-700/60 text-zinc-300">{card.condition}</span>}
                      </div>
                      <p className="text-[11px] text-zinc-500 mt-0.5 truncate">{card.card_name}</p>
                    </button>
                  ))}
                </div>
              ) : !isRawSearching ? (
                <p className="text-xs text-zinc-500 px-1">No raw cards found for that ID.</p>
              ) : null
            )
          )}
        </>
      )}

      <div className="flex justify-end pt-1">
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );

  // ── Step: raw-select ─────────────────────────────────────────────────────

  if (step === 'raw-select') return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 min-w-0">
        <button type="button" onClick={() => { setStep('raw-search'); setSelectedRawCardName(null); setSelectedRawCard(null); }}
          className="text-xs text-zinc-500 hover:text-zinc-300 shrink-0">← Back</button>
        <p className="text-xs font-medium text-zinc-300 truncate">{selectedRawCardName}</p>
      </div>

      <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
        {rawCopiesForName.map((copy) => {
          // FIFO per condition bucket: NM/LP/MP each get their own badge so a
          // NM sale doesn't get pointed at the oldest LP lot.
          const isFifo = rawCopiesForName.find(c => (c.condition ?? '—') === (copy.condition ?? '—'))?.id === copy.id;
          const isSelected = selectedRawCard?.id === copy.id;
          return (
            <button key={copy.id} type="button"
              onClick={() => setSelectedRawCard(copy)}
              className={`w-full text-left rounded-lg border px-3 py-2.5 transition-colors ${
                isSelected ? 'border-amber-500/50 bg-amber-500/10' : 'border-zinc-700/50 bg-zinc-800/40 hover:bg-zinc-800'
              }`}>
              <div className="flex items-center gap-2">
                {isFifo && (
                  <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded px-1 py-0.5">FIFO</span>
                )}
                <span className="text-sm font-mono text-zinc-200">{copy.raw_purchase_label ?? '—'}</span>
                {copy.condition && <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-zinc-700/60 text-zinc-300">{copy.condition}</span>}
                <span className="text-[10px] text-zinc-500">{copy.quantity} card{copy.quantity !== 1 ? 's' : ''}</span>
                {isSelected && <span className="ml-auto text-[10px] text-amber-400 font-medium">Selected</span>}
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="button" disabled={!selectedRawCard} onClick={() => setStep('details')}>
          Continue →
        </Button>
      </div>
    </div>
  );

  // ── Step: other-lookup ───────────────────────────────────────────────────

  if (step === 'other-lookup') return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setStep('type')} className="text-xs text-zinc-500 hover:text-zinc-300">← Back</button>
        <span className="text-xs text-zinc-600">{saleMode === 'graded' ? 'Graded' : 'Raw'}</span>
      </div>

      <div className="relative">
        <Input
          label={saleMode === 'graded' ? 'Cert # or Card Name' : 'Purchase ID or Card Name'}
          placeholder={saleMode === 'graded' ? 'e.g. 12345678 or Charizard…' : 'e.g. 2026R117 or Charizard…'}
          value={saleMode === 'graded' ? cardSearch : rawSearch}
          onChange={(e) => saleMode === 'graded' ? setCardSearch(e.target.value) : setRawSearch(e.target.value)}
          autoFocus autoComplete="off"
        />
        {(isSearching || isRawSearching) && (
          <Loader2 size={13} className="absolute right-3 top-[30px] animate-spin text-zinc-500" />
        )}
      </div>

      {saleMode === 'graded' ? (
        debouncedSearch.length >= 2 && (
          (searchResults?.data.length ?? 0) > 0 ? (
            <div className="rounded-lg border border-zinc-700 overflow-hidden max-h-72 overflow-y-auto">
              {searchResults!.data.map((card) => (
                <button key={card.id} type="button"
                  className="w-full text-left px-4 py-3 hover:bg-zinc-800 border-b border-zinc-700/40 last:border-0 transition-colors"
                  onClick={() => { setSelectedCard(card); setStep('details'); }}>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-zinc-200 truncate">{card.card_name}</span>
                    <span className="text-xs text-zinc-500 shrink-0">{card.company} {card.grade_label}</span>
                  </div>
                  {card.cert_number && (
                    <p className="text-[10px] font-mono text-zinc-500 mt-0.5">#{String(card.cert_number).padStart(8, '0')}</p>
                  )}
                  {card.is_listed && (
                    <p className="text-[10px] text-amber-400 mt-0.5">Active eBay listing — remember to delist</p>
                  )}
                </button>
              ))}
            </div>
          ) : !isSearching ? (
            <p className="text-xs text-zinc-500 px-1">No unsold graded cards found.</p>
          ) : null
        )
      ) : (
        debouncedRawSearch.length >= 2 && (
          (rawResults?.data.length ?? 0) > 0 ? (
            <div className="rounded-lg border border-zinc-700 overflow-hidden max-h-72 overflow-y-auto">
              {rawResults!.data.map((card) => (
                <button key={card.id} type="button"
                  className="w-full text-left px-4 py-3 hover:bg-zinc-800 border-b border-zinc-700/40 last:border-0 transition-colors"
                  onClick={() => { setSelectedRawCard(card); setStep('details'); }}>
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-mono text-sm text-indigo-300">{card.raw_purchase_label ?? '—'}</span>
                    {card.condition && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-zinc-700/60 text-zinc-300">{card.condition}</span>
                    )}
                  </div>
                  <p className="text-[11px] text-zinc-500 mt-0.5 truncate">{card.card_name}</p>
                  {card.is_listed && (
                    <p className="text-[10px] text-amber-400 mt-0.5">Active eBay listing — remember to delist</p>
                  )}
                </button>
              ))}
            </div>
          ) : !isRawSearching ? (
            <p className="text-xs text-zinc-500 px-1">No raw cards found for sale.</p>
          ) : null
        )
      )}

      <div className="flex justify-end pt-1">
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );

  // ── Step 2: Sale details ──────────────────────────────────────────────────

  if (step === 'details') return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Selected card summary */}
      {saleMode === 'raw' && selectedRawCard ? (
        <div className="rounded-lg bg-zinc-800/60 border border-zinc-700/50 px-4 py-3 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-zinc-100 truncate">{selectedRawCard.card_name}</p>
              <p className="text-[11px] text-zinc-500 mt-0.5">
                {selectedRawCard.set_name}{selectedRawCard.card_number ? ` · ${selectedRawCard.card_number}` : ''}
                {selectedRawCard.condition ? <span className="ml-2 font-medium px-1.5 py-0.5 rounded bg-zinc-700/60 text-zinc-300">{selectedRawCard.condition}</span> : ''}
                {/* Always render both reference prices (em-dash when null) so
                    the user can see at a glance whether a CS sticker or eBay
                    listing exists — vs the field being silently absent. */}
                <span className={`ml-2 ${selectedRawCard.card_show_price ? 'text-zinc-400' : 'text-zinc-600'}`}>
                  CS: {selectedRawCard.card_show_price ? formatCurrency(selectedRawCard.card_show_price, selectedRawCard.currency) : '—'}
                </span>
                <span className={`ml-2 ${selectedRawCard.listed_price ? 'text-zinc-400' : 'text-zinc-600'}`}>
                  Listed: {selectedRawCard.listed_price ? formatCurrency(selectedRawCard.listed_price, selectedRawCard.currency) : '—'}
                </span>
              </p>
            </div>
            <button type="button" onClick={() => setStep('raw-select')} className="text-[11px] text-indigo-400 hover:text-indigo-300 shrink-0">Change</button>
          </div>
          <div className="border-t border-zinc-700/50 pt-2 flex items-center gap-2 flex-wrap">
            <span className="text-[10px] font-bold uppercase tracking-wide text-amber-400">Ship this card</span>
            <span className="font-mono text-sm text-zinc-200">{selectedRawCard.raw_purchase_label ?? '—'}</span>
            {platform === 'ebay' && (
              <>
                <span className="text-zinc-700">·</span>
                <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">Location</span>
                <span className={`text-sm ${selectedRawCard.location_name ? 'text-zinc-300' : 'text-zinc-600 italic'}`}>
                  {selectedRawCard.location_name ?? 'No location'}
                </span>
              </>
            )}
          </div>
          {/* Always render Sell qty for raw so the user can see/confirm
              what's about to flip sold — even for qty=1 lots where the
              field is effectively read-only. */}
          <div className="flex items-center gap-2 border-t border-zinc-700/50 pt-2">
            <label className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">Sell qty</label>
            <input
              type="number" min={1} max={selectedRawCard.quantity}
              value={rawSaleQty}
              readOnly={selectedRawCard.quantity === 1}
              onChange={(e) => setRawSaleQty(e.target.value)}
              className={`w-20 px-2 py-1 text-sm bg-zinc-900 border border-zinc-700 rounded text-zinc-100 focus:outline-none focus:border-indigo-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${selectedRawCard.quantity === 1 ? 'opacity-60 cursor-not-allowed' : ''}`}
            />
            <span className="text-[11px] text-zinc-500">of {selectedRawCard.quantity} in this lot</span>
          </div>
        </div>
      ) : selectedCard ? (
        <div className="rounded-lg bg-zinc-800/60 border border-zinc-700/50 px-4 py-3 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-zinc-100 truncate">{selectedCard.card_name}</p>
              <p className="text-[11px] text-zinc-500 mt-0.5">
                {selectedCard.company} {selectedCard.grade_label}
                <span className={`ml-2 ${selectedCard.card_show_price ? 'text-zinc-400' : 'text-zinc-600'}`}>
                  CS: {selectedCard.card_show_price ? formatCurrency(selectedCard.card_show_price, selectedCard.currency) : '—'}
                </span>
                {selectedCard.listed_price
                  ? <span className="ml-2 text-zinc-400">Listed: {formatCurrency(selectedCard.listed_price, selectedCard.currency)}</span>
                  : ''}
              </p>
            </div>
            <button type="button" onClick={() => setStep('copies')} className="text-[11px] text-indigo-400 hover:text-indigo-300 shrink-0">Change</button>
          </div>
          <div className="border-t border-zinc-700/50 pt-2 flex items-center gap-2 flex-wrap">
            <span className="text-[10px] font-bold uppercase tracking-wide text-amber-400">Ship this cert</span>
            <span className="font-mono text-sm text-zinc-200">
              {selectedCard.cert_number ? `#${String(selectedCard.cert_number).padStart(8, '0')}` : '—'}
            </span>
            {platform === 'ebay' && (
              <>
                <span className="text-zinc-700">·</span>
                <span className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">Location</span>
                <span className={`text-sm ${selectedCard.location_name ? 'text-zinc-300' : 'text-zinc-600 italic'}`}>
                  {selectedCard.location_name ?? 'No location'}
                </span>
              </>
            )}
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3">
        <Select label="Sale Method" value={platform} onChange={(e) => setPlatform(e.target.value)}>
          {PLATFORMS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
        </Select>
        <Select label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
          <option value="USD">USD</option>
          <option value="JPY">JPY</option>
        </Select>
      </div>

      {platform === 'card_show' && (
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-zinc-400 uppercase tracking-wide">Card Show</label>
          <select
            value={cardShowId}
            onChange={(e) => {
              const val = e.target.value;
              if (val === '__archived__') { setShowArchived(true); return; }
              setCardShowId(val);
              const show = (cardShowsData?.data ?? []).find((s) => s.id === val);
              if (show) setSoldAt(show.show_date.slice(0, 10));
            }}
            className="w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-indigo-500 transition-colors"
          >
            <option value="">— Select show (optional) —</option>
            {(() => {
              const all = cardShowsData?.data ?? [];
              const recent = all.slice(0, 3);
              const archived = all.slice(3);
              const visibleShows = showArchived ? all : recent;
              return (
                <>
                  {visibleShows.map((s) => {
                    const fmt = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
                    const dateLabel = s.num_days > 1 && s.end_date ? `${fmt(s.show_date)} – ${fmt(s.end_date)}` : fmt(s.show_date);
                    return (
                      <option key={s.id} value={s.id}>
                        {s.name} · {dateLabel}{s.location ? ` · ${s.location}` : ''}
                      </option>
                    );
                  })}
                  {!showArchived && archived.length > 0 && (
                    <option value="__archived__">— Archived Show ({archived.length} more) —</option>
                  )}
                </>
              );
            })()}
          </select>
        </div>
      )}

      {platform === 'card_show' && (selectedCard?.is_listed || selectedRawCard?.is_listed) && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5">
          <span className="text-amber-400 text-sm shrink-0">⚠</span>
          <p className="text-xs text-amber-300 leading-relaxed">
            This card has an active eBay listing — remember to delist it after recording this sale.
          </p>
        </div>
      )}

      {/* Reference-price form lines — shown for any sale once a card is
          selected, regardless of platform. CS Price saves on blur via
          PATCH /cards/:id; Listed Price is read-only for now (editing
          would need a per-listing PATCH endpoint). selectedRawCard /
          selectedCard reflect any CS update so the summary above stays
          in sync without a refetch. */}
      {(selectedRawCard || selectedCard) && (() => {
        const activeCurrency = saleMode === 'raw'
          ? selectedRawCard?.currency ?? 'USD'
          : selectedCard?.currency ?? 'USD';
        const isEbay = platform === 'ebay';
        // On eBay sales we surface the listing price (what the buyer saw)
        // instead of the CS sticker — they're conceptually redundant and
        // the listing's list_price is the authoritative reference here.
        return (
          <>
            {!isEbay && (
              <div className="flex flex-col gap-1">
                <Input
                  label="CS Price (per card sticker)"
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={csPriceInput}
                  onChange={(e) => setCsPriceInput(e.target.value.replace(/[^\d.]/g, ''))}
                  onBlur={commitCsPrice}
                  disabled={csPriceMut.isPending}
                />
                <p className="text-[11px] text-zinc-500">Sticker price per card — independent of the total Strike Price for this sale.</p>
              </div>
            )}
            {isEbay && (() => {
              const activeListingId = saleMode === 'raw'
                ? selectedRawCard?.listing_id ?? null
                : selectedCard?.listing_id ?? null;
              const noListing = !activeListingId;
              return (
                <div className="flex flex-col gap-1">
                  <Input
                    label="Listed Price (eBay)"
                    type="text"
                    inputMode="decimal"
                    placeholder={noListing ? '— no active listing —' : '0.00'}
                    value={listedPriceInput}
                    onChange={(e) => setListedPriceInput(e.target.value.replace(/[^\d.]/g, ''))}
                    onBlur={commitListedPrice}
                    disabled={noListing || listedPriceMut.isPending}
                    className={noListing ? 'opacity-60 cursor-not-allowed' : ''}
                  />
                  <p className="text-[11px] text-zinc-500">
                    {noListing
                      ? 'No active listing — create one on the Listings page first.'
                      : <>Saves to the listing on blur ({activeCurrency}). Listings page reflects this immediately.</>}
                  </p>
                </div>
              );
            })()}
          </>
        );
      })()}

      {(() => {
        const sellQty = saleMode === 'raw' ? Math.max(1, parseInt(rawSaleQty || '1', 10) || 1) : 1;
        const isMulti = sellQty > 1;
        const strikeLabel = isMulti ? 'Strike Price (total)' : 'Strike Price';
        const priceNum = parseDollars(strikePrice);
        const perCard = isMulti && Number.isFinite(priceNum) && priceNum > 0
          ? (priceNum / sellQty).toFixed(2)
          : null;
        return platform === 'ebay' ? (
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <Input label={strikeLabel} type="text" inputMode="decimal" placeholder="0.00"
                value={strikePrice} onChange={(e) => { setStrikePrice(e.target.value); setStrikePriceDirty(true); }} />
              {perCard && <p className="text-[11px] text-zinc-500">≈ ${perCard} per card</p>}
            </div>
            <Input label="Order Earnings (After Fees)" type="text" inputMode="decimal" placeholder="0.00"
              value={orderEarnings} onChange={(e) => setOrderEarnings(e.target.value)} />
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <Input label={strikeLabel} type="text" inputMode="decimal" placeholder="0.00"
              value={strikePrice} onChange={(e) => { setStrikePrice(e.target.value); setStrikePriceDirty(true); }} />
            {perCard && <p className="text-[11px] text-zinc-500">≈ ${perCard} per card</p>}
          </div>
        );
      })()}

      {platform === 'ebay' && (
        <>
          <Input label="eBay Order Details Link" type="url" placeholder="https://www.ebay.com/…"
            value={ebayLink}
            onChange={(e) => {
              const val = e.target.value;
              setEbayLink(val);
              // Auto-extract orderid from the pasted URL on the way in, but
              // only when Order # is empty — never clobber a value the user
              // has typed or already auto-filled. Edits to the URL after
              // that point leave Order # alone.
              if (val && !orderNumber) {
                const parsed = parseEbayOrderId(val);
                if (parsed) setOrderNumber(parsed);
              }
            }} />
          <Input label="Order #" placeholder="e.g. eBay order number"
            value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} />
        </>
      )}

      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium text-zinc-400 uppercase tracking-wide">Sold Date</label>
        <input type="date" value={soldAt} onChange={(e) => setSoldAt(e.target.value)}
          min={showDateMin} max={showDateMax}
          className="w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-indigo-500 transition-colors [color-scheme:dark]" />
      </div>

      <Input label="Notes" placeholder="Card Show, Location, Person, Etc..."
        value={notes} onChange={(e) => setNotes(e.target.value)} />

      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={() => {
          if (platform !== 'ebay') { setStep('other-lookup'); return; }
          setStep(saleMode === 'raw' ? (rawSearchMode === 'id' ? 'raw-search' : 'raw-select') : (gradedSearchMode === 'url' ? 'search' : 'copies'));
        }}>Back</Button>
        <Button type="submit" disabled={submitting}>
          {submitting && <Loader2 size={14} className="animate-spin" />}
          Record Sale
        </Button>
      </div>
    </form>
  );

  // ── Step: bulk-search ────────────────────────────────────────────────────────

  if (step === 'bulk-search') {
    // Per-source cart-qty rollup for raw lots: lets us allow the same multi-
    // card lot to be added multiple times (one entry per discrete sale, each
    // with its own price), capped at the lot's remaining capacity.
    const rawCartQtyBySource = new Map<string, number>();
    for (const c of bulkCart) {
      if (c.card_type !== 'raw') continue;
      rawCartQtyBySource.set(c.id, (rawCartQtyBySource.get(c.id) ?? 0) + (c.quantity || 0));
    }
    const alreadyAdded = new Set(bulkCart.map(c => c.id));
    const isSearching = bulkTab === 'graded' ? isBulkSearching : isBulkRawSearching;
    const activeRows = bulkTab === 'graded' ? bulkSearchRows : bulkRawRows;
    return (
      <>
      {reAddPrompt && (
        // In-app confirm — replaces window.confirm(). z-[60] sits above the
        // parent Record Sale modal (z-50) and backdrop intercepts click-aways.
        <div className="fixed inset-0 z-[60] flex items-center justify-center">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setReAddPrompt(null)} />
          <div className="relative bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl w-full max-w-sm mx-4 p-5 space-y-3">
            <p className="text-sm font-semibold text-zinc-100">Add another entry?</p>
            <p className="text-xs text-zinc-400 leading-relaxed">
              <span className="font-medium text-zinc-200">{reAddPrompt.cardName}</span> is already in the cart
              ({reAddPrompt.usedQty} of {reAddPrompt.lotQty}). Only add another if a second copy sold at a different price.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={() => setReAddPrompt(null)}>Cancel</Button>
              <Button type="button" onClick={() => { reAddPrompt.onConfirm(); setReAddPrompt(null); }}>
                Add Another
              </Button>
            </div>
          </div>
        </div>
      )}
      <div className="space-y-3">
        <div className="flex items-center gap-2 mb-1">
          <button type="button" onClick={() => setStep('type')} className="text-xs text-zinc-500 hover:text-zinc-300">← Back</button>
          <span className="text-xs text-zinc-600">{
            platform === 'ebay'
              ? (bulkPricingMode === 'per_item' ? 'eBay · Combined Order' : 'eBay · Set Listing')
              : 'Card Show · Bulk Sale'
          }</span>
        </div>

        {bulkIsEbay && (
          <div className="flex gap-1">
            {(bulkPricingMode === 'per_item'
              ? (['search', 'url', 'paste'] as const)
              : (['search', 'url'] as const)
            ).map((m) => (
              <button key={m} type="button" onClick={() => { setBulkSearchMode(m); setBulkSearch(''); setBulkUrl(''); }}
                className={`px-3 py-1 text-xs rounded-md font-medium capitalize transition-colors ${bulkSearchMode === m ? 'bg-indigo-600 text-white' : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'}`}>
                {m === 'url' ? 'Listing URL' : m === 'paste' ? 'Paste List or Image' : 'Search'}
              </button>
            ))}
          </div>
        )}

        {bulkIsEbay && bulkSearchMode === 'paste' ? (
          <PasteOrderList
            bulkCart={bulkCart} setBulkCart={setBulkCart}
            pasteText={pasteText} setPasteText={setPasteText}
            pasteImage={pasteImage} setPasteImage={setPasteImage}
            pasteLoading={pasteLoading} setPasteLoading={setPasteLoading}
            pasteResults={pasteResults} setPasteResults={setPasteResults}
            pasteResolved={pasteResolved} setPasteResolved={setPasteResolved}
          />
        ) : bulkIsEbay && bulkSearchMode === 'url' ? (
          <div className="space-y-2">
            <Input label="eBay Listing URL" placeholder="https://www.ebay.com/itm/…"
              value={bulkUrl} onChange={(e) => setBulkUrl(e.target.value)}
              autoFocus autoComplete="off" />
            <Button type="button" variant="secondary" className="w-full"
              disabled={!bulkUrl.trim() || bulkUrlLoading || !!urlQtyPrompt}
              onClick={handleBulkUrlLookup}>
              {bulkUrlLoading ? <><Loader2 size={13} className="animate-spin mr-1.5" />Finding cards…</> : 'Find All Cards in Listing'}
            </Button>

            {/* Multi-qty listing: several copies of one card under this URL.
                The URL can't say how many sold, so ask rather than guess —
                silently taking one under-records the sale and leaves the rest
                showing as in stock. */}
            {urlQtyPrompt && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 space-y-2.5">
                <div>
                  <p className="text-xs font-semibold text-amber-200">
                    {urlQtyPrompt.rows.length} copies of this card on one listing
                  </p>
                  <p className="text-[11px] text-zinc-400 mt-0.5 whitespace-normal break-words">
                    {urlQtyPrompt.cardName}
                    {urlQtyPrompt.company ? ` · ${urlQtyPrompt.company}` : ''}
                    {urlQtyPrompt.gradeLabel ? ` ${urlQtyPrompt.gradeLabel}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-[11px] text-zinc-400 shrink-0">How many sold?</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoFocus
                    value={urlQtyPrompt.qty}
                    onChange={(e) => setUrlQtyPrompt(p => p && { ...p, qty: e.target.value.replace(/[^0-9]/g, '') })}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmUrlQty(); } }}
                    className="w-16 px-2 py-1 text-xs text-right tabular-nums rounded border bg-zinc-800 border-zinc-700 text-zinc-100 focus:outline-none focus:border-indigo-500"
                  />
                  <span className="text-[11px] text-zinc-500">of {urlQtyPrompt.rows.length}</span>
                </div>
                <p className="text-[10px] text-zinc-500">
                  Adds the {urlQtyPrompt.qty === '1' ? 'oldest cert' : 'oldest certs'} first (lowest cert number).
                </p>
                <div className="flex gap-2">
                  <Button type="button" size="sm" onClick={confirmUrlQty}
                    disabled={!urlQtyPrompt.qty || parseInt(urlQtyPrompt.qty, 10) < 1}>
                    Add {Math.min(Math.max(parseInt(urlQtyPrompt.qty, 10) || 0, 1), urlQtyPrompt.rows.length)} to cart
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setUrlQtyPrompt(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="flex gap-1">
              {(['graded', 'raw'] as const).map((t) => (
                <button key={t} type="button" onClick={() => { setBulkTab(t); setBulkSearch(''); }}
                  className={`px-3 py-1 text-xs rounded-md font-medium capitalize transition-colors ${bulkTab === t ? 'bg-indigo-600 text-white' : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'}`}>
                  {t}
                </button>
              ))}
            </div>
            <div className="relative">
              <Input label={`Search ${bulkTab === 'graded' ? 'Graded' : 'Raw'} ${platform === 'ebay' ? 'eBay Listed' : 'Card Show'} Inventory`}
                placeholder={bulkTab === 'graded' ? 'Card name or cert #…' : 'Card name…'}
                value={bulkSearch} onChange={(e) => setBulkSearch(e.target.value)}
                autoFocus autoComplete="off" />
              {isSearching && <Loader2 size={13} className="absolute right-3 top-[30px] animate-spin text-zinc-500" />}
            </div>
            <label className="flex items-center gap-2 text-[11px] text-zinc-400 cursor-pointer select-none">
              <input type="checkbox" checked={bulkExactMatch} onChange={(e) => setBulkExactMatch(e.target.checked)}
                className="accent-indigo-500" />
              Strict match — require exact term (no fuzzy/substring)
            </label>
            {bulkIsEbayCombined && (
              <p className="text-[11px] text-zinc-500">
                Showing inventory with an active eBay listing — a Combined Order prices each cert
                from its listing, so unlisted cards can't be part of one.
              </p>
            )}
          </>
        )}
        {activeRows.length > 0 ? (
          <div className="rounded-lg border border-zinc-700 overflow-hidden max-h-52 overflow-y-auto">
            {bulkTab === 'graded' ? gradedDisplayRows.map((r) => {
              // Combined Order rows are identity groups: `added` means every
              // cert in the group is already in the cart, not just this one.
              const groupLeft = groupRemaining.get(r.id);
              const added = bulkIsEbayCombined ? groupLeft === 0 : alreadyAdded.has(r.id);
              return (
                <button key={r.id} type="button" disabled={added}
                  onClick={async () => {
                    if (added) return;
                    const buildEntry = (row: SlabResult) => {
                      // Combined Order: sticker prefill comes from the eBay
                      // list_price of the row's active listing (each cert has
                      // its own). Card show + Set Listing keep the existing
                      // card_show_price prefill.
                      const isCombined = platform === 'ebay' && bulkPricingMode === 'per_item';
                      const stickerSrc = isCombined ? (row.listed_price ?? row.card_show_price) : row.card_show_price;
                      const stickerStr = stickerSrc ? (stickerSrc / 100).toFixed(2) : '';
                      const discPct = parseDollars(bulkDiscount);
                      const finalStr = stickerStr && discPct > 0
                        ? (parseDollars(stickerStr) * (1 - discPct / 100)).toFixed(2)
                        : stickerStr;
                      return {
                        cart_entry_id: crypto.randomUUID(),
                        id: row.id,
                        listing_id: row.listing_id ?? null,
                        card_name: row.card_name,
                        set_name: row.set_name,
                        cert_number: row.cert_number,
                        grade_label: row.grade_label,
                        company: row.company,
                        raw_purchase_label: null,
                        sticker_price_input: stickerStr,
                        final_price_input: finalStr,
                        card_type: 'graded' as const,
                        quantity: 1,
                        lot_quantity: 1,
                        card_show_price: row.card_show_price ?? null,
                        listed_price: row.listed_price ?? null,
                        is_listed: row.is_listed ?? false,
                      };
                    };

                    // eBay set-listing auto-pull: a genuine set listing holds
                    // several DIFFERENT cards under one URL, so clicking any
                    // member should add the whole set. Gate on the server's
                    // is_set_listing, never on listing_url alone — a multi-qty
                    // single listing (N copies of the SAME card on one URL)
                    // also shares a URL, and pulling by URL there silently
                    // dumped every copy into the cart on one click. Falls back
                    // to a single-card add when not a set, when there's no URL
                    // (card show, private sale), or when the fetch fails.
                    if (bulkIsEbay && r.is_set_listing && r.listing_url) {
                      try {
                        const res = await api.get('/listings/by-url/all', { params: { url: r.listing_url } });
                        const siblings = (res.data?.data ?? []) as SlabResult[];
                        const toAdd = siblings
                          .filter(s => !alreadyAdded.has(s.id))
                          .map(buildEntry);
                        if (toAdd.length > 1) {
                          setBulkCart(prev => [...prev, ...toAdd]);
                          toast.success(`Added ${toAdd.length} cards from set listing`);
                          return;
                        }
                      } catch { /* fall through to single-add */ }
                    }
                    setBulkCart(prev => [...prev, buildEntry(r)]);
                  }}
                  className="w-full text-left px-4 py-2.5 hover:bg-zinc-800 border-b border-zinc-700/40 last:border-0 flex items-center justify-between gap-3 transition-colors disabled:opacity-40 disabled:cursor-default">
                  <div className="min-w-0">
                    <p className="text-sm text-zinc-200 truncate flex items-center gap-1.5">
                      <span className="truncate">{r.card_name ?? '—'}</span>
                      {bulkIsEbay && r.is_listed && (
                        <span className="shrink-0 text-[9px] font-semibold uppercase tracking-wider px-1.5 py-[1px] rounded bg-sky-500/15 border border-sky-500/40 text-sky-300">eBay</span>
                      )}
                      {/* Only meaningful on Combined Order, where a row stands
                          for every same-identity cert rather than just one. */}
                      {bulkIsEbayCombined && (groupLeft ?? 0) > 1 && (
                        <span
                          className="shrink-0 text-[9px] font-semibold uppercase tracking-wider px-1.5 py-[1px] rounded bg-zinc-700/60 border border-zinc-600 text-zinc-300"
                          title={`${groupLeft} copies available — clicking adds the earliest cert (FIFO), click again for the next`}
                        >
                          ×{groupLeft}
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-zinc-500 truncate">
                      {r.set_name ?? ''}
                      {r.cert_number ? ` · #${r.cert_number}` : ''}
                      {bulkIsEbayCombined && (groupLeft ?? 0) > 1 && (
                        <span className="text-amber-500/80"> · FIFO</span>
                      )}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-xs text-zinc-400 font-medium">{r.company} {r.grade_label}</p>
                    {(() => {
                      const price = bulkIsEbay ? (r.listed_price ?? r.card_show_price) : r.card_show_price;
                      return <p className="text-xs text-zinc-500">{price ? `$${(price / 100).toFixed(2)}` : 'No price'}</p>;
                    })()}
                  </div>
                </button>
              );
            }) : bulkRawRows.map((r) => {
              // Raw multi-card lots: re-add as many discrete sales as the lot
              // has remaining capacity for. Each entry holds its own price.
              // Single-card raw rows behave like before (one-shot).
              const usedQty = rawCartQtyBySource.get(r.id) ?? 0;
              const lotQty = r.quantity || 1;
              const added = usedQty >= lotQty;
              return (
                <button key={r.id} type="button" disabled={added}
                  onClick={() => {
                    if (added) return;
                    const doAdd = () => {
                      const rawStickerStr = r.card_show_price ? (r.card_show_price / 100).toFixed(2) : '';
                      const rawDiscPct = parseDollars(bulkDiscount);
                      const rawFinalStr = rawStickerStr && rawDiscPct > 0
                        ? (parseDollars(rawStickerStr) * (1 - rawDiscPct / 100)).toFixed(2)
                        : rawStickerStr;
                      setBulkCart(prev => [...prev, {
                        cart_entry_id: crypto.randomUUID(),
                        id: r.id,
                        listing_id: r.listing_id ?? null,
                        card_name: r.card_name,
                        set_name: r.set_name,
                        cert_number: null,
                        grade_label: r.condition,
                        company: null,
                        raw_purchase_label: r.raw_purchase_label ?? null,
                        sticker_price_input: rawStickerStr,
                        final_price_input: rawFinalStr,
                        card_type: 'raw',
                        quantity: 1,
                        lot_quantity: lotQty,
                        card_show_price: r.card_show_price ?? null,
                        listed_price: r.listed_price ?? null,
                        is_listed: r.is_listed ?? false,
                      }]);
                    };
                    // Re-add confirm — multi-add is intentional only when the
                    // copies sold at different prices. Click-happy users were
                    // accidentally double-adding the same card.
                    if (usedQty > 0) {
                      setReAddPrompt({
                        cardName: r.card_name ?? 'This card',
                        usedQty,
                        lotQty,
                        onConfirm: doAdd,
                      });
                      return;
                    }
                    doAdd();
                  }}
                  className="w-full text-left px-4 py-2.5 hover:bg-zinc-800 border-b border-zinc-700/40 last:border-0 flex items-center justify-between gap-3 transition-colors disabled:opacity-40 disabled:cursor-default">
                  <div className="min-w-0">
                    <p className="text-sm text-zinc-200 truncate flex items-center gap-1.5">
                      <span className="truncate">{r.card_name ?? '—'}</span>
                      {bulkIsEbay && r.is_listed && (
                        <span className="shrink-0 text-[9px] font-semibold uppercase tracking-wider px-1.5 py-[1px] rounded bg-sky-500/15 border border-sky-500/40 text-sky-300">eBay</span>
                      )}
                      {usedQty > 0 && (
                        <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30">
                          in cart ×{usedQty}
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-zinc-500 truncate">{r.set_name ?? ''}{r.raw_purchase_label ? ` · ${r.raw_purchase_label}` : ''}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-xs text-zinc-400 font-medium">{r.condition ?? 'Raw'}</p>
                    {(() => {
                      const price = bulkIsEbay ? (r.listed_price ?? r.card_show_price) : r.card_show_price;
                      return <p className="text-xs text-zinc-500">{price ? `$${(price / 100).toFixed(2)}` : 'No price'}</p>;
                    })()}
                  </div>
                </button>
              );
            })}
          </div>
        ) : !isSearching && bulkSearch.length >= 1 && !(bulkIsEbay && bulkSearchMode === 'url') ? (
          <p className="text-xs text-zinc-500 px-1">No {bulkTab} {platform === 'ebay' ? 'eBay listed' : 'card show'} inventory found.</p>
        ) : null}

        {bulkCart.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-zinc-400 uppercase tracking-wide">Cart ({bulkCart.length})</p>
            <div className="rounded-lg border border-zinc-700 overflow-hidden">
              <div className="max-h-[360px] overflow-y-auto">
              {bulkCart.map((item, i) => {
                // Cross-entry rollup: sum of qtys across all cart rows sharing
                // this source must not exceed the lot. Per-row min is 1.
                const totalForSource = item.card_type === 'raw'
                  ? (rawCartQtyBySource.get(item.id) ?? item.quantity)
                  : item.quantity;
                const qtyInvalid = item.quantity < 1 || totalForSource > item.lot_quantity;
                const showQty = item.card_type === 'raw' && item.lot_quantity > 1;
                return (
                  <div key={item.cart_entry_id} className="flex items-start gap-3 px-3 py-2 border-b border-zinc-700/40 last:border-0">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-zinc-200 leading-snug">{item.card_name ?? '—'}</p>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        {item.card_type === 'raw'
                          ? `${item.grade_label ?? 'Raw'}${item.raw_purchase_label ? ` · ${item.raw_purchase_label}` : ''}`
                          : `${item.company ?? ''} ${item.grade_label ?? ''}${item.cert_number ? ` · #${item.cert_number}` : ''}`}
                      </p>
                    </div>
                    {showQty && (
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[10px] text-zinc-500 uppercase tracking-wide">Qty</span>
                        <input
                          type="text" inputMode="numeric"
                          value={String(item.quantity)}
                          onChange={(e) => {
                            const val = parseInt(e.target.value.replace(/[^0-9]/g, ''), 10);
                            const next = Number.isFinite(val) ? val : 1;
                            setBulkCart(prev => prev.map((c, idx) => idx === i ? { ...c, quantity: Math.max(1, next) } : c));
                          }}
                          className={cn('w-12 text-xs bg-zinc-800 rounded px-2 py-1 text-zinc-200 text-right focus:outline-none', qtyInvalid ? 'border border-amber-600/60' : 'border border-zinc-600 focus:border-indigo-500')}
                          title={`${item.lot_quantity} in this lot`}
                        />
                        <span className="text-[10px] text-zinc-500">/ {item.lot_quantity}</span>
                      </div>
                    )}
                    {/* Standing CS sticker on the underlying card. Hidden on
                        eBay bulk sales — the relevant reference there is the
                        eBay List Price (rendered next), and showing both is
                        redundant (matches single-sale behavior). */}
                    {!bulkIsEbay && (
                      <div className="flex items-center gap-1.5 shrink-0" title="Card's standing CS sticker price — saves on blur">
                        <span className="text-[11px] font-medium text-emerald-500/80 uppercase tracking-wide">CS&nbsp;Price</span>
                        <input
                          type="text" inputMode="decimal"
                          value={item.cs_price_draft !== undefined
                            ? item.cs_price_draft
                            : item.card_show_price != null ? (item.card_show_price / 100).toFixed(2) : ''}
                          placeholder="—"
                          onFocus={() => setBulkCart(prev => prev.map((c, idx) => idx === i ? { ...c, cs_price_draft: c.card_show_price != null ? (c.card_show_price / 100).toFixed(2) : '' } : c))}
                          onChange={(e) => {
                            const val = e.target.value.replace(/[^0-9.]/g, '');
                            setBulkCart(prev => prev.map((c, idx) => idx === i ? { ...c, cs_price_draft: val } : c));
                          }}
                          onBlur={() => commitCartCsPrice(item.cart_entry_id)}
                          disabled={csPriceMut.isPending}
                          className="w-20 text-xs bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-emerald-400 focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                    )}
                    {/* Listed price — only on eBay bulk sales. Disabled with a
                        dash when the source card has no active listing. */}
                    {bulkIsEbay && (
                      <div className="flex items-center gap-1.5 shrink-0" title={item.listing_id ? 'Active listing price — saves on blur' : 'No active listing'}>
                        <span className="text-[11px] font-medium text-sky-500/80 uppercase tracking-wide">List&nbsp;Price</span>
                        <input
                          type="text" inputMode="decimal"
                          value={item.listed_price_draft !== undefined
                            ? item.listed_price_draft
                            : item.listed_price != null ? (item.listed_price / 100).toFixed(2) : ''}
                          placeholder={item.listing_id ? '—' : '—'}
                          onFocus={() => setBulkCart(prev => prev.map((c, idx) => idx === i ? { ...c, listed_price_draft: c.listed_price != null ? (c.listed_price / 100).toFixed(2) : '' } : c))}
                          onChange={(e) => {
                            const val = e.target.value.replace(/[^0-9.]/g, '');
                            setBulkCart(prev => prev.map((c, idx) => idx === i ? { ...c, listed_price_draft: val } : c));
                          }}
                          onBlur={() => commitCartListedPrice(item.cart_entry_id)}
                          disabled={!item.listing_id || listedPriceMut.isPending}
                          className={cn('w-16 text-xs bg-zinc-900 border border-zinc-700 rounded px-2 py-1 text-sky-400 focus:outline-none focus:border-indigo-500',
                            !item.listing_id && 'opacity-50 cursor-not-allowed')}
                        />
                      </div>
                    )}
                    <button type="button" onClick={() => setBulkCart(prev => prev.filter((_, idx) => idx !== i))}
                      className="text-zinc-600 hover:text-red-400 transition-colors shrink-0">
                      <X size={14} />
                    </button>
                  </div>
                );
              })}
              </div>
            </div>
            <div className="flex items-center justify-between">
              {(() => {
                // Validate cross-entry: each source's summed qty ≤ its lot.
                const overflow = bulkCart.some(i => {
                  if (i.quantity < 1) return true;
                  const total = i.card_type === 'raw' ? (rawCartQtyBySource.get(i.id) ?? i.quantity) : i.quantity;
                  return total > i.lot_quantity;
                });
                return overflow ? <p className="text-xs text-amber-500">Each lot's cart qty must fit within its remaining inventory</p> : null;
              })()}
              <div className="ml-auto">
                <Button type="button"
                  disabled={
                    bulkCart.length === 0
                    || bulkCart.some(i => {
                      if (i.quantity < 1) return true;
                      const total = i.card_type === 'raw' ? (rawCartQtyBySource.get(i.id) ?? i.quantity) : i.quantity;
                      return total > i.lot_quantity;
                    })
                  }
                  onClick={() => setStep('bulk-review')}>
                  Review Sale →
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
      </>
    );
  }

  // ── Step: bulk-review ────────────────────────────────────────────────────────

  if (step === 'bulk-review') {
    const isEbaySet = platform === 'ebay' && bulkPricingMode === 'split';
    const isEbayCombined = platform === 'ebay' && bulkPricingMode === 'per_item';
    const n = bulkCart.length;
    // n counts LINES and drives the eBay even-split math, so it must stay as
    // is. The footer is counting physical cards, which for a raw bulk lot is
    // the summed quantity — a 6-card Legacy lot plus a single Yveltal is
    // 7 cards, not 2. Identical to n for slabs, which are always qty 1.
    const cardCount = bulkCart.reduce((s, c) => s + (c.quantity || 1), 0);

    // For eBay set listings: total inputs that divide evenly per card
    const totalStrikeCents = toCents(strikePrice);
    const totalEarningsCents = orderEarnings ? toCents(orderEarnings) : totalStrikeCents;
    const perCardStrike = n > 0 ? (totalStrikeCents / n / 100).toFixed(2) : '0.00';
    const perCardEarnings = n > 0 ? (totalEarningsCents / n / 100).toFixed(2) : '0.00';
    const perCardFees = n > 0 ? ((totalStrikeCents - totalEarningsCents) / n / 100).toFixed(2) : '0.00';

    // Card show total (manual per-card pricing)
    const total = bulkCart.reduce((s, item) => s + toCents(item.final_price_input), 0);

    // Combined Order: sum of listed prices = total strike; user-entered
    // orderEarnings (net after fees) drives the proportional split. Each
    // cert's strike sale_price = listed × (net / totalListed).
    const combinedTotalListed = bulkCart.reduce((s, item) => s + (item.listed_price ?? 0), 0);
    const combinedNetCents = orderEarnings ? toCents(orderEarnings) : combinedTotalListed;
    const combinedRatio = combinedTotalListed > 0 ? combinedNetCents / combinedTotalListed : 1;
    const combinedTotalFeesCents = Math.max(0, combinedTotalListed - combinedNetCents);

    function updateReviewField(entryId: string, field: 'sticker_price_input' | 'final_price_input', val: string) {
      setBulkCart(prev => prev.map(c => {
        if (c.cart_entry_id !== entryId) return c;
        // Cascade sticker → final when final is still empty/0. Users were
        // entering only sticker, then bouncing off a disabled Review &
        // Confirm because every row needs final to be > 0.
        if (field === 'sticker_price_input') {
          // Cascade only when final is empty / has no digits / negative, NOT
          // when final has been intentionally set to 0 (giveaway).
          const finalEmpty = !c.final_price_input.trim() || !/\d/.test(c.final_price_input) || parseDollars(c.final_price_input) < 0;
          return { ...c, sticker_price_input: val, ...(finalEmpty ? { final_price_input: val } : {}) };
        }
        return { ...c, [field]: val };
      }));
    }

    const bulkHeaderLabel = isEbaySet ? 'eBay · Set Listing · Review'
      : isEbayCombined ? 'eBay · Combined Order · Review'
      : 'Card Show · Bulk Sale · Review';

    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2 mb-1">
          <button type="button" onClick={() => setStep('bulk-search')} className="text-xs text-zinc-500 hover:text-zinc-300">← Back</button>
          <span className="text-xs text-zinc-600">{bulkHeaderLabel}</span>
        </div>

        {isEbaySet ? (
          /* ── eBay Set Listing: enter totals, split evenly ── */
          <div className="space-y-3">
            <div className="p-3 bg-zinc-800/50 border border-zinc-700 rounded-lg">
              <p className="text-xs font-medium text-zinc-400 mb-2">Set Listing Totals — split evenly across {n} card{n !== 1 ? 's' : ''}</p>
              <div className="grid grid-cols-2 gap-3">
                <Input label="Total Strike Price" type="text" inputMode="decimal" placeholder="0.00"
                  value={strikePrice} onChange={(e) => { setStrikePrice(e.target.value); setStrikePriceDirty(true); }} />
                <Input label="Total After Fees" type="text" inputMode="decimal" placeholder="0.00"
                  value={orderEarnings} onChange={(e) => setOrderEarnings(e.target.value)} />
              </div>
              {strikePrice && (
                <p className="text-xs text-zinc-500 mt-2">
                  Per card: <span className="text-zinc-300">${perCardStrike} strike</span>
                  {orderEarnings && parseDollars(perCardFees) > 0 && <> · <span className="text-zinc-300">${perCardEarnings} after fees</span> · <span className="text-amber-400">${perCardFees} fees</span></>}
                </p>
              )}
            </div>
            <Input label="eBay Order Details Link" type="url" placeholder="https://www.ebay.com/…"
              value={ebayLink}
              onChange={(e) => {
                const val = e.target.value;
                setEbayLink(val);
                if (val && !orderNumber) {
                  const parsed = parseEbayOrderId(val);
                  if (parsed) setOrderNumber(parsed);
                }
              }} />
            <Input label="Order #" placeholder="e.g. eBay order number"
              value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} />
          </div>
        ) : isEbayCombined ? (
          /* ── eBay Combined Order: one net total, proportional per-cert split ── */
          <div className="space-y-3">
            <div className="p-3 bg-zinc-800/50 border border-zinc-700 rounded-lg">
              <p className="text-xs font-medium text-zinc-400 mb-2">
                Combined Order — {n} listing{n !== 1 ? 's' : ''} on one order. Each cert's Strike is auto-derived from its Listed price, proportional to the order Net Total.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-zinc-400 uppercase tracking-wide">Sum of Listed</label>
                  <div className="w-full h-[38px] flex items-center px-3 rounded-lg bg-zinc-900 border border-zinc-700 text-sm text-zinc-300 tabular-nums">
                    ${(combinedTotalListed / 100).toFixed(2)}
                  </div>
                </div>
                <Input label="Order Net Total (after fees)" type="text" inputMode="decimal" placeholder="0.00"
                  value={orderEarnings} onChange={(e) => setOrderEarnings(e.target.value)} />
              </div>
              {orderEarnings && combinedTotalListed > 0 && (
                <p className="text-xs text-zinc-500 mt-2">
                  Total fees: <span className="text-amber-400">${(combinedTotalFeesCents / 100).toFixed(2)}</span>
                  {' · '}
                  Net ratio: <span className="text-zinc-300">{(combinedRatio * 100).toFixed(1)}%</span>
                </p>
              )}
            </div>
            {/* Splitting moves order metadata onto the per-cert rows entirely,
                so lock these rather than leaving two editable surfaces for one
                value — and don't send them either (see handleBulkSubmit). */}
            <Input label="eBay Order Details Link" type="url" placeholder="https://www.ebay.com/…"
              disabled={splitOrderDetails}
              className="disabled:opacity-40 disabled:cursor-not-allowed"
              value={ebayLink}
              onChange={(e) => {
                const val = e.target.value;
                setEbayLink(val);
                if (val && !orderNumber) {
                  const parsed = parseEbayOrderId(val);
                  if (parsed) setOrderNumber(parsed);
                }
              }} />
            <Input label="Order #" placeholder="e.g. eBay order number"
              disabled={splitOrderDetails}
              className="disabled:opacity-40 disabled:cursor-not-allowed"
              value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} />
            <label className="flex items-start gap-2 rounded-lg bg-zinc-800/40 border border-zinc-700/40 px-3 py-2 cursor-pointer hover:border-zinc-600 transition-colors">
              <input type="checkbox" checked={splitOrderDetails}
                onChange={(e) => setSplitOrderDetails(e.target.checked)}
                className="mt-0.5 accent-indigo-500" />
              <div className="text-[11px] leading-relaxed">
                <span className="text-zinc-200 font-medium">eBay split this order</span>
                <p className="text-zinc-500 mt-0.5">
                  {splitOrderDetails
                    ? 'Every cert needs its own order # and URL. The shared fields above are locked and not used.'
                    : 'Applies a different order # / URL per cert. Each one becomes required.'}
                </p>
              </div>
            </label>
          </div>
        ) : (
          /* ── Card Show: per-card manual pricing ──
             Two mirrored inputs — user picks whichever is more natural:
             Discount % (buyer negotiated 15% off) OR Final Total (buyer
             said "give me the pile for $900"). Editing either recomputes
             the other AND every per-card final via the same multiplier
             so the row totals stay in sync with what the user typed. */
          (() => {
            // Sticker is PER CARD ("Sticker price per card"), but
            // final_price_input is the LINE TOTAL — it's what gets submitted
            // as sale_price for the whole line, and the row label divides it
            // by quantity to show a per-card figure. The multiplier mixed the
            // two: it summed per-card stickers as if every line were a single
            // card, then wrote that per-card result straight into the line
            // total. A 6-card lot therefore counted once in the basis and was
            // allocated a single card's share of the final total.
            //
            // Both sides now carry quantity: the basis is the cart's real
            // sticker value, and each line's final is sticker x qty x
            // multiplier. The sale total is unchanged — only its distribution
            // across lines is corrected.
            const totalStickerCents = bulkCart.reduce(
              (s, c) => s + Math.round(parseDollars(c.sticker_price_input) * 100) * (c.quantity || 1), 0);
            // Allocate in whole cents against a single target rather than
            // rounding each line on its own. Independent .toFixed(2) calls
            // each drift up to half a cent, so a typed $15.00 could record as
            // $15.01 — the eBay paths already avoid this by flooring every
            // share and parking the leftover on the first row, and the
            // card-show path now does the same. Only lines with a sticker
            // participate: the others keep whatever the user typed and are
            // excluded from both the basis and the target.
            const applyMultiplier = (multiplier: number) => setBulkCart(prev => {
              const weights = prev.map(c => c.sticker_price_input
                ? Math.round(parseDollars(c.sticker_price_input) * 100) * (c.quantity || 1)
                : 0);
              const basis = weights.reduce((s, w) => s + w, 0);
              if (basis <= 0) return prev;
              const targetCents = Math.round(basis * multiplier);
              const shares = weights.map(w => w > 0 ? Math.floor((w * targetCents) / basis) : 0);
              // Flooring costs each line up to a cent, so the leftover scales
              // with cart size. The eBay paths lump it onto the first row,
              // which is fine for a handful of certs but would put ~50c on one
              // line of an 85-card show cart. Handing out one cent at a time,
              // largest fractional remainder first, caps any line's distortion
              // at a single cent.
              let leftover = targetCents - shares.reduce((s, v) => s + v, 0);
              if (leftover > 0) {
                const order = weights
                  .map((w, i) => ({ i, frac: w > 0 ? (w * targetCents) % basis : -1 }))
                  .filter(x => x.frac >= 0)
                  .sort((a, b) => b.frac - a.frac);
                for (let k = 0; leftover > 0 && k < order.length; k++, leftover--) {
                  shares[order[k].i] += 1;
                }
              }
              return prev.map((c, i) => weights[i] > 0
                ? { ...c, final_price_input: (shares[i] / 100).toFixed(2) }
                : c);
            });
            return (
              <div className="flex items-end gap-3 flex-wrap">
                <div className="w-36">
                  <Input label="Discount % (all)" type="number" min="0" max="100" step="0.01"
                    placeholder="0" value={bulkDiscount} onChange={(e) => {
                      const raw = e.target.value;
                      const pct = parseDollars(raw);
                      const multiplier = 1 - pct / 100;
                      setBulkDiscount(raw);
                      // Mirror to Final Total input so the user sees both
                      // sides update together.
                      setBulkFinalTotal((totalStickerCents * multiplier / 100).toFixed(2));
                      applyMultiplier(multiplier);
                    }} />
                </div>
                <div className="w-36">
                  <Input label="Final Total ($)" type="text" inputMode="decimal"
                    placeholder="0.00"
                    value={bulkFinalTotal}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/[^0-9.]/g, '');
                      setBulkFinalTotal(raw);
                      if (totalStickerCents <= 0) return;   // no sticker basis to distribute against
                      const nextTotalCents = Math.round(parseDollars(raw) * 100);
                      const multiplier = nextTotalCents / totalStickerCents;
                      const pct = Math.max(0, (1 - multiplier) * 100);
                      // 3-digit precision matches the discount % the user
                      // saw when they came in from a "give me $900" price
                      // — trailing zeros stripped so 13% doesn't show as
                      // 13.000%.
                      setBulkDiscount(pct > 0 ? pct.toFixed(3).replace(/\.?0+$/, '') : '');
                      applyMultiplier(multiplier);
                    }} />
                </div>
                {parseDollars(bulkDiscount) > 0 && (
                  <p className="text-xs text-zinc-500 pb-2">{parseDollars(bulkDiscount).toFixed(2)}% off each card</p>
                )}
              </div>
            );
          })()
        )}

        <div className="rounded-lg border border-zinc-700 overflow-hidden">
          <div className={cn('grid gap-x-2 px-3 py-2 bg-zinc-900 border-b border-zinc-700',
            isEbaySet ? 'grid-cols-[1fr_auto]'
            : isEbayCombined ? 'grid-cols-[1fr_6rem_6rem]'
            : 'grid-cols-[1fr_6rem_6rem_4rem]')}>
            <span className="text-[10px] text-zinc-500 uppercase tracking-widest">Card</span>
            {isEbaySet ? (
              <span className="text-[10px] text-zinc-500 uppercase tracking-widest text-right">Per-Card</span>
            ) : isEbayCombined ? (
              <>
                <span className="text-[10px] text-zinc-500 uppercase tracking-widest text-right">Listed</span>
                <span className="text-[10px] text-zinc-500 uppercase tracking-widest text-right">Strike</span>
              </>
            ) : (
              <>
                <span className="text-[10px] text-zinc-500 uppercase tracking-widest text-right">Sticker</span>
                <span className="text-[10px] text-zinc-500 uppercase tracking-widest text-right">Final</span>
                <span className="text-[10px] text-zinc-500 uppercase tracking-widest text-right">Disc.</span>
              </>
            )}
          </div>
          <div className="max-h-[280px] overflow-y-auto">
          {bulkCart.map((item) => {
            const sticker = parseDollars(item.sticker_price_input);
            const final = parseDollars(item.final_price_input);
            const discountPct = sticker > 0 ? Math.round((1 - final / sticker) * 100) : 0;
            return (
              <div key={item.cart_entry_id} className={cn('gap-x-2 px-3 py-2.5 border-b border-zinc-700/40 last:border-0 items-start',
                isEbaySet ? 'flex items-center justify-between'
                : isEbayCombined ? 'grid grid-cols-[1fr_6rem_6rem] items-center'
                : 'grid grid-cols-[1fr_6rem_6rem_4rem]')}>
                <div className="min-w-0">
                  <p className="text-sm text-zinc-200 leading-snug">
                    {item.card_name ?? '—'}
                    {item.quantity > 1 && <span className="ml-1.5 text-[10px] text-amber-400/80 font-medium">×{item.quantity}</span>}
                  </p>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    {item.card_type === 'raw'
                      ? `${item.grade_label ?? 'Raw'}${item.raw_purchase_label ? ` · ${item.raw_purchase_label}` : ''}`
                      : `${item.company ?? ''} ${item.grade_label ?? ''}${item.cert_number ? ` · #${item.cert_number}` : ''}`}
                  </p>
                  {item.quantity > 1 && final > 0 && (
                    <p className="text-[10px] text-zinc-600 mt-0.5">
                      total — ≈ ${(final / item.quantity).toFixed(2)} per card
                    </p>
                  )}
                </div>
                {isEbaySet ? (
                  <p className="text-sm tabular-nums text-zinc-400 shrink-0">
                    {strikePrice ? `$${perCardStrike}` : '—'}
                  </p>
                ) : isEbayCombined ? (
                  <>
                    <p className="text-sm tabular-nums text-zinc-400 text-right">
                      {item.listed_price != null ? `$${(item.listed_price / 100).toFixed(2)}` : '—'}
                    </p>
                    <p className="text-sm tabular-nums text-zinc-100 text-right">
                      {item.listed_price != null
                        ? `$${((item.listed_price * combinedRatio) / 100).toFixed(2)}`
                        : '—'}
                    </p>
                    {splitOrderDetails && (
                      <div className="col-span-3 mt-1.5 grid grid-cols-2 gap-2">
                        <input type="text" placeholder="Order # (required)"
                          value={orderDetailsOverrides[item.cart_entry_id]?.unique_id ?? ''}
                          onChange={(e) => setOrderDetailsOverrides(prev => ({
                            ...prev,
                            [item.cart_entry_id]: { ...prev[item.cart_entry_id], unique_id: e.target.value },
                          }))}
                          className={cn('text-[11px] bg-zinc-800 border rounded px-2 py-1 text-zinc-100 focus:outline-none focus:border-indigo-500 font-mono',
                            orderDetailsOverrides[item.cart_entry_id]?.unique_id?.trim() ? 'border-zinc-700' : 'border-amber-500/50')} />
                        <input type="url" placeholder="Order details URL (required)"
                          value={orderDetailsOverrides[item.cart_entry_id]?.order_details_link ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setOrderDetailsOverrides(prev => {
                              const row = prev[item.cart_entry_id] ?? {};
                              // An eBay order URL carries the order id, so read it
                              // out instead of making the user retype it — the
                              // shared pair above has always done this. Only fill
                              // an empty row, so a hand-typed # is never clobbered.
                              const parsed = val && !row.unique_id?.trim() ? parseEbayOrderId(val) : null;
                              return {
                                ...prev,
                                [item.cart_entry_id]: {
                                  ...row,
                                  order_details_link: val,
                                  ...(parsed ? { unique_id: parsed } : {}),
                                },
                              };
                            });
                          }}
                          className={cn('text-[11px] bg-zinc-800 border rounded px-2 py-1 text-zinc-100 focus:outline-none focus:border-indigo-500',
                            orderDetailsOverrides[item.cart_entry_id]?.order_details_link?.trim() ? 'border-zinc-700' : 'border-amber-500/50')} />
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-end gap-0.5">
                      <span className="text-zinc-600 text-xs">$</span>
                      <input type="text" inputMode="decimal"
                        value={item.sticker_price_input}
                        onChange={(e) => updateReviewField(item.cart_entry_id, 'sticker_price_input', e.target.value.replace(/[^0-9.]/g, ''))}
                        className="w-16 text-xs bg-zinc-800 border border-zinc-700 rounded px-1.5 py-1 text-zinc-300 text-right focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <div className="flex items-center justify-end gap-0.5">
                      <span className="text-zinc-600 text-xs">$</span>
                      <input type="text" inputMode="decimal"
                        value={item.final_price_input}
                        onChange={(e) => updateReviewField(item.cart_entry_id, 'final_price_input', e.target.value.replace(/[^0-9.]/g, ''))}
                        className={cn('w-16 text-xs bg-zinc-800 rounded px-1.5 py-1 text-zinc-100 text-right focus:outline-none focus:border-indigo-500',
                          !item.final_price_input.trim() || isNaN(final) || final < 0 ? 'border border-amber-600/60' : 'border border-indigo-600/60')}
                      />
                    </div>
                    <p className={cn('text-xs text-right tabular-nums', discountPct > 0 ? 'text-amber-400' : 'text-zinc-600')}>
                      {discountPct > 0 ? `-${discountPct}%` : '—'}
                    </p>
                  </>
                )}
              </div>
            );
          })}
          </div>
          <div className={cn('gap-x-2 px-3 py-2.5 bg-zinc-900/50 border-t border-zinc-700',
            isEbaySet ? 'flex items-center justify-between'
            : isEbayCombined ? 'grid grid-cols-[1fr_6rem_6rem] items-center'
            : 'grid grid-cols-[1fr_6rem_6rem_4rem]')}>
            <p className="text-xs font-semibold text-zinc-400">{cardCount} card{cardCount !== 1 ? 's' : ''}</p>
            {isEbaySet ? (
              <p className="text-sm font-bold text-zinc-100 tabular-nums">
                {strikePrice ? `$${strikePrice} total` : '—'}
              </p>
            ) : isEbayCombined ? (
              <>
                <p className="text-sm font-bold text-zinc-400 text-right tabular-nums">
                  ${(combinedTotalListed / 100).toFixed(2)}
                </p>
                <p className="text-sm font-bold text-zinc-100 text-right tabular-nums">
                  ${(combinedNetCents / 100).toFixed(2)}
                </p>
              </>
            ) : (
              <><span /><span /><p className="text-sm font-bold text-zinc-100 text-right tabular-nums col-start-3">${(total / 100).toFixed(2)}</p></>
            )}
          </div>
        </div>

        {/* Card show fields (card-show mode only) */}
        {!isEbaySet && !isEbayCombined && (
          <>
            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-zinc-400 uppercase tracking-wide">Card Show</label>
              <select value={cardShowId} onChange={(e) => {
                const val = e.target.value;
                if (val === '__archived__') { setShowArchived(true); return; }
                setCardShowId(val);
                const show = (cardShowsData?.data ?? []).find((s) => s.id === val);
                if (show) setSoldAt(show.show_date.slice(0, 10));
              }} className="w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-indigo-500 transition-colors">
                <option value="">— Select show (optional) —</option>
                {(() => {
                  const all = cardShowsData?.data ?? [];
                  const visibleShows = showArchived ? all : all.slice(0, 3);
                  const archived = all.slice(3);
                  return (
                    <>
                      {visibleShows.map((s) => {
                        const fmt = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
                        const dateLabel = s.num_days > 1 && s.end_date ? `${fmt(s.show_date)} – ${fmt(s.end_date)}` : fmt(s.show_date);
                        return <option key={s.id} value={s.id}>{s.name} · {dateLabel}{s.location ? ` · ${s.location}` : ''}</option>;
                      })}
                      {!showArchived && archived.length > 0 && <option value="__archived__">— Show {archived.length} more —</option>}
                    </>
                  );
                })()}
              </select>
            </div>
          </>
        )}

        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-zinc-400 uppercase tracking-wide">Sold Date</label>
          <input type="date" value={soldAt} onChange={(e) => setSoldAt(e.target.value)}
            min={showDateMin} max={showDateMax}
            className="w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-indigo-500 transition-colors [color-scheme:dark]" />
        </div>
        <Input label="Notes" placeholder="Person, location, etc." value={notes} onChange={(e) => setNotes(e.target.value)} />

        <div className="flex items-center justify-between gap-2 pt-1">
          <span />
          <div className="flex justify-end gap-2 ml-auto">
            <Button type="button" variant="ghost" onClick={() => setStep('bulk-search')}>Back</Button>
            <Button type="button"
              disabled={bulkCart.length === 0}
              onClick={() => {
                // Validate at click time, not on every render, so the button
                // doesn't flicker disabled mid-typing (which made users think
                // it was permanently broken).
                if (isEbaySet) {
                  if (!strikePrice.trim() || !/\d/.test(strikePrice) || parseDollars(strikePrice) < 0) {
                    toast.error('Enter a total strike price (0 is OK for giveaways)');
                    return;
                  }
                  // Same rule as Combined Order: an eBay sale isn't traceable
                  // without the order link and number.
                  if (!ebayLink.trim() || !orderNumber.trim()) {
                    toast.error('Enter the eBay order details link and order #');
                    return;
                  }
                } else if (isEbayCombined) {
                  // Combined Order: only Order Net Total is required.
                  // Per-cert prices are auto-derived from list_price × ratio.
                  if (!orderEarnings.trim() || !/\d/.test(orderEarnings) || parseDollars(orderEarnings) < 0) {
                    toast.error('Enter the Order Net Total (0 is OK for giveaways)');
                    return;
                  }
                  const missingListed = bulkCart.filter(i => i.listed_price == null);
                  if (missingListed.length > 0) {
                    const names = missingListed.slice(0, 3).map(b => b.card_name ?? '(unnamed)').join(', ');
                    toast.error(`Missing listed price: ${names}${missingListed.length > 3 ? ` +${missingListed.length - 3} more` : ''}. Combined Order needs each cert to have a live listing.`);
                    return;
                  }
                  // Order URL and order # are required either way — they're how a
                  // recorded sale is traced back to the eBay order. Splitting moves
                  // where they're typed, not whether they're needed: eBay splitting
                  // an order means each cert really does have its own order number,
                  // so inheriting one shared value across the rows would record
                  // something that never happened.
                  if (splitOrderDetails) {
                    const incomplete = bulkCart.filter(i => {
                      const o = orderDetailsOverrides[i.cart_entry_id];
                      return !o?.unique_id?.trim() || !o?.order_details_link?.trim();
                    });
                    if (incomplete.length > 0) {
                      const names = incomplete.slice(0, 3).map(b => b.card_name ?? '(unnamed)').join(', ');
                      toast.error(`Split order needs an order # and URL for every cert. Missing: ${names}${incomplete.length > 3 ? ` +${incomplete.length - 3} more` : ''}`);
                      return;
                    }
                  } else if (!ebayLink.trim() || !orderNumber.trim()) {
                    toast.error('Enter the eBay order details link and order #');
                    return;
                  }
                } else {
                  // 0 is valid (giveaway). Flag only empty / no digits / negative.
                  const blocked = bulkCart.filter(i => { const raw = i.final_price_input; return !raw.trim() || !/\d/.test(raw) || parseDollars(raw) < 0; });
                  if (blocked.length > 0) {
                    const names = blocked.slice(0, 3).map(b => b.card_name ?? '(unnamed)').join(', ');
                    toast.error(`Missing final price: ${names}${blocked.length > 3 ? ` +${blocked.length - 3} more` : ''}`);
                    return;
                  }
                }
                setStep('bulk-confirm');
              }}>
              Review &amp; Confirm →
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // ── Step: bulk-confirm ───────────────────────────────────────────────────────

  if (step === 'bulk-confirm') {
    const isEbaySet = platform === 'ebay' && bulkPricingMode === 'split';
    const isEbayCombined = platform === 'ebay' && bulkPricingMode === 'per_item';
    const isAnyEbay = platform === 'ebay';
    const n = bulkCart.length;
    // Same split as bulk-review: n counts LINES and drives the eBay even-split
    // math, while the summary is reporting physical cards.
    const cardCount = bulkCart.reduce((s, c) => s + (c.quantity || 1), 0);

    // eBay set: split total evenly per card
    const totalStrikeCents = toCents(strikePrice);
    const totalEarningsCents = orderEarnings ? toCents(orderEarnings) : totalStrikeCents;
    const totalFeesCents = Math.max(0, totalStrikeCents - totalEarningsCents);
    // Distribute remainder to first card to avoid rounding loss
    const basePerCard = Math.floor(totalStrikeCents / n);
    const baseFeesPerCard = Math.floor(totalFeesCents / n);
    const strikeRemainder = totalStrikeCents - basePerCard * n;
    const feesRemainder = totalFeesCents - baseFeesPerCard * n;

    // Combined Order: sale_price stays at each cert's listed_price, and
    // fees are the strike−net gap distributed proportionally to each
    // cert's listed_price share. Remainder cents from Math.floor are
    // parked on the first row so the sum reconciles exactly.
    const combinedTotalListed = bulkCart.reduce((s, item) => s + (item.listed_price ?? 0), 0);
    const combinedNetCents = orderEarnings ? toCents(orderEarnings) : combinedTotalListed;
    const combinedTotalFeesCents = Math.max(0, combinedTotalListed - combinedNetCents);
    const combinedRawFees = bulkCart.map(item => {
      if (!item.listed_price || combinedTotalListed === 0) return 0;
      return Math.floor((item.listed_price / combinedTotalListed) * combinedTotalFeesCents);
    });
    const combinedFeesSum = combinedRawFees.reduce((s, f) => s + f, 0);
    const combinedFeesRemainder = combinedTotalFeesCents - combinedFeesSum;

    const itemsWithFinal = bulkCart.map((item, idx) => {
      if (isEbaySet) {
        const sale_price = basePerCard + (idx === 0 ? strikeRemainder : 0);
        const platform_fees = baseFeesPerCard + (idx === 0 ? feesRemainder : 0);
        return { ...item, final_price: sale_price, platform_fees };
      }
      if (isEbayCombined) {
        const sale_price = item.listed_price ?? 0;
        const platform_fees = combinedRawFees[idx] + (idx === 0 ? combinedFeesRemainder : 0);
        return { ...item, final_price: sale_price, platform_fees };
      }
      return { ...item, final_price: toCents(item.final_price_input), platform_fees: 0 };
    });
    const total = itemsWithFinal.reduce((s, i) => s + i.final_price, 0);
    const selectedShow = (cardShowsData?.data ?? []).find(s => s.id === cardShowId);

    async function handleBulkSubmit() {
      const sharedOrderMetaSuppressed = isEbayCombined && splitOrderDetails;
      setSubmitting(true);
      try {
        await api.post('/sales/batch', {
          items: itemsWithFinal.map(item => {
            const override = isEbayCombined && splitOrderDetails
              ? orderDetailsOverrides[item.cart_entry_id]
              : undefined;
            return {
              card_instance_id: item.id,
              // Coerce null → undefined so it's omitted from the JSON. The
              // server's zod schema accepts string|undefined, not null —
              // raw cart rows with no active listing now hold null here.
              listing_id: item.listing_id ?? undefined,
              sale_price: item.final_price,
              platform_fees: item.platform_fees,
              // Always send the cart qty — never undefined. Server's recordSale
              // defaults undefined to card.quantity (the source lot's full count),
              // which silently flips a whole multi-card lot sold when the user
              // really only meant to sell 1 from it.
              quantity: item.quantity,
              // Per-cert order metadata override (Combined Order only). Empty
              // strings drop back to the shared value on the server side.
              unique_id: override?.unique_id?.trim() || undefined,
              order_details_link: override?.order_details_link?.trim() || undefined,
            };
          }),
          platform: isAnyEbay ? 'ebay' : 'card_show',
          card_show_id: isAnyEbay ? undefined : (cardShowId || undefined),
          // Split means every row carries its own order metadata, so the
          // shared pair is deliberately not sent — otherwise the server would
          // fall back to it and stamp one order # onto certs that eBay split
          // into separate orders.
          unique_id: isAnyEbay && !sharedOrderMetaSuppressed ? (orderNumber || undefined) : undefined,
          order_details_link: isAnyEbay && !sharedOrderMetaSuppressed ? (ebayLink || undefined) : undefined,
          currency,
          sold_at: soldAt || undefined,
          unique_id_2: notes || undefined,
        });
        toast.success(`${itemsWithFinal.length} sales recorded!`);
        invalidateAfterSale(queryClient);
        onClose();
       
    } catch (err) {
        toast.error(apiErrorMessage(err, 'Failed to record sales'));
      } finally {
        setSubmitting(false);
      }
    }

    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2 mb-1">
          <button type="button" onClick={() => setStep('bulk-review')} className="text-xs text-zinc-500 hover:text-zinc-300">← Back</button>
          <span className="text-xs text-zinc-600">{
            isEbaySet ? 'eBay · Set Listing · Confirm'
            : isEbayCombined ? 'eBay · Combined Order · Confirm'
            : 'Card Show · Bulk Sale · Confirm'
          }</span>
        </div>

        <div className="rounded-lg border border-zinc-700 bg-zinc-900/40 p-4 space-y-2">
          <p className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-3">Sale Summary</p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
            <span className="text-zinc-500">Cards</span>
            <span className="text-zinc-200 font-medium">{cardCount}</span>
            <span className="text-zinc-500">{isEbaySet ? 'Total Strike' : isEbayCombined ? 'Total Listed' : 'Total'}</span>
            <span className="text-zinc-100 font-bold">${((isEbayCombined ? combinedTotalListed : total) / 100).toFixed(2)}</span>
            {isEbaySet && totalFeesCents > 0 && <>
              <span className="text-zinc-500">After Fees</span>
              <span className="text-zinc-100">${(totalEarningsCents / 100).toFixed(2)}</span>
              <span className="text-zinc-500">Fees</span>
              <span className="text-amber-400">${(totalFeesCents / 100).toFixed(2)}</span>
              <span className="text-zinc-500">Per Card</span>
              <span className="text-zinc-400 text-xs">${(basePerCard / 100).toFixed(2)} strike · ${((basePerCard - baseFeesPerCard) / 100).toFixed(2)} after fees</span>
            </>}
            {isEbayCombined && <>
              <span className="text-zinc-500">Net Total</span>
              <span className="text-zinc-100">${(combinedNetCents / 100).toFixed(2)}</span>
              {combinedTotalFeesCents > 0 && <>
                <span className="text-zinc-500">Fees</span>
                <span className="text-amber-400">${(combinedTotalFeesCents / 100).toFixed(2)}</span>
              </>}
            </>}
            {isAnyEbay && orderNumber && <>
              <span className="text-zinc-500">Order #</span>
              <span className="text-zinc-200 font-mono text-xs">{orderNumber}</span>
            </>}
            {!isAnyEbay && selectedShow && <>
              <span className="text-zinc-500">Card Show</span>
              <span className="text-zinc-200 truncate">{selectedShow.name}</span>
            </>}
            {soldAt && <>
              <span className="text-zinc-500">Date</span>
              <span className="text-zinc-200">{new Date(soldAt + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
            </>}
            {notes && <>
              <span className="text-zinc-500">Notes</span>
              <span className="text-zinc-200 truncate">{notes}</span>
            </>}
          </div>
        </div>

        <div className="rounded-lg border border-zinc-700 overflow-hidden max-h-[360px] overflow-y-auto">
          {isEbayCombined && (
            <div className="grid grid-cols-[1fr_5rem_5rem_5rem] gap-x-2 px-3 py-2 bg-zinc-900 border-b border-zinc-700">
              <span className="text-[10px] text-zinc-500 uppercase tracking-widest">Card</span>
              <span className="text-[10px] text-zinc-500 uppercase tracking-widest text-right">Listed</span>
              <span className="text-[10px] text-zinc-500 uppercase tracking-widest text-right">Fees</span>
              <span className="text-[10px] text-zinc-500 uppercase tracking-widest text-right">Net</span>
            </div>
          )}
          {itemsWithFinal.map((item) => (
            <div key={item.cart_entry_id} className={cn(
              'gap-x-2 px-3 py-2.5 border-b border-zinc-700/40 last:border-0',
              isEbayCombined
                ? 'grid grid-cols-[1fr_5rem_5rem_5rem] items-center'
                : 'flex items-start justify-between'
            )}>
              <div className="min-w-0">
                <p className="text-sm text-zinc-200 leading-snug">
                  {item.card_name ?? '—'}
                  {/* Review shows the ×N chip and the per-card figure; Confirm
                      showed only a line total, so a 2-card lot was
                      indistinguishable from a single card on the last screen
                      before the sale is written. */}
                  {item.quantity > 1 && <span className="ml-1.5 text-[10px] text-amber-400/80 font-medium">×{item.quantity}</span>}
                </p>
                <p className="text-xs text-zinc-500 mt-0.5">
                  {item.card_type === 'raw'
                    ? `${item.grade_label ?? 'Raw'}${item.raw_purchase_label ? ` · ${item.raw_purchase_label}` : ''}`
                    : `${item.company ?? ''} ${item.grade_label ?? ''}${item.cert_number ? ` · #${item.cert_number}` : ''}`}
                </p>
                {item.quantity > 1 && item.final_price > 0 && (
                  <p className="text-[10px] text-zinc-600 mt-0.5">
                    total — ≈ ${(item.final_price / item.quantity / 100).toFixed(2)} per card
                  </p>
                )}
              </div>
              {isEbayCombined ? (
                <>
                  <p className="text-sm text-zinc-400 text-right tabular-nums">${(item.final_price / 100).toFixed(2)}</p>
                  <p className={cn('text-sm text-right tabular-nums', item.platform_fees > 0 ? 'text-amber-400' : 'text-zinc-600')}>
                    {item.platform_fees > 0 ? `$${(item.platform_fees / 100).toFixed(2)}` : '—'}
                  </p>
                  <p className="text-sm font-medium text-zinc-100 text-right tabular-nums">
                    ${((item.final_price - item.platform_fees) / 100).toFixed(2)}
                  </p>
                </>
              ) : (
                <div className="text-right shrink-0">
                  <p className="text-sm font-medium text-zinc-100 tabular-nums">${(item.final_price / 100).toFixed(2)}</p>
                  {isEbaySet && item.platform_fees > 0 && (
                    <p className="text-xs text-zinc-500 tabular-nums">${((item.final_price - item.platform_fees) / 100).toFixed(2)} after fees</p>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={() => setStep('bulk-review')}>Back</Button>
          <Button type="button" disabled={submitting} onClick={handleBulkSubmit}>
            {submitting && <Loader2 size={14} className="animate-spin" />}
            {/* Both numbers are real and they differ whenever a line carries
                qty > 1: one sales row is written per cart line (what Sales
                history lists), covering cardCount physical cards. Showing only
                the row count read as a contradiction against the "Cards" figure
                directly above; showing only cards hid how many history lines
                this produces. */}
            Confirm &amp; Record {n} Sale{n !== 1 ? 's' : ''}
            {cardCount !== n && <span className="font-normal opacity-80"> · {cardCount} cards</span>}
          </Button>
        </div>
      </div>
    );
  }
}
// ── Combined Order · Paste List ────────────────────────────────────────────
// Paste an eBay order-details text dump or screenshot and have the AI
// extract each listing entry, then fuzzy-match against the user's active
// graded listings and auto-add unambiguous matches to the bulk cart.
interface PasteMatch {
  card_instance_id: string;
  listing_id: string | null;
  card_name: string | null;
  cert_number: string | null;
  grade_label: string | null;
  company: string | null;
  listed_price: number | null;
  raw_purchase_label: string | null;
  listing_group_id?: string | null;
  listing_group_name?: string | null;
  // Populated only when the match represents an entire set listing. Add
  // Match then bulk-adds every member; the outer card_instance_id / listing_id
  // point at the first cert so client wiring stays uniform.
  set_member_ids?: string[];
  set_members?: {
    card_instance_id: string;
    listing_id: string;
    card_name: string | null;
    cert_number: string | null;
    grade_label: string | null;
    company: string | null;
    listed_price: number | null;
  }[];
}
interface PasteResult {
  extracted: { title: string; cert_number: string | null };
  matched: PasteMatch | null;
  candidates: PasteMatch[];
}

function PasteOrderList({
  bulkCart, setBulkCart,
  pasteText, setPasteText,
  pasteImage, setPasteImage,
  pasteLoading, setPasteLoading,
  pasteResults, setPasteResults,
  pasteResolved, setPasteResolved,
}: {
  bulkCart: BulkCartItem[];
  setBulkCart: React.Dispatch<React.SetStateAction<BulkCartItem[]>>;
  pasteText: string;
  setPasteText: React.Dispatch<React.SetStateAction<string>>;
  pasteImage: { data: string; media_type: 'image/jpeg' | 'image/png' | 'image/webp' } | null;
  setPasteImage: React.Dispatch<React.SetStateAction<{ data: string; media_type: 'image/jpeg' | 'image/png' | 'image/webp' } | null>>;
  pasteLoading: boolean;
  setPasteLoading: React.Dispatch<React.SetStateAction<boolean>>;
  pasteResults: PasteResult[];
  setPasteResults: React.Dispatch<React.SetStateAction<PasteResult[]>>;
  pasteResolved: Set<number>;
  setPasteResolved: React.Dispatch<React.SetStateAction<Set<number>>>;
}) {
  const alreadyAdded = new Set(bulkCart.map(c => c.id));

  function addMatchToCart(m: PasteMatch): boolean {
    // Set-listing match: bulk-add every member with its own list_price so the
    // cart mirrors what actually sold.
    if (m.set_members && m.set_members.length > 0) {
      const newEntries: BulkCartItem[] = [];
      for (const mem of m.set_members) {
        if (alreadyAdded.has(mem.card_instance_id)) continue;
        const stickerStr = mem.listed_price != null ? (mem.listed_price / 100).toFixed(2) : '';
        newEntries.push({
          cart_entry_id: crypto.randomUUID(),
          id: mem.card_instance_id,
          listing_id: mem.listing_id,
          card_name: mem.card_name,
          set_name: null,
          cert_number: mem.cert_number,
          grade_label: mem.grade_label,
          company: mem.company,
          raw_purchase_label: null,
          sticker_price_input: stickerStr,
          final_price_input: stickerStr,
          card_type: 'graded',
          quantity: 1,
          lot_quantity: 1,
          card_show_price: null,
          listed_price: mem.listed_price,
          is_listed: true,
        });
      }
      if (newEntries.length === 0) return false;
      setBulkCart(prev => [...prev, ...newEntries]);
      return true;
    }

    // Individual cert match: single row.
    if (alreadyAdded.has(m.card_instance_id)) return false;
    const stickerStr = m.listed_price != null ? (m.listed_price / 100).toFixed(2) : '';
    setBulkCart(prev => [...prev, {
      cart_entry_id: crypto.randomUUID(),
      id: m.card_instance_id,
      listing_id: m.listing_id,
      card_name: m.card_name,
      set_name: null,
      cert_number: m.cert_number,
      grade_label: m.grade_label,
      company: m.company,
      raw_purchase_label: m.raw_purchase_label,
      sticker_price_input: stickerStr,
      final_price_input: stickerStr,
      card_type: 'graded',
      quantity: 1,
      lot_quantity: 1,
      card_show_price: null,
      listed_price: m.listed_price,
      is_listed: true,
    }]);
    return true;
  }

  async function handleParse() {
    if (!pasteText.trim() && !pasteImage) {
      toast.error('Paste text or drop an image first');
      return;
    }
    setPasteLoading(true);
    setPasteResolved(new Set());
    try {
      const res = await api.post('/sales/parse-order-items', {
        text: pasteText.trim() || undefined,
        image: pasteImage ?? undefined,
      });
      const results: PasteResult[] = res.data.data ?? [];
      setPasteResults(results);
      // Auto-add every unambiguous match.
      let added = 0;
      for (const r of results) {
        if (r.matched && addMatchToCart(r.matched)) added += 1;
      }
      const ambiguous = results.filter(r => !r.matched && r.candidates.length > 0).length;
      const unmatched = results.filter(r => !r.matched && r.candidates.length === 0).length;
      toast.success(`Parsed ${results.length}. Added ${added}${ambiguous ? `, ${ambiguous} to review` : ''}${unmatched ? `, ${unmatched} unmatched` : ''}.`);
     
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to parse pasted content'));
    } finally {
      setPasteLoading(false);
    }
  }

  async function handleImageDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (!file || !file.type.startsWith('image/')) return;
    await loadImage(file);
  }
  async function loadImage(file: File) {
    const media_type = (file.type === 'image/png' ? 'image/png'
      : file.type === 'image/webp' ? 'image/webp'
      : 'image/jpeg') as 'image/jpeg' | 'image/png' | 'image/webp';
    // FileReader → base64. Handles large images correctly;
    // `btoa(String.fromCharCode(...buf))` throws RangeError past ~100KB
    // because of the argument-spread stack limit.
    const dataUrl: string = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    const b64 = dataUrl.split(',')[1] ?? '';
    setPasteImage({ data: b64, media_type });
  }

  // Document-level paste listener while the Paste tab is mounted — a bare
  // `<div>` isn't focusable, so a paste event never fires on it unless the
  // user first clicks in the textarea. Listening at document level lets
  // Ctrl+V land anywhere in the modal and still route the image in.
  useEffect(() => {
    async function onPaste(e: ClipboardEvent) {
      // If the paste target is a text input (textarea, contenteditable),
      // don't hijack — the user is typing / pasting text, let it flow.
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable)) {
        // But still hijack for image payloads even from a textarea —
        // pasting an image into text-only fields is meaningless.
        const hasImage = Array.from(e.clipboardData?.items ?? []).some(i => i.type.startsWith('image/'));
        if (!hasImage) return;
      }
      const item = Array.from(e.clipboardData?.items ?? []).find(i => i.type.startsWith('image/'));
      if (!item) return;
      e.preventDefault();
      const file = item.getAsFile();
      if (!file) return;
      await loadImage(file);
    }
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
    // loadImage is defined inline in this component and captured in the
    // closure. Adding it to deps would re-register the paste listener on
    // every render — the mount-only registration is intentional here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const matchedCount = pasteResults.filter(r => r.matched).length;
  const needsReview = pasteResults
    .map((r, idx) => ({ r, idx }))
    .filter(x => !x.r.matched);

  return (
    <div className="space-y-3">
      <p className="text-[11px] text-zinc-500 leading-relaxed">
        Paste an eBay order text dump OR drop/paste a screenshot. AI extracts each listing and matches against your active graded inventory. Unambiguous matches auto-add to the cart. Ambiguous or unmatched items appear below for manual pick.
      </p>
      <textarea
        value={pasteText}
        onChange={(e) => setPasteText(e.target.value)}
        placeholder="Paste eBay order details here (listing titles, cert numbers, etc.)"
        rows={6}
        className="w-full text-sm bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-2 text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500 font-mono"
      />
      <div
        onDrop={handleImageDrop}
        onDragOver={(e) => e.preventDefault()}
        className={cn('border-2 border-dashed rounded-lg px-3 py-4 text-center text-xs transition-colors space-y-2',
          pasteImage ? 'border-indigo-500/60 bg-indigo-500/5 text-indigo-300' : 'border-zinc-700 text-zinc-500 hover:border-zinc-600')}
      >
        {pasteImage ? (
          <div className="flex items-center justify-center gap-2">
            <span>Image attached ({pasteImage.media_type})</span>
            <button type="button" onClick={() => setPasteImage(null)}
              className="text-zinc-500 hover:text-red-400 transition-colors">
              <X size={12} />
            </button>
          </div>
        ) : (
          <>
            <div>Ctrl+V to paste a screenshot, or drop an image here</div>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-indigo-400 hover:text-indigo-300 cursor-pointer">
              or upload a file
              <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) await loadImage(file);
                  e.target.value = '';
                }} />
            </label>
          </>
        )}
      </div>
      <div className="flex justify-end">
        <Button type="button" onClick={handleParse}
          disabled={pasteLoading || (!pasteText.trim() && !pasteImage)}>
          {pasteLoading && <Loader2 size={14} className="animate-spin" />}
          {pasteLoading ? 'Parsing…' : 'Parse & Add'}
        </Button>
      </div>

      {pasteResults.length > 0 && (
        <div className="space-y-3 pt-2 border-t border-zinc-800">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-400">
              {matchedCount} added · {needsReview.length} to review
            </span>
            <button type="button"
              onClick={() => { setPasteResults([]); setPasteResolved(new Set()); }}
              className="text-indigo-400 hover:text-indigo-300">Clear</button>
          </div>
          {needsReview.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-zinc-400 uppercase tracking-wide">Needs review</p>
              {needsReview.map(({ r, idx }) => (
                <NeedsReviewCard key={idx}
                  result={r}
                  index={idx}
                  resolved={pasteResolved.has(idx)}
                  alreadyAdded={alreadyAdded}
                  onAdd={(m) => {
                    if (addMatchToCart(m)) {
                      setPasteResolved(prev => { const next = new Set(prev); next.add(idx); return next; });
                    }
                  }}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Paste List — per-row "Needs review" card with fallback search ─────────
// AI matcher's candidates are auto-attached to each result. If none match
// the actual listing (common for set listings, name variants, or restocked
// certs with new listing_ids), the user needs to search live inventory to
// find the right cert. This card renders the AI's candidates first, then a
// free-text search below that queries the graded slabs endpoint.
interface SlabSearchRow {
  id: string;
  card_name: string | null;
  cert_number: string | null;
  grade_label: string | null;
  company: string | null;
  listed_price: number | null;
  raw_purchase_label: string | null;
  listing_id: string | null;
}
function NeedsReviewCard({
  result, index, resolved, alreadyAdded, onAdd,
}: {
  result: PasteResult;
  index: number;
  resolved: boolean;
  alreadyAdded: Set<string>;
  onAdd: (m: PasteMatch) => void;
}) {
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data: searchData, isLoading: isSearching } = useQuery<PaginatedResult<SlabSearchRow>>({
    queryKey: ['needs-review-search', debounced],
    queryFn: () => api.get('/grading/slabs', {
      params: { search: debounced, limit: 15, status: 'unsold', for_sale: 'yes', personal_collection: 'no', sort_by: 'card_name', sort_dir: 'asc' },
    }).then(r => r.data),
    enabled: debounced.length >= 2,
  });
  const searchRows = searchData?.data ?? [];

  function rowToMatch(row: SlabSearchRow): PasteMatch {
    return {
      card_instance_id: row.id,
      listing_id: row.listing_id,
      card_name: row.card_name,
      cert_number: row.cert_number,
      grade_label: row.grade_label,
      company: row.company,
      listed_price: row.listed_price,
      raw_purchase_label: row.raw_purchase_label,
    };
  }

  return (
    <div key={index} className="rounded-lg border border-zinc-700 bg-zinc-900/40 px-3 py-2 space-y-1.5">
      <p className="text-xs text-zinc-300 truncate" title={result.extracted.title}>
        {result.extracted.title}
        {result.extracted.cert_number && <span className="ml-2 font-mono text-indigo-300/70">#{result.extracted.cert_number}</span>}
      </p>

      {resolved ? (
        <p className="text-[11px] text-emerald-400">Added to cart</p>
      ) : (
        <>
          {result.candidates.length > 0 ? (
            <div className="space-y-1">
              <p className="text-[10px] text-zinc-500">{result.candidates.length} possible match{result.candidates.length !== 1 ? 'es' : ''} — pick one:</p>
              {result.candidates.map(c => {
                const isSet = !!c.set_member_ids && c.set_member_ids.length > 0;
                const memberCount = c.set_member_ids?.length ?? 0;
                return (
                  <button key={c.card_instance_id} type="button"
                    disabled={alreadyAdded.has(c.card_instance_id)}
                    onClick={() => onAdd(c)}
                    className={cn('w-full text-left rounded border px-2 py-1.5 text-[11px] transition-colors',
                      alreadyAdded.has(c.card_instance_id)
                        ? 'border-zinc-800 bg-zinc-900/40 text-zinc-600 cursor-not-allowed'
                        : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-indigo-500/60 hover:bg-indigo-500/10')}>
                    <div className="flex items-center gap-2">
                      {isSet && (
                        <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide bg-violet-500/20 text-violet-400 border border-violet-500/30 rounded px-1.5 py-0.5">
                          Set · {memberCount}
                        </span>
                      )}
                      <span className="truncate flex-1">{c.card_name ?? '—'}</span>
                      {!isSet && c.cert_number && <span className="font-mono text-indigo-300/70 shrink-0">#{c.cert_number}</span>}
                      {c.grade_label && <span className="text-zinc-500 shrink-0">{c.company} {c.grade_label}</span>}
                      {c.listed_price != null && <span className="text-zinc-400 shrink-0">${(c.listed_price / 100).toFixed(2)}</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-[11px] text-amber-400">No suggested match — search your inventory below.</p>
          )}

          {/* Fallback search — always available so users can override the AI */}
          <div className="pt-1 space-y-1">
            <input type="text"
              placeholder="Search inventory (card name, cert #, part #)…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full text-[11px] bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-indigo-500"
            />
            {debounced.length >= 2 && (
              <div className="rounded border border-zinc-800 max-h-40 overflow-y-auto divide-y divide-zinc-800/60">
                {isSearching ? (
                  <p className="px-2 py-1.5 text-[10px] text-zinc-600 text-center">Searching…</p>
                ) : searchRows.length === 0 ? (
                  <p className="px-2 py-1.5 text-[10px] text-zinc-600 text-center">No matches.</p>
                ) : (
                  searchRows.map(row => (
                    <button key={row.id} type="button"
                      disabled={alreadyAdded.has(row.id)}
                      onClick={() => onAdd(rowToMatch(row))}
                      className={cn('w-full text-left px-2 py-1 text-[11px] transition-colors',
                        alreadyAdded.has(row.id)
                          ? 'bg-zinc-900/40 text-zinc-600 cursor-not-allowed'
                          : 'text-zinc-300 hover:bg-indigo-500/10')}>
                      <div className="flex items-center gap-2">
                        <span className="truncate flex-1">{row.card_name ?? '—'}</span>
                        {row.cert_number && <span className="font-mono text-indigo-300/70 shrink-0">#{row.cert_number}</span>}
                        {row.grade_label && <span className="text-zinc-500 shrink-0">{row.company} {row.grade_label}</span>}
                        {row.listed_price != null && <span className="text-zinc-400 shrink-0">${(row.listed_price / 100).toFixed(2)}</span>}
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ── Sale Action Modal (Edit / Delete) ─────────────────────────────────────────

function SaleActionModal({ sale, onClose }: { sale: Sale; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<'prompt' | 'edit' | 'delete'>('prompt');
  const [platform, setPlatform] = useState(sale.platform);
  const [strikePrice, setStrikePrice] = useState((sale.sale_price / 100).toFixed(2));
  const [orderEarnings, setOrderEarnings] = useState((sale.net_proceeds / 100).toFixed(2));
  const [ebayLink, setEbayLink] = useState(sale.order_details_link ?? '');
  const [notes, setNotes] = useState(sale.unique_id_2 ?? '');
  const [currency, setCurrency] = useState(sale.currency);
  const [soldAt, setSoldAt] = useState(sale.sold_at ? sale.sold_at.slice(0, 10) : '');
  const [orderNumber, setOrderNumber] = useState(sale.unique_id ?? '');
  const [quantity, setQuantity] = useState(String(sale.quantity ?? 1));
  const [cardShowId, setCardShowId] = useState<string>(sale.card_show_id ?? '');
  const [submitting, setSubmitting] = useState(false);

  const { data: cardShowsData } = useQuery<{ data: Array<{ id: string; name: string; show_date: string; end_date: string | null; num_days: number; location: string | null }> }>({
    queryKey: ['card-shows', Intl.DateTimeFormat().resolvedOptions().timeZone],
    queryFn: () => api.get('/card-shows', { params: { tz: Intl.DateTimeFormat().resolvedOptions().timeZone } }).then((r) => r.data),
    enabled: platform === 'card_show',
  });

  // Max sale qty = what's on this sale today + what's still available in the
  // same lot to grow into. Keeps the lot's original total invariant.
  const qtyMax = (sale.quantity ?? 1) + (sale.lot_available_qty ?? 0);
  const qtyParsed = parseInt(quantity || '0', 10);
  const qtyValid = Number.isFinite(qtyParsed) && qtyParsed >= 1 && qtyParsed <= qtyMax;

  async function handleEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!qtyValid) {
      toast.error(qtyParsed < 1 ? 'Quantity must be at least 1' : `Lot has only ${qtyMax} available`);
      return;
    }
    setSubmitting(true);
    const strikeCents = toCents(strikePrice);
    const earningsCents = platform === 'ebay' && orderEarnings ? toCents(orderEarnings) : strikeCents;
    const feesCents = Math.max(0, strikeCents - earningsCents);
    try {
      await api.put(`/sales/${sale.id}`, {
        platform,
        sale_price: strikePrice,
        platform_fees: String(feesCents / 100),
        shipping_cost: '0',
        currency,
        sold_at: soldAt || undefined,
        unique_id: platform === 'ebay' ? (orderNumber || undefined) : undefined,
        unique_id_2: notes || undefined,
        order_details_link: platform === 'ebay' ? (ebayLink || undefined) : undefined,
        quantity: qtyParsed,
        card_show_id: platform === 'card_show' ? (cardShowId || null) : null,
      });
      toast.success('Sale updated');
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      onClose();
     
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to update sale'));
    } finally { setSubmitting(false); }
  }

  async function handleDelete() {
    setSubmitting(true);
    try {
      await api.delete(`/sales/${sale.id}`);
      toast.success('Sale deleted — card returned to inventory');
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      onClose();
     
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to delete sale'));
    } finally { setSubmitting(false); }
  }

  if (mode === 'delete') return (
    <div className="space-y-4">
      {/* Restored status mirrors what the server actually does on revert:
          graded slabs go back to 'graded'; raw cards return to
          'raw_for_sale' (or the original raw status). cert_number is the
          clean discriminator since raw rows never carry a cert. */}
      <p className="text-sm text-zinc-300">
        Delete this sale? The card will be returned to your inventory as{' '}
        <span className="text-zinc-100 font-medium">
          {sale.cert_number ? 'graded' : 'raw'}
        </span>.
      </p>
      <p className="text-xs text-zinc-500 font-medium truncate">{sale.card_name}</p>
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={() => setMode('prompt')}>Back</Button>
        <Button type="button" variant="danger" disabled={submitting} onClick={handleDelete}>
          {submitting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
          Delete Sale
        </Button>
      </div>
    </div>
  );

  if (mode === 'edit') return (
    <form onSubmit={handleEdit} className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Select label="Sale Method" value={platform} onChange={(e) => setPlatform(e.target.value)}>
          {PLATFORMS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
        </Select>
        <Select label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
          <option value="USD">USD</option>
          <option value="JPY">JPY</option>
        </Select>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Input label={`Quantity (max ${qtyMax})`} type="text" inputMode="numeric"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value.replace(/[^0-9]/g, ''))} />
          {!qtyValid && quantity !== '' && (
            <p className="text-[11px] text-rose-400 mt-1">
              {qtyParsed < 1 ? 'Must be at least 1' : `Lot only has ${qtyMax} available — extras would have to come from new inventory`}
            </p>
          )}
          {qtyValid && qtyParsed !== sale.quantity && (
            <p className="text-[11px] text-zinc-500 mt-1">
              {qtyParsed > sale.quantity
                ? `Will pull ${qtyParsed - sale.quantity} more from the source lot`
                : `Will return ${sale.quantity - qtyParsed} to the source lot`}
            </p>
          )}
        </div>
      </div>
      {platform === 'ebay' ? (
        <div className="grid grid-cols-2 gap-3">
          <Input label="Strike Price" type="text" inputMode="decimal" value={strikePrice} onChange={(e) => setStrikePrice(e.target.value)} />
          <Input label="Order Earnings (After Fees)" type="text" inputMode="decimal" value={orderEarnings} onChange={(e) => setOrderEarnings(e.target.value)} />
        </div>
      ) : (
        <Input label="Strike Price" type="text" inputMode="decimal" value={strikePrice} onChange={(e) => setStrikePrice(e.target.value)} />
      )}
      {platform === 'ebay' && (
        <>
          <Input label="eBay Order Details Link" type="url" placeholder="https://www.ebay.com/…" value={ebayLink} onChange={(e) => setEbayLink(e.target.value)} />
          <Input label="Order #" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} />
        </>
      )}
      <div className="flex flex-col gap-1">
        <label className="text-xs font-medium text-zinc-400 uppercase tracking-wide">Sold Date</label>
        <input type="date" value={soldAt} onChange={(e) => setSoldAt(e.target.value)}
          className="w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-indigo-500 transition-colors [color-scheme:dark]" />
      </div>
      {platform === 'card_show' && (
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-zinc-400 uppercase tracking-wide">Card Show</label>
          <select
            value={cardShowId}
            onChange={(e) => {
              const val = e.target.value;
              setCardShowId(val);
              const show = (cardShowsData?.data ?? []).find((s) => s.id === val);
              if (show) setSoldAt(show.show_date.slice(0, 10));
            }}
            className="w-full rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-indigo-500 transition-colors"
          >
            <option value="">— No show —</option>
            {(cardShowsData?.data ?? []).map((s) => {
              const fmt = (d: string) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
              const dateLabel = s.num_days > 1 && s.end_date ? `${fmt(s.show_date)} – ${fmt(s.end_date)}` : fmt(s.show_date);
              return (
                <option key={s.id} value={s.id}>
                  {s.name} · {dateLabel}{s.location ? ` · ${s.location}` : ''}
                </option>
              );
            })}
          </select>
        </div>
      )}
      <Input label="Notes" placeholder="Card Show, Location, Person, Etc..." value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={() => setMode('prompt')}>Back</Button>
        <Button type="submit" disabled={submitting || !qtyValid}>
          {submitting && <Loader2 size={14} className="animate-spin" />}
          Save Changes
        </Button>
      </div>
    </form>
  );

  return (
    <div className="space-y-3">
      <p className="text-xs text-zinc-500 truncate">{sale.card_name}</p>
      <button onClick={() => setMode('edit')}
        className="w-full flex items-center gap-3 px-4 py-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 transition-colors text-left">
        <Pencil size={15} className="text-zinc-400 shrink-0" />
        <div>
          <p className="font-medium">Edit Sale</p>
          <p className="text-xs text-zinc-500">Update price, fees, platform, or date</p>
        </div>
      </button>
      <button onClick={() => setMode('delete')}
        className="w-full flex items-center gap-3 px-4 py-3 rounded-lg bg-zinc-800 hover:bg-red-900/40 text-sm text-zinc-200 hover:text-red-300 transition-colors text-left">
        <Trash2 size={15} className="text-zinc-400 shrink-0" />
        <div>
          <p className="font-medium">Delete Sale</p>
          <p className="text-xs text-zinc-500">Remove and return card to inventory</p>
        </div>
      </button>
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

type CardTypeFilter = 'all' | 'graded' | 'raw';

const SALES_FILTER_DEFAULTS = {
  sortCol: 'sold_at' as string | null,
  sortDir: 'desc' as SortDir,
  fPlatform: null as string[] | null,
  fSoldDates: [] as string[],
  cardType: 'all' as CardTypeFilter,
  search: '',
};

export function Sales() {
  const saved = loadFilters('sales', SALES_FILTER_DEFAULTS);
  const [page, setPage] = useState(1);
  const [sortCol, setSortCol] = useState<string | null>(saved.sortCol);
  const [sortDir, setSortDir] = useState<SortDir>(saved.sortDir);
  const [fPlatform, setFPlatform] = useState<string[] | null>(saved.fPlatform);
  const [fSoldDates, setFSoldDates] = useState<string[]>(saved.fSoldDates ?? []);
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [cardType, setCardType] = useState<CardTypeFilter>(saved.cardType ?? 'all');
  const [search, setSearch] = useState(saved.search);
  const [debouncedSearch, setDebouncedSearch] = useState(saved.search);
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const MINS = {
    date:         colMinWidth('Date Sold',     true,  true),
    cert:         colMinWidth('Cert / ID', true, false),
    card:         colMinWidth('Card',          true,  false),
    grade_cond:   colMinWidth('Grade / Cond.', true, false),
    qty:          colMinWidth('Qty',           true,  false),
    sale_method:  colMinWidth('Sale Method',   true,  true),
    link:         50,
    raw_cost:     colMinWidth('Raw Cost',      true,  false),
    grading_cost: colMinWidth('Grading Cost',  true,  false),
    listed_price: colMinWidth('Listing Price', true,  false),
    strike:       colMinWidth('Strike Price',  true,  false),
    after_ebay:   colMinWidth('After Fees',    true,  false),
    net:          colMinWidth('Net',           true,  false),
  };
  const { rz, totalWidth } = useColWidths({ date: Math.max(MINS.date, 115), cert: Math.max(MINS.cert, 155), card: Math.max(MINS.card, 460), grade_cond: Math.max(MINS.grade_cond, 130), qty: Math.max(MINS.qty, 60), sale_method: Math.max(MINS.sale_method, 200), link: 50, raw_cost: Math.max(MINS.raw_cost, 105), grading_cost: Math.max(MINS.grading_cost, 130), listed_price: Math.max(MINS.listed_price, 130), strike: Math.max(MINS.strike, 130), after_ebay: Math.max(MINS.after_ebay, 130), net: Math.max(MINS.net, 105) });

  useEffect(() => {
    const t = setTimeout(() => { setDebouncedSearch(search); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    saveFilters('sales', { sortCol, sortDir, fPlatform, fSoldDates, cardType, search });
  }, [sortCol, sortDir, fPlatform, fSoldDates, cardType, search]);

  const handleSort = useCallback((col: string) => {
    setSortCol((prev) => {
      if (prev === col) return prev;
      return col;
    });
    setSortDir((prev) => sortCol === col ? (prev === 'asc' ? 'desc' : 'asc') : 'desc');
    setPage(1);
  }, [sortCol]);

  const { data: filterOptions } = useQuery<SaleFilterOptions>({
    queryKey: ['sale-filter-options'],
    queryFn: () => api.get('/sales/filters').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  });

  function activeFilter(sel: string[] | null, opts?: string[]): string[] | undefined {
    if (sel === null) return undefined;
    if (sel.length >= (opts?.length ?? Infinity)) return undefined;
    return sel;
  }

  const params = {
    page,
    limit: 25,
    sort_by: sortCol ?? undefined,
    sort_dir: sortDir,
    platforms: activeFilter(fPlatform, filterOptions?.platforms)?.join(','),
    search: debouncedSearch || undefined,
    card_type: cardType !== 'all' ? cardType : undefined,
    sold_dates: fSoldDates.length ? fSoldDates.join(',') : undefined,
  };

  const { data, isLoading } = useQuery<PaginatedResult<Sale>>({
    queryKey: ['sales', params],
    queryFn: () => api.get('/sales', { params }).then((r) => r.data),
  });

  const hasActiveFilters = fPlatform !== null || !!debouncedSearch || fSoldDates.length > 0;

  const sh = { sortCol, sortDir, onSort: handleSort };

  return (
    <div className="flex flex-col h-full">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 lg:gap-0 px-6 py-4 border-b border-zinc-800">
        <h1 className="text-xl font-bold text-zinc-100">Sales</h1>
        <div className="flex items-center flex-wrap gap-3 w-full lg:w-auto justify-end">
          {hasActiveFilters && (
            <button onClick={() => { setFPlatform(null); setCardType('all'); setSearch(''); setFSoldDates([]); }}
              className="flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300">
              <X size={12} /> Clear filters
            </button>
          )}
          <div className="flex items-center gap-1">
            {(['all', 'graded', 'raw'] as CardTypeFilter[]).map((t) => (
              <button key={t} onClick={() => { setCardType(t); setPage(1); }}
                className={`px-3 py-1 text-xs rounded-md font-medium transition-colors ${cardType === t ? 'bg-indigo-600 text-white' : 'bg-zinc-800 text-zinc-400 hover:text-zinc-200'}`}>
                {t.charAt(0).toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
          <input
            type="text"
            placeholder="Card, cert, SKU, 2026R117, order #…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="px-3 py-1.5 text-sm bg-zinc-900 border border-zinc-700 rounded-lg text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500 w-64"
          />
          <FilterDrawerLauncher
            onClick={() => setFilterDrawerOpen(true)}
            activeCount={(fPlatform ? 1 : 0) + (fSoldDates.length > 0 ? 1 : 0)}
          />
          <Button size="sm" onClick={() => setShowAddModal(true)}>
            <Plus size={14} /> Record Sale
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        {isLoading ? (
          <div className="flex items-center justify-center h-40 text-zinc-600 text-sm">Loading…</div>
        ) : (
          <table className="text-xs whitespace-nowrap border-collapse hidden lg:table" style={{ tableLayout: 'fixed', width: totalWidth + 'px' }}>
            <thead className="sticky top-0 bg-zinc-950 z-10">
              <tr className="border-b border-zinc-700 text-zinc-300 uppercase tracking-wide">
                <ColHeader label="Date Sold"      col="sold_at"      {...sh} {...rz('date')} minWidth={MINS.date}
                  filterDateValues={fSoldDates} onFilterDatesChange={(d) => { setFSoldDates(d); setPage(1); }} />
                <ColHeader label="Cert / ID" col="cert_number" {...sh} {...rz('cert')} minWidth={MINS.cert} wrap />
                <ColHeader label="Card"           col="card_name"    {...sh} {...rz('card')} minWidth={MINS.card} />
                <ColHeader label="Grade / Cond."  {...sh} {...rz('grade_cond')} minWidth={MINS.grade_cond} />
                <ColHeader label="Qty"            col="quantity"     {...sh} {...rz('qty')} minWidth={MINS.qty} align="right" />
                <ColHeader label="Sale Method"    col="platform"     {...sh} {...rz('sale_method')} minWidth={MINS.sale_method}
                  filterOptions={filterOptions?.platforms} filterSelected={fPlatform} onFilterChange={(v) => { setFPlatform(v); setPage(1); }} />
                <th style={{ width: MINS.link + 'px', minWidth: MINS.link + 'px' }} className="px-2 py-2 text-center font-semibold text-zinc-300 uppercase tracking-wide">Link</th>
                <ColHeader label="Raw Cost"       col="raw_cost"     {...sh} {...rz('raw_cost')} align="right" minWidth={MINS.raw_cost} />
                <ColHeader label="Grading Cost"   col="grading_cost" {...sh} {...rz('grading_cost')} align="right" minWidth={MINS.grading_cost} />
                <ColHeader label="Listing Price"  col="listed_price" {...sh} {...rz('listed_price')} align="right" minWidth={MINS.listed_price} />
                <ColHeader label="Strike Price"   col="sale_price"   {...sh} {...rz('strike')} align="right" minWidth={MINS.strike} />
                <ColHeader label="After Fees"     col="net_proceeds" {...sh} {...rz('after_ebay')} align="right" minWidth={MINS.after_ebay} />
                <ColHeader label="Net"            col="profit"       {...sh} {...rz('net')} align="right" minWidth={MINS.net} />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60">
              {!data?.data.length ? (
                <tr><td colSpan={13} className="px-3 py-10 text-center text-zinc-500">No sales found.</td></tr>
              ) : data.data.map((sale) => (
                <tr key={sale.id} className="hover:bg-zinc-800/30 transition-colors cursor-pointer" onClick={() => setSelectedSale(sale)}>
                  <td className="px-3 py-2 text-zinc-500">{formatDate(sale.sold_at)}</td>
                  <td className="px-3 py-2 font-mono text-zinc-400 text-[11px]">
                    {sale.cert_number
                      ? String(sale.cert_number).padStart(8, '0')
                      : sale.raw_purchase_label ?? '—'}
                  </td>
                  <td className="px-3 py-2">
                    <p className="font-medium text-zinc-200 whitespace-normal break-words leading-snug">{sale.card_name ?? 'Unknown'}</p>
                    <p className="text-[10px] text-zinc-500 whitespace-normal break-words">
                      {sale.set_name}
                    </p>
                  </td>
                  <td className="px-3 py-2 text-zinc-300">
                    {sale.grade_label || sale.grade != null
                      ? <span><span className="text-zinc-500 text-[10px] mr-1">{sale.grading_company}</span>{sale.grade_label ?? sale.grade}</span>
                      : sale.condition
                      ? <span><span className="text-zinc-500 text-[10px] mr-1">Raw</span>{sale.condition}</span>
                      : <span className="text-zinc-700">—</span>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-zinc-400">{sale.quantity ?? 1}</td>
                  <td className="px-3 py-2">
                    <span className="text-xs text-zinc-400">{platformLabel(sale.platform)}</span>
                    {sale.platform === 'card_show' && sale.card_show_name && (
                      <p className="text-[10px] text-zinc-500 mt-0.5 whitespace-normal break-words leading-snug">
                        {sale.card_show_name}
                      </p>
                    )}
                  </td>
                  <td className="px-2 py-2 text-center">
                    {sale.order_details_link && (
                      <a href={sale.order_details_link} target="_blank" rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center justify-center text-indigo-400 hover:text-indigo-300 transition-colors">
                        <ExternalLink size={13} />
                      </a>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right text-zinc-400">{formatCurrency(sale.raw_cost * (sale.quantity ?? 1), sale.currency)}</td>
                  <td className="px-3 py-2 text-right text-zinc-400">{sale.grading_cost ? formatCurrency(sale.grading_cost, sale.currency) : '—'}</td>
                  <td className="px-3 py-2 text-right text-zinc-400">{sale.listed_price ? formatCurrency(sale.listed_price, sale.currency) : '—'}</td>
                  <td className="px-3 py-2 text-right text-zinc-300">{formatCurrency(sale.sale_price, sale.currency)}</td>
                  <td className="px-3 py-2 text-right text-zinc-300">{formatCurrency(sale.net_proceeds, sale.currency)}</td>
                  <td className={`px-3 py-2 text-right font-medium ${sale.profit >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                    {sale.profit >= 0 ? '+' : ''}{formatCurrency(sale.profit, sale.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {/* Tablet (<lg): minimal-row table. Whole row click opens SaleActionModal
            (already wired). Desktop table above keeps the full 13-col layout. */}
        <table className="lg:hidden w-full text-xs">
          <thead className="sticky top-0 bg-zinc-950 z-10">
            <tr className="border-b border-zinc-700 text-[10px] text-zinc-400 uppercase tracking-wide">
              <th className="px-3 py-2 text-left font-medium whitespace-nowrap">Date</th>
              <th className="px-3 py-2 text-left font-medium">Card</th>
              <th className="px-3 py-2 text-left font-medium whitespace-nowrap">Grade / Cond.</th>
              <th className="px-3 py-2 text-left font-medium whitespace-nowrap">Platform</th>
              <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Sale $</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60">
            {!data?.data.length ? (
              <tr><td colSpan={5} className="px-3 py-10 text-center text-zinc-500">No sales found.</td></tr>
            ) : data.data.map((sale) => (
              <tr key={`m-${sale.id}`} onClick={() => setSelectedSale(sale)}
                  className="hover:bg-zinc-800/30 transition-colors cursor-pointer">
                <td className="px-3 py-2 text-zinc-500 whitespace-nowrap">{formatDate(sale.sold_at)}</td>
                <td className="px-3 py-2 text-zinc-200 break-words">{sale.card_name ?? 'Unknown'}</td>
                <td className="px-3 py-2 text-zinc-300">
                  {sale.grade_label || sale.grade != null
                    ? <span><span className="text-zinc-500 text-[10px] mr-1">{sale.grading_company}</span>{sale.grade_label ?? sale.grade}</span>
                    : sale.condition ?? <span className="text-zinc-700">—</span>}
                </td>
                <td className="px-3 py-2 text-zinc-400 whitespace-nowrap">{platformLabel(sale.platform)}</td>
                <td className="px-3 py-2 text-right text-zinc-200 font-medium whitespace-nowrap">{formatCurrency(sale.sale_price, sale.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {data && (
        <div className="flex items-center justify-center lg:justify-between gap-6 lg:gap-0 px-28 lg:px-6 lg:pr-44 py-3 border-t border-zinc-800 text-xs text-zinc-500">
          <span>{data.total} sales</span>
          {data.total_pages > 1 && (
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>Prev</Button>
              <span className="px-2 py-1">{page} / {data.total_pages}</span>
              <Button variant="ghost" size="sm" disabled={page >= data.total_pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          )}
        </div>
      )}

      <Modal open={showAddModal} onClose={() => setShowAddModal(false)} title="Record Sale" className="max-w-3xl">
        <RecordSaleModal onClose={() => setShowAddModal(false)} />
      </Modal>


      <Modal open={!!selectedSale} onClose={() => setSelectedSale(null)} title="Sale">
        {selectedSale && <SaleActionModal sale={selectedSale} onClose={() => setSelectedSale(null)} />}
      </Modal>

      {/* Tablet (<lg) filter drawer — surfaces the column-header filters
          (Platform, Sold Date) that aren't accessible when the desktop table
          is hidden:lg:table. ColumnFilter is reused from TableHeader so the
          UX matches the desktop popovers exactly. */}
      <FilterDrawer open={filterDrawerOpen} onClose={() => setFilterDrawerOpen(false)} title="Sales filters">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-zinc-400">Platform</span>
          <ColumnFilter
            options={filterOptions?.platforms ?? []}
            selected={fPlatform}
            onChange={(v) => { setFPlatform(v); setPage(1); }}
            align="right"
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-zinc-400">Sold date</span>
          <ColumnFilter
            options={[]}
            selected={null}
            onChange={() => {}}
            align="right"
            dateValues={fSoldDates}
            onDatesChange={(d) => { setFSoldDates(d); setPage(1); }}
          />
        </div>
      </FilterDrawer>
    </div>
  );
}
