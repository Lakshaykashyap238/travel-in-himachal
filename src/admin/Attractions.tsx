
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { friendlyError, photoUrl, supabase } from './lib/supabase';
import type { AttractionCategory, AttractionRow, DestinationRow } from './lib/types';
import { PhotoPicker } from './PhotoPicker';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Modal,
  Spinner,
  Toggle,
  inputClass,
  useToast,
} from './ui';

type AttractionDraft = {
  destination_id: string;
  name: string;
  slug: string;
  category: AttractionCategory;
  summary: string;
  description: string;
  image_path: string | null;
  latitude: string;
  longitude: string;
  best_time: string;
  visit_duration: string;
  tags: string;
  is_active: boolean;
  sort_order: string;
};

const CATEGORIES: { value: AttractionCategory; label: string }[] = [
  { value: 'viewpoint', label: 'Viewpoint' },
  { value: 'temple', label: 'Temple / Church' },
  { value: 'waterfall', label: 'Waterfall' },
  { value: 'lake', label: 'Lake' },
  { value: 'trek', label: 'Trek / Trail' },
  { value: 'monastery', label: 'Monastery' },
  { value: 'heritage', label: 'Heritage' },
  { value: 'adventure', label: 'Adventure' },
  { value: 'wildlife', label: 'Wildlife' },
  { value: 'town', label: 'Town' },
  { value: 'other', label: 'Other' },
];

const EMPTY: AttractionDraft = {
  destination_id: '',
  name: '',
  slug: '',
  category: 'other',
  summary: '',
  description: '',
  image_path: null,
  latitude: '',
  longitude: '',
  best_time: '',
  visit_duration: '',
  tags: '',
  is_active: true,
  sort_order: '100',
};

