import { useState, useCallback, useRef, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Sparkles, Loader2, Upload, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { api, apiErrorMessage } from '../../lib/api';
import { normalizeCardNumber } from '../../lib/utils';
import { labelsForCompany, getCanonicalLabel } from '../../lib/grade-labels';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { useLocations } from '../../hooks/useLocations';
import { PartNumberField, type CatalogMatch } from '../catalog/PartNumberField';
import { CardGameSelect } from './CardGameSelect';

const GRADING_COMPANIES = ['PSA', 'BGS', 'CGC', 'SGC', 'HGA', 'ACE', 'ARS', 'OTHER'] as const;

const schema = z.object({
  card_name_override: z.string().min(1, 'Card name required'),
  set_name_override: z.string().min(1, 'Set name required'),
  card_number_override: z.string().optional(),
  rarity: z.string().optional(),
  card_game: z.string().default('pokemon'),
  language: z.string().default('EN'),
  purchase_cost: z.coerce.number().min(0, 'Purchase cost required'),
  grading_cost: z.coerce.number().min(0).default(0),
  currency: z.enum(['USD', 'JPY']).default('USD'),
  purchased_at: z.string().min(1, 'Purchase date required'),
  notes: z.string().optional(),
  // Empty-string preprocess: the <select> emits '' for the "No location"
  // option, which would otherwise fail .uuid() and block submit.
  location_id: z.preprocess((v) => v === '' ? undefined : v, z.string().uuid().optional().nullable()),
  is_personal_collection: z.boolean().default(false),
  slab_company: z.enum(GRADING_COMPANIES),
  slab_grade: z.coerce.number().min(1, 'Grade required').max(10),
  slab_grade_label: z.string().min(1, 'Grade label required'),
  slab_cert_number: z.string().min(1, 'Cert # required'),
});

type FormData = z.infer<typeof schema>;

interface AddSlabFormProps {
  onSuccess: () => void;
}

export function AddSlabForm({ onSuccess }: AddSlabFormProps) {
  const { locations: gradedLocations, allLocations } = useLocations('graded');
  const [autoFilling, setAutoFilling] = useState(false);
  const [gradingLabel, setGradingLabel] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [catalogMatch, setCatalogMatch] = useState<CatalogMatch | null>(null);
  const [catalogId, setCatalogId] = useState<string | null>(null);
  const [unnumbered, setUnnumbered] = useState(false);
  const [unnumberedError, setUnnumberedError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Snapshot of the AI subagent's return so onSubmit can post a correction
  // if the user edited any AI-supplied field. See identical pattern in
  // AddCardForm — reset on each new Auto-fill run; server drops no-op diffs.
  const aiSnapshotRef = useRef<Record<string, unknown> | null>(null);
  const { register, handleSubmit, setValue, watch, formState: { errors, isSubmitting } } = useForm<FormData>({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver: zodResolver(schema) as any,
    defaultValues: { card_game: 'pokemon', language: 'EN', currency: 'USD', slab_company: 'PSA', is_personal_collection: false },
  });

  const watchedCompany = watch('slab_company');
  const watchedCert = watch('slab_cert_number');
  const watchedGrade = watch('slab_grade');

  // Auto-fill the canonical grade label whenever company + numeric grade
  // change. Overwrites whatever's there so the label tracks the latest
  // (company, grade) pair. User can still manually edit after — but the
  // next change to either field resets it back to canonical.
  useEffect(() => {
    if (!watchedCompany || watchedGrade == null) return;
    const canon = getCanonicalLabel(watchedCompany, Number(watchedGrade));
    if (canon) setValue('slab_grade_label', canon, { shouldDirty: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchedCompany, watchedGrade]);

  const gradeLabelOptions = labelsForCompany(watchedCompany);

  // PartNumberField (below) runs its own debounced /catalog/search and
  // manages catalogMatch / catalogId. Its auto-pick behavior surfaces the
  // existing catalog row when card_name + set + card_number resolve, and
  // exposes a manual search dropdown so the user can pick another SKU
  // directly.
  const watchedName   = watch('card_name_override') ?? '';
  const watchedSet    = watch('set_name_override') ?? '';
  const watchedNumber = watch('card_number_override') ?? '';
  const watchedLang   = watch('language') ?? 'EN';

  // Mirrors AddCardForm: nothing invalidated catalogMatch when the identity
  // fields changed, so editing the card # after picking a part left the slab
  // linked to the old catalog row while the chip still showed its SKU.
  // Card name is excluded on purpose — it holds the full PSA label and is
  // supposed to differ from the catalog's short name.
  const matchSnapRef = useRef<{ num: string; lang: string } | null>(null);
  useEffect(() => {
    const snap = matchSnapRef.current;
    if (!snap || !catalogId) return;
    if (normalizeCardNumber(watchedNumber) !== snap.num || watchedLang !== snap.lang) {
      setCatalogMatch(null);
      setCatalogId(null);
      matchSnapRef.current = null;
    }
  }, [watchedNumber, watchedLang, catalogId]);

  const handleImageSelect = (file: File) => {
    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));
    setGradingLabel('');
  };

  const clearImage = () => {
    setImageFile(null);
    if (imagePreview) URL.revokeObjectURL(imagePreview);
    setImagePreview(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const autoFill = useCallback(async (name: string) => {
    if (!name.trim() && !imageFile) return;
    setAutoFilling(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let data: any;
      if (imageFile) {
        const fd = new FormData();
        fd.append('image', imageFile);
        fd.append('game', 'pokemon');
        const res = await api.post('/agent/auto-fill', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
        data = res.data;
      } else {
        const res = await api.post('/agent/auto-fill', { partial_name: name, game: 'pokemon' });
        data = res.data;
      }
      const s = data.data?.suggestions?.[0];
      const pg = data.data?.parsed_grade;
      const parsedCert: string | undefined = data.data?.parsed_cert;
      if (s) {
        // Snapshot the AI-supplied fields for later diffing on save. Includes
        // grade fields when the model returned parsed_grade so slab-specific
        // mistakes (wrong grade_label, cert typos) also feed the corrections
        // library.
        const appliedName = (s.catalog_exists && s.catalog_card_name) ? s.catalog_card_name : (s.card_name ?? '');
        aiSnapshotRef.current = {
          card_name_override: appliedName,
          set_name_override: s.set_name ?? undefined,
          card_number_override: s.card_number ? normalizeCardNumber(s.card_number) : undefined,
          rarity: s.rarity ?? undefined,
          language: s.language === 'JP' ? 'JP' : 'EN',
          slab_company: pg?.company ?? undefined,
          slab_grade: pg?.grade ?? undefined,
          slab_grade_label: pg?.grade_label ?? undefined,
          slab_cert_number: parsedCert ?? undefined,
        };
        // Card name: prefer the established catalog name when one exists,
        // otherwise fall back to the AI-parsed name so the user has
        // something to refine. (Previously left blank for new parts which
        // caused Create Part to 400 if the user clicked it before manually
        // pasting the cert-page name.)
        if (s.catalog_exists && s.catalog_card_name) {
          setValue('card_name_override', s.catalog_card_name);
        } else if (s.card_name) {
          setValue('card_name_override', s.card_name);
        }
        if (s.set_name) setValue('set_name_override', s.set_name);
        if (s.card_number) setValue('card_number_override', normalizeCardNumber(s.card_number));
        if (s.rarity) setValue('rarity', s.rarity);
        if (s.language) setValue('language', s.language === 'JP' ? 'JP' : 'EN');
        // If the agent matched an existing catalog row, pre-select it so the
        // PartNumberField shows the existing SKU and the slab gets linked on
        // submit without the user re-confirming.
        if (s.catalog_exists && s.catalog_id) {
          const m: CatalogMatch = {
            id: s.catalog_id,
            sku: s.sku ?? null,
            card_name: s.catalog_card_name ?? s.card_name ?? '',
            set_name: s.set_name ?? '',
            card_number: s.card_number ? normalizeCardNumber(s.card_number) : null,
            language: s.language === 'JP' ? 'JP' : 'EN',
          };
          setCatalogMatch(m);
          setCatalogId(m.id);
          // Snapshot what auto-fill applied, so a later manual edit to the
          // card # still invalidates this match.
          matchSnapRef.current = {
            num: normalizeCardNumber(s.card_number ?? ''),
            lang: m.language,
          };
        }
      }
      if (pg) {
        const validCompanies = ['PSA', 'BGS', 'CGC', 'SGC', 'HGA', 'ACE', 'ARS', 'OTHER'];
        if (validCompanies.includes(pg.company)) setValue('slab_company', pg.company as 'PSA' | 'BGS' | 'CGC' | 'SGC' | 'HGA' | 'ACE' | 'ARS' | 'OTHER');
        if (pg.grade) setValue('slab_grade', pg.grade);
        if (pg.grade_label) setValue('slab_grade_label', pg.grade_label);
      }
      if (parsedCert) setValue('slab_cert_number', parsedCert);
      if (s || pg) {
        toast.success('Auto-filled from card database');
      } else {
        toast('No match found — fill manually', { icon: '🔍' });
      }

    } catch {
      toast.error('Unable to auto-fill — fill manually');
    } finally {
      setAutoFilling(false);
    }
  }, [setValue, imageFile]);

  const onSubmit = async (data: FormData) => {
    if (!unnumbered && !data.card_number_override?.trim()) {
      setUnnumberedError('Card number required');
      return;
    }
    // Fire-and-forget correction log — mirrors AddCardForm. Only fires when
    // Auto-fill ran and the final saved values differ from the AI snapshot.
    if (aiSnapshotRef.current) {
      const snap = aiSnapshotRef.current;
      const final = {
        card_name_override: data.card_name_override,
        set_name_override: data.set_name_override,
        card_number_override: data.card_number_override,
        rarity: data.rarity,
        language: data.language,
        slab_company: data.slab_company,
        slab_grade: data.slab_grade,
        slab_grade_label: data.slab_grade_label,
        slab_cert_number: data.slab_cert_number,
      };
      api.post('/agent/corrections', {
        source: 'card_extraction',
        model_output: snap,
        final_output: final,
      }).catch(() => { /* best-effort */ });
    }
    const { grading_cost, purchase_cost, ...rest } = data;
    try {
      await api.post('/cards', {
        ...rest,
        purchase_type: 'pre_graded',
        purchase_cost: purchase_cost.toFixed(2),
        slab_additional_cost: grading_cost.toFixed(2),
        is_personal_collection: rest.is_personal_collection ?? false,
        ...(catalogId ? { catalog_id: catalogId } : {}),
      });
    } catch (err: unknown) {
      // Surface the server's specific error (e.g. cert-uniqueness 409) as a
      // toast — the previous version let it bubble unhandled, so the user
      // only saw the failure in the browser console.
      toast.error(apiErrorMessage(err, 'Failed to add slab. Please try again.'));
      return;
    }
    toast.success('Slab added!');
    onSuccess();
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
      <div className="flex flex-col gap-2">
        <label className="text-xs font-medium text-zinc-400 uppercase tracking-wide">
          Auto-fill <span className="normal-case text-zinc-600">(optional)</span>
        </label>

        {imagePreview ? (
          <div className="relative rounded-lg overflow-hidden border border-zinc-700 bg-zinc-900">
            <img src={imagePreview} alt="Slab" className="max-h-32 w-full object-contain" />
            <button
              type="button"
              onClick={clearImage}
              className="absolute top-1.5 right-1.5 p-1 rounded-full bg-zinc-800/80 text-zinc-400 hover:text-zinc-100"
            >
              <X size={12} />
            </button>
          </div>
        ) : (
          <div
            className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-zinc-700 bg-zinc-900 px-3 py-3 cursor-pointer hover:border-indigo-500 transition-colors"
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files[0];
              if (file?.type.startsWith('image/')) handleImageSelect(file);
            }}
          >
            <Upload size={14} className="text-zinc-500" />
            <span className="text-xs text-zinc-500">Drop slab image or <span className="text-indigo-400">browse</span></span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleImageSelect(f); }}
            />
          </div>
        )}

        <div className="flex gap-2 items-center">
          <input
            type="text"
            value={gradingLabel}
            onChange={(e) => { setGradingLabel(e.target.value); if (imageFile) clearImage(); }}
            placeholder="or paste card name from PSA label"
            disabled={!!imageFile}
            className="flex-1 rounded-lg bg-zinc-900 border border-zinc-700 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500 transition-colors disabled:opacity-40"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="shrink-0"
            onClick={() => autoFill(gradingLabel)}
            disabled={autoFilling || (!gradingLabel.trim() && !imageFile)}
          >
            {autoFilling ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            Auto-fill
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <Input
          label="Card Name"
          placeholder="e.g. 1996 Pokemon Japanese Basic 6 Charizard-Holo"
          {...register('card_name_override')}
          error={errors.card_name_override?.message}
        />
        {!catalogMatch && watchedName && watchedCert && (() => {
          const cert = watchedCert.trim();
          const url =
            watchedCompany === 'PSA' ? `https://www.psacard.com/cert/${cert}` :
            watchedCompany === 'BGS' ? `https://www.beckett.com/grading/show/${cert}` :
            watchedCompany === 'CGC' ? `https://www.cgccards.com/certlookup/${cert}` :
            watchedCompany === 'SGC' ? `https://www.gosgc.com/certlookup?cert=${cert}` :
            null;
          return url ? (
            <p className="text-xs text-yellow-500/80 leading-snug">
              No catalog match yet — pull the card name from the <a href={url} target="_blank" rel="noopener noreferrer" className="underline hover:text-yellow-300">{watchedCompany} cert ↗</a>
            </p>
          ) : null;
        })()}
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Input label="Set Name" placeholder="e.g. Base Set" {...register('set_name_override')} error={errors.set_name_override?.message} />
        <div>
          <Input
            label="Card Number"
            placeholder={unnumbered ? '—' : 'e.g. 4'}
            disabled={unnumbered}
            {...register('card_number_override')}
            error={errors.card_number_override?.message ?? unnumberedError ?? undefined}
            className={unnumbered ? 'opacity-50' : undefined}
          />
          {!unnumbered && (
            <p className="text-[10px] text-zinc-500 mt-1">numerator only — e.g. 4, not 4/102</p>
          )}
          <label className="flex items-center gap-1 text-[10px] text-zinc-500 cursor-pointer select-none mt-1">
            <input
              type="checkbox"
              checked={unnumbered}
              onChange={(e) => {
                setUnnumbered(e.target.checked);
                setUnnumberedError(null);
                if (e.target.checked) setValue('card_number_override', '');
              }}
              className="accent-indigo-500" />
            no card # (unnumbered)
          </label>
        </div>
        <Input label="Rarity" placeholder="e.g. Holo, Art Rare" {...register('rarity')} />
      </div>

      <PartNumberField
        form={{ card_name: watchedName, set_name: watchedSet, card_number: normalizeCardNumber(watchedNumber), language: watchedLang }}
        catalogMatch={catalogMatch}
        catalogId={catalogId}
        onSelect={(m) => {
          setCatalogMatch(m);
          setCatalogId(m.id);
          // Fill any missing form fields from the picked catalog row so the
          // slab is consistent with what the catalog says.
          if (!watchedName && m.card_name) setValue('card_name_override', m.card_name);
          if (!watchedSet && m.set_name) setValue('set_name_override', m.set_name);
          if (!watchedNumber && m.card_number) setValue('card_number_override', m.card_number);
          if (m.language) setValue('language', m.language === 'JP' ? 'JP' : 'EN');
          matchSnapRef.current = {
            num: normalizeCardNumber(watchedNumber || m.card_number || ''),
            lang: m.language === 'JP' ? 'JP' : 'EN',
          };
        }}
        onClear={() => { setCatalogMatch(null); setCatalogId(null); matchSnapRef.current = null; }}
      />

      <div className="grid grid-cols-2 gap-3">
        <CardGameSelect
          value={watch('card_game') ?? 'pokemon'}
          onChange={(g) => setValue('card_game', g, { shouldDirty: true })}
        />
        <Select label="Language" {...register('language')}>
          <option value="EN">English</option>
          <option value="JP">Japanese</option>
          <option value="KR">Korean</option>
        </Select>
      </div>

      <div className="border-t border-zinc-800 pt-4">
        <p className="text-xs font-medium text-zinc-400 uppercase tracking-wide mb-3">Grading Details</p>
        <div className="grid grid-cols-2 gap-3">
          <Select label="Grading Company" {...register('slab_company')} error={errors.slab_company?.message}>
            {GRADING_COMPANIES.map(c => <option key={c} value={c}>{c}</option>)}
          </Select>
          <Input
            label="Grade"
            type="number"
            step="0.5"
            min="1"
            max="10"
            placeholder="e.g. 9"
            {...register('slab_grade')}
            error={errors.slab_grade?.message}
          />
        </div>
        <div className="grid grid-cols-2 gap-3 mt-3">
          <div>
            <Input
              label="Grade Label"
              placeholder="e.g. MINT 9"
              list="grade-label-options"
              {...register('slab_grade_label')}
              error={errors.slab_grade_label?.message}
            />
            <datalist id="grade-label-options">
              {gradeLabelOptions.map((opt) => <option key={opt} value={opt} />)}
            </datalist>
          </div>
          <Input label="Cert #" placeholder="e.g. 12345678" {...register('slab_cert_number')} error={errors.slab_cert_number?.message} />
        </div>
      </div>

      <div className="border-t border-zinc-800 pt-4">
        <p className="text-xs font-medium text-zinc-400 uppercase tracking-wide mb-3">Purchase Details</p>
        <div className="grid grid-cols-3 gap-3">
          <Input
            label="Purchase Cost"
            type="number"
            step="0.01"
            min="0"
            placeholder="0.00"
            className="[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            {...register('purchase_cost')}
            error={errors.purchase_cost?.message}
          />
          <Input
            label="Grading Cost"
            type="number"
            step="0.01"
            min="0"
            placeholder="0.00"
            className="[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            {...register('grading_cost')}
          />
          <Select label="Currency" {...register('currency')}>
            <option value="USD">USD</option>
            <option value="JPY">JPY</option>
          </Select>
        </div>
        <div className="mt-3">
          <div className="flex flex-col gap-1">
            <label className="text-xs font-medium text-zinc-400 uppercase tracking-wide">Purchase Date</label>
            <input
              type="date"
              {...register('purchased_at')}
              className={`w-full rounded-lg bg-zinc-900 border px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-indigo-500 transition-colors [color-scheme:dark] ${errors.purchased_at ? 'border-red-500' : 'border-zinc-700'}`}
            />
            {errors.purchased_at && <p className="text-xs text-red-400">{errors.purchased_at.message}</p>}
          </div>
        </div>
      </div>

      <Input label="Notes" placeholder="Optional notes" {...register('notes')} />

      <div>
        <label className="text-xs font-medium text-zinc-400 uppercase tracking-wide block mb-1">Location</label>
        {gradedLocations.length > 0 ? (
          <Select {...register('location_id')}>
            <option value="">— No location —</option>
            {gradedLocations.map(l => {
              const parent = l.parent_id ? allLocations.find(p => p.id === l.parent_id) : null;
              return (
                <option key={l.id} value={l.id}>{parent ? `${parent.name} › ${l.name}` : l.name}{l.is_card_show ? ' (Card Show)' : ''}</option>
              );
            })}
          </Select>
        ) : (
          <p className="text-xs text-zinc-600 py-1">No graded locations yet. Add them in Settings → Locations.</p>
        )}
      </div>

      <label className="flex items-center gap-3 cursor-pointer select-none">
        <input
          type="checkbox"
          {...register('is_personal_collection')}
          className="w-4 h-4 rounded border-zinc-600 bg-zinc-800 text-indigo-500 focus:ring-indigo-500 focus:ring-offset-0"
        />
        <div>
          <p className="text-sm text-zinc-200">Personal Collection</p>
          <p className="text-xs text-zinc-500">Excluded from listing/sale counts</p>
        </div>
      </label>

      <div className="flex justify-end gap-2 pt-2">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting && <Loader2 size={14} className="animate-spin" />}
          Add Slab
        </Button>
      </div>
    </form>
  );
}