function makeSlug(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function toDraft(row: AttractionRow): AttractionDraft {
  return {
    destination_id: row.destination_id,
    name: row.name,
    slug: row.slug,
    category: row.category,
    summary: row.summary ?? '',
    description: row.description ?? '',
    image_path: row.image_path,
    latitude: row.latitude == null ? '' : String(row.latitude),
    longitude: row.longitude == null ? '' : String(row.longitude),
    best_time: row.best_time ?? '',
    visit_duration: row.visit_duration ?? '',
    tags: row.tags.join(', '),
    is_active: row.is_active,
    sort_order: String(row.sort_order),
  };
}

export function AttractionsPage() {
  const toast = useToast();

  const [rows, setRows] = useState<AttractionRow[]>([]);
  const [destinations, setDestinations] = useState<DestinationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<AttractionRow | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<AttractionDraft>(EMPTY);
  const [filterDestination, setFilterDestination] = useState('all');
  const [filterCategory, setFilterCategory] = useState('all');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);

    const [placesResult, destinationsResult] = await Promise.all([
      supabase
        .from('destination_places')
        .select('*')
        .order('sort_order')
        .order('name'),

      supabase
        .from('destinations')
        .select('*')
        .order('sort_order')
        .order('name'),
    ]);

    if (placesResult.error) {
      toast(friendlyError(placesResult.error), 'error');
    } else {
      setRows((placesResult.data ?? []) as AttractionRow[]);
    }

    if (destinationsResult.error) {
      toast(friendlyError(destinationsResult.error), 'error');
    } else {
      setDestinations((destinationsResult.data ?? []) as DestinationRow[]);
    }

    setLoading(false);
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  function startAdd() {
    setEditing(null);

    setDraft({
      ...EMPTY,
      destination_id:
        destinations.find((destination) => destination.is_active)?.id ??
        destinations[0]?.id ??
        '',
    });

    setOpen(true);
  }

  function startEdit(row: AttractionRow) {
    setEditing(row);
    setDraft(toDraft(row));
    setOpen(true);
  }

  function closeForm() {
    if (saving) return;
    setOpen(false);
    setEditing(null);
  }

  function update<K extends keyof AttractionDraft>(
    key: K,
    value: AttractionDraft[K],
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function updateName(value: string) {
    setDraft((current) => ({
      ...current,
      name: value,
      slug: editing ? current.slug : makeSlug(value),
    }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!draft.destination_id) {
      toast('Please select a destination.', 'error');
      return;
    }

    const name = draft.name.trim();
    const slug = makeSlug(draft.slug);

    if (name.length < 2 || name.length > 120) {
      toast('Name must contain 2 to 120 characters.', 'error');
      return;
    }

    if (!slug) {
      toast('Please enter a valid URL slug.', 'error');
      return;
    }

    const hasLatitude = draft.latitude.trim() !== '';
    const hasLongitude = draft.longitude.trim() !== '';

    if (hasLatitude !== hasLongitude) {
      toast('Enter both latitude and longitude, or leave both empty.', 'error');
      return;
    }

    const latitude = hasLatitude ? Number(draft.latitude) : null;
    const longitude = hasLongitude ? Number(draft.longitude) : null;

    if (
      (latitude !== null &&
        (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) ||
      (longitude !== null &&
        (!Number.isFinite(longitude) || longitude < -180 || longitude > 180))
    ) {
      toast('Please enter valid coordinates.', 'error');
      return;
    }

    const sortOrder = Number(draft.sort_order);

    if (!Number.isInteger(sortOrder)) {
      toast('Sort order must be a whole number.', 'error');
      return;
    }

    const payload = {
      destination_id: draft.destination_id,
      name,
      slug,
      category: draft.category,
      summary: draft.summary.trim() || null,
      description: draft.description.trim() || null,
      image_path: draft.image_path,
      latitude,
      longitude,
      best_time: draft.best_time.trim() || null,
      visit_duration: draft.visit_duration.trim() || null,
      tags: [
        ...new Set(
          draft.tags
            .split(',')
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      ],
      is_active: draft.is_active,
      sort_order: sortOrder,
    };

    setSaving(true);

    const result = editing
      ? await supabase
          .from('destination_places')
          .update(payload)
          .eq('id', editing.id)
      : await supabase.from('destination_places').insert(payload);

    setSaving(false);

    if (result.error) {
      toast(friendlyError(result.error), 'error');
      return;
    }

    toast(
      editing
        ? 'Attraction updated successfully.'
        : 'Attraction added successfully.',
    );

    setOpen(false);
    setEditing(null);

    await load();
  }

  async function remove(row: AttractionRow) {
    const confirmed = window.confirm(
      `Delete "${row.name}" permanently? This action cannot be undone.`,
    );

    if (!confirmed) return;

    const { error } = await supabase
      .from('destination_places')
      .delete()
      .eq('id', row.id);

    if (error) {
      toast(friendlyError(error), 'error');
      return;
    }

    toast('Attraction deleted.');
    await load();
  }

  const filtered = rows.filter((row) => {
    const matchesDestination =
      filterDestination === 'all' ||
      row.destination_id === filterDestination;

    const matchesCategory =
      filterCategory === 'all' || row.category === filterCategory;

    const query = search.trim().toLowerCase();

    const destinationName =
      destinations.find(
        (destination) => destination.id === row.destination_id,
      )?.name ?? '';

    const matchesSearch =
      !query ||
      row.name.toLowerCase().includes(query) ||
      destinationName.toLowerCase().includes(query) ||
      row.tags.some((tag) => tag.toLowerCase().includes(query));

    return matchesDestination && matchesCategory && matchesSearch;
  });

  const activeCount = rows.filter((row) => row.is_active).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-ink">Attractions</h1>

          <p className="mt-1 text-sm text-slate-600">
            Manage individual tourist places, photos and location details for Smart Search.
          </p>

          <p className="mt-2 text-xs text-slate-500">
            {rows.length} total attractions · {activeCount} active
          </p>
        </div>

        <Button onClick={startAdd} disabled={destinations.length === 0}>
          + Add attraction
        </Button>
      </div>

      {destinations.length === 0 && !loading && (
        <Card className="p-4">
          <p className="text-sm text-amber-800">
            Add a destination first before creating attractions.
          </p>
        </Card>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <input
          className={inputClass}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search attractions..."
          aria-label="Search attractions"
        />

        <select
          className={inputClass}
          value={filterDestination}
          onChange={(event) => setFilterDestination(event.target.value)}
          aria-label="Filter by destination"
        >
          <option value="all">All destinations</option>

          {destinations.map((destination) => (
            <option key={destination.id} value={destination.id}>
              {destination.name}
            </option>
          ))}
        </select>

        <select
          className={inputClass}
          value={filterCategory}
          onChange={(event) => setFilterCategory(event.target.value)}
          aria-label="Filter by category"
        >
          <option value="all">All categories</option>

          {CATEGORIES.map((category) => (
            <option key={category.value} value={category.value}>
              {category.label}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Spinner className="h-8 w-8 text-brand" />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={rows.length ? 'No matching attractions' : 'No attractions found'}
        >
          {rows.length
            ? 'Try changing your search or filters.'
            : 'Add your first attraction to get started.'}
        </EmptyState>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((row) => {
            const destination = destinations.find(
              (item) => item.id === row.destination_id,
            );

            const image = photoUrl(row.image_path);

            return (
              <Card key={row.id} className="overflow-hidden">
                <div className="aspect-[16/9] bg-slate-100">
                  {image ? (
                    <img
                      src={image}
                      alt={row.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="grid h-full place-items-center text-sm text-slate-400">
                      No photo uploaded
                    </div>
                  )}
                </div>

                <div className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate font-bold text-ink">
                        {row.name}
                      </h3>

                      <p className="text-sm text-slate-500">
                        {destination?.name ?? 'Unknown destination'}
                      </p>
                    </div>

                    <Badge
                      className={
                        row.is_active
                          ? 'bg-green-50 text-green-800 ring-green-200'
                          : 'bg-slate-100 text-slate-600 ring-slate-200'
                      }
                    >
                      {row.is_active ? 'Active' : 'Hidden'}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Badge className="bg-slate-100 text-slate-700 ring-slate-200">
                      {CATEGORIES.find(
                        (item) => item.value === row.category,
                      )?.label ?? row.category}
                    </Badge>

                    {row.latitude !== null && row.longitude !== null && (
                      <Badge className="bg-blue-50 text-blue-800 ring-blue-200">
                        Coordinates added
                      </Badge>
                    )}
                  </div>

                  {row.summary && (
                    <p className="line-clamp-2 text-sm text-slate-600">
                      {row.summary}
                    </p>
                  )}

                  <div className="flex gap-2 border-t border-slate-100 pt-3">
                    <Button
                      variant="secondary"
                      className="flex-1"
                      onClick={() => startEdit(row)}
                    >
                      Edit
                    </Button>

                    <Button
                      variant="danger"
                      className="flex-1"
                      onClick={() => void remove(row)}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={open}
        onClose={closeForm}
        title={editing ? 'Edit attraction' : 'Add attraction'}
        wide
      >
        <form onSubmit={(event) => void save(event)} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Destination">
              {(id) => (
                <select
                  id={id}
                  className={inputClass}
                  value={draft.destination_id}
                  onChange={(event) =>
                    update('destination_id', event.target.value)
                  }
                  required
                >
                  <option value="">Select destination</option>

                  {destinations.map((destination) => (
                    <option key={destination.id} value={destination.id}>
                      {destination.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>

            <Field label="Attraction name">
              {(id) => (
                <input
                  id={id}
                  className={inputClass}
                  value={draft.name}
                  onChange={(event) => updateName(event.target.value)}
                  minLength={2}
                  maxLength={120}
                  required
                  placeholder="e.g. Jakhoo Temple"
                />
              )}
            </Field>

            <Field
              label="URL slug"
              hint="Used internally for search-friendly identification."
            >
              {(id) => (
                <input
                  id={id}
                  className={inputClass}
                  value={draft.slug}
                  onChange={(event) => update('slug', event.target.value)}
                  required
                  placeholder="jakhoo-temple"
                />
              )}
            </Field>

            <Field label="Category">
              {(id) => (
                <select
                  id={id}
                  className={inputClass}
                  value={draft.category}
                  onChange={(event) =>
                    update('category', event.target.value as AttractionCategory)
                  }
                >
                  {CATEGORIES.map((category) => (
                    <option key={category.value} value={category.value}>
                      {category.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>

          <Field
            label="Short summary"
            hint="A brief description shown in search results."
          >
            {(id) => (
              <textarea
                id={id}
                className={inputClass}
                rows={2}
                maxLength={300}
                value={draft.summary}
                onChange={(event) => update('summary', event.target.value)}
                placeholder="A famous hilltop temple offering panoramic views..."
              />
            )}
          </Field>

          <Field label="Full description">
            {(id) => (
              <textarea
                id={id}
                className={inputClass}
                rows={4}
                value={draft.description}
                onChange={(event) => update('description', event.target.value)}
                placeholder="Add useful visitor information..."
              />
            )}
          </Field>

          <div>
            <p className="mb-2 text-sm font-semibold text-slate-700">
              Attraction photo
            </p>

            <PhotoPicker
              value={draft.image_path}
              folder="attractions"
              onChange={(path) => update('image_path', path)}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Latitude"
              hint="Optional. Required together with longitude."
            >
              {(id) => (
                <input
                  id={id}
                  className={inputClass}
                  type="number"
                  step="any"
                  min="-90"
                  max="90"
                  value={draft.latitude}
                  onChange={(event) => update('latitude', event.target.value)}
                  placeholder="e.g. 31.1048"
                />
              )}
            </Field>

            <Field label="Longitude">
              {(id) => (
                <input
                  id={id}
                  className={inputClass}
                  type="number"
                  step="any"
                  min="-180"
                  max="180"
                  value={draft.longitude}
                  onChange={(event) => update('longitude', event.target.value)}
                  placeholder="e.g. 77.1734"
                />
              )}
            </Field>

            <Field label="Best time to visit">
              {(id) => (
                <input
                  id={id}
                  className={inputClass}
                  value={draft.best_time}
                  onChange={(event) => update('best_time', event.target.value)}
                  placeholder="e.g. March to June"
                />
              )}
            </Field>

            <Field label="Visit duration">
              {(id) => (
                <input
                  id={id}
                  className={inputClass}
                  value={draft.visit_duration}
                  onChange={(event) =>
                    update('visit_duration', event.target.value)
                  }
                  placeholder="e.g. 1–2 hours"
                />
              )}
            </Field>

            <Field label="Tags" hint="Separate tags with commas.">
              {(id) => (
                <input
                  id={id}
                  className={inputClass}
                  value={draft.tags}
                  onChange={(event) => update('tags', event.target.value)}
                  placeholder="family, photography, nature"
                />
              )}
            </Field>

            <Field label="Display order" hint="Smaller numbers appear first.">
              {(id) => (
                <input
                  id={id}
                  className={inputClass}
                  type="number"
                  step="1"
                  value={draft.sort_order}
                  onChange={(event) => update('sort_order', event.target.value)}
                />
              )}
            </Field>
          </div>

          <div className="rounded-xl bg-slate-50 p-4">
            <Toggle
              checked={draft.is_active}
              onChange={(value) => update('is_active', value)}
              label="Show this attraction in public search"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
            <Button type="button" variant="secondary" onClick={closeForm}>
              Cancel
            </Button>

            <Button type="submit" busy={saving}>
              {editing ? 'Save changes' : 'Add attraction'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
