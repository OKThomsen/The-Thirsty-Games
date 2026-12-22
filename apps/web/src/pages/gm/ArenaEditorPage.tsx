import {
  DEFAULT_HOTSPOT_RADIUS_M,
  DEFAULT_POI_TASK,
  distanceM,
  MIN_ZONE_RADIUS_M,
  ODENSE,
  presetLoot,
  districtIndexAt,
  snapToDistrictLines,
  type ArenaLayout,
  type LatLng,
} from '@thirsty/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type L from 'leaflet';
import { useEffect, useState } from 'react';
import { Circle, CircleMarker, Marker, Polyline, Tooltip } from 'react-leaflet';
import { useNavigate, useParams } from 'react-router';
import { api } from '../../api';
import {
  BaseMap,
  DistrictLayer,
  districtColor,
  FitZone,
  icons,
  MapClick,
  placeColor,
  Zone,
} from '../../components/GameMap';
import type { Arena } from '../../types';
import { ItemListEditor } from './TributeEditor';
import { LootChancesPanel } from '../../components/LootChancesPanel';

type Tool = 'select' | 'bar' | 'poi' | 'zone' | 'cornucopia' | 'cut' | 'name' | 'merge';
type Draft = ArenaLayout & { name: string };

const blank: Draft = {
  name: '',
  zone: { center: ODENSE, radiusM: 1200 },
  cornucopia: ODENSE,
  hotspots: [],
};

const toLatLng = (event: L.LeafletEvent): LatLng => {
  const { lat, lng } = (event.target as L.Marker).getLatLng();
  return { lat, lng };
};

/** Cut points clicked this close (screen pixels) to the zone edge or a cut snap onto it. */
const SNAP_PX = 14;

const TOOL_LABEL: Record<Tool, string> = {
  select: '✋ Select',
  bar: '🍺 Add bars',
  poi: '📸 Add points of interest',
  zone: '⭕ Zone centre',
  cornucopia: '🏛️ Cornucopia',
  cut: '✂️ Cut districts',
  name: '🏷️ Name districts',
  merge: '🔗 Merge districts',
};

const TOOL_HELP: Record<Tool, string> = {
  select:
    'Move around the map without adding anything. Drag pins to move them; click a bar or point of interest to edit it, or a cut to highlight it.',
  bar: 'Click the map to add a bar. Drag pins to move them.',
  poi: 'Click the map to add a point of interest: players take a photo there to unlock its items.',
  zone: 'Click the map to move the centre of the play zone.',
  cornucopia: 'Click the map to place the cornucopia (where the game starts).',
  cut: 'Click points anywhere, then Finish cut. Every area the lines (and the zone edge) enclose becomes a part you can name. Clicks near a line snap onto it; clicking near the first point closes the loop and finishes the cut.',
  name: 'Click inside an enclosed part to name it. Drag names to move them: the part a name sits in gets it.',
  merge:
    'Click a named district, then a part next to it (named or not): all of it becomes the first district.',
};

/** Design an arena: the play zone, the cornucopia and the bars (hotspots). */
export function ArenaEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const existing = useQuery({
    queryKey: ['arena', id],
    queryFn: () => api<Arena>(`/arenas/${id}`),
    enabled: id !== undefined,
  });
  const [draft, setDraft] = useState<Draft | null>(id === undefined ? blank : null);
  const [tool, setTool] = useState<Tool>('select');
  const [dirty, setDirty] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** The cut being drawn, point by point. */
  const [drawing, setDrawing] = useState<LatLng[]>([]);
  /** The district name being edited in the list. */
  const [nameOf, setNameOf] = useState<number | null>(null);
  /** The cut highlighted on the map and in the list. */
  const [cutOf, setCutOf] = useState<number | null>(null);
  /** Merging: the district clicked first, which the next part clicked joins. */
  const [mergeInto, setMergeInto] = useState<number | null>(null);
  const [mergeNote, setMergeNote] = useState<string | null>(null);
  /** The bar whose loot is open in the list. */
  const [lootOf, setLootOf] = useState<number | null>(null);

  useEffect(() => {
    if (existing.data && !draft) {
      const { name, zone, cornucopia, hotspots, loot, districts } = existing.data;
      setDraft({ name, zone, cornucopia, hotspots, loot, districts });
    }
  }, [existing.data, draft]);

  const save = useMutation({
    mutationFn: (body: Draft) =>
      id === undefined
        ? api<Arena>('/arenas', { method: 'POST', body })
        : api<Arena>(`/arenas/${id}`, { method: 'PUT', body }),
    onSuccess: (arena) => {
      setDirty(false);
      void queryClient.invalidateQueries({ queryKey: ['arenas'] });
      queryClient.setQueryData(['arena', String(arena.id)], arena);
      if (id === undefined) void navigate(`/gm/arenas/${arena.id}`, { replace: true });
    },
  });
  const remove = useMutation({
    mutationFn: () => api(`/arenas/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['arenas'] });
      void navigate('/gm/arenas');
    },
  });

  if (!draft) return <main className="page muted">Loading…</main>;

  const update = (change: Partial<Draft>) => {
    setDraft({ ...draft, ...change });
    setDirty(true);
  };
  const updateBar = (index: number, change: Partial<Draft['hotspots'][number]>) =>
    update({ hotspots: draft.hotspots.map((h, i) => (i === index ? { ...h, ...change } : h)) });

  const districts = draft.districts ?? { cuts: [], names: [] };
  const updateDistricts = (change: Partial<typeof districts>) => {
    const next = { ...districts, ...change };
    update({ districts: next.cuts.length === 0 && next.names.length === 0 ? null : next });
  };
  const finishCut = (points = drawing) => {
    if (points.length >= 2) updateDistricts({ cuts: [...districts.cuts, points] });
    setDrawing([]);
  };
  const removeCut = (index: number) => {
    updateDistricts({ cuts: districts.cuts.filter((_, j) => j !== index) });
    setCutOf(null);
  };
  /** Highlights a cut and scrolls its row in the list into view. */
  const highlightCut = (index: number | null) => {
    setCutOf(index);
    if (index === null) return;
    setTimeout(
      () =>
        document
          .getElementById(`cut-${index}`)
          ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }),
      0,
    );
  };
  /** The second click of a merge: the part at `point` (and its whole district) joins `into`. */
  const merge = (into: number, point: LatLng) => {
    const other = districtIndexAt(draft.zone, districts, point);
    if (other === null) {
      setMergeNote('That spot is not inside an enclosed part.');
      return;
    }
    if (other === into) {
      setMergeNote('That part is already in this district – click another one.');
      return;
    }
    const target = districts.names[into]!;
    const joined = {
      ...target,
      also: [
        ...(target.also ?? []),
        ...(other === -1
          ? [point]
          : [districts.names[other]!.at, ...(districts.names[other]!.also ?? [])]),
      ],
    };
    updateDistricts({
      names: districts.names.map((n, j) => (j === into ? joined : n)).filter((_, j) => j !== other),
    });
    setMergeInto(null);
    setMergeNote(
      other === -1
        ? `The part joined ${target.name}.`
        : `${districts.names[other]!.name} joined ${target.name}.`,
    );
  };
  const pickTool = (t: Tool) => {
    if (tool === 'cut' && t !== 'cut') setDrawing([]);
    setMergeInto(null);
    setMergeNote(null);
    setTool(t);
  };

  /** Opens a place's settings in the list and scrolls to it. */
  const select = (index: number) => {
    setLootOf(index);
    // After the panel has opened.
    setTimeout(
      () =>
        document
          .getElementById(`place-${index}`)
          ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }),
      0,
    );
  };

  const onMapClick = (point: LatLng, metresPerPixel: number) => {
    // The hand: clicking the map itself only clears a highlighted cut.
    if (tool === 'select') {
      setCutOf(null);
      return;
    }
    if (tool === 'cut') {
      const snapM = SNAP_PX * metresPerPixel;
      // Near the first point: the loop is closed and the cut finished.
      if (drawing.length >= 3 && distanceM(point, drawing[0]!) <= snapM) {
        finishCut([...drawing, drawing[0]!]);
        return;
      }
      // Near the zone edge or another cut: onto it, so the cut visibly meets it.
      setDrawing([...drawing, snapToDistrictLines(draft.zone, districts, point, snapM)]);
      return;
    }
    if (tool === 'merge') {
      if (mergeInto !== null) {
        merge(mergeInto, point);
        return;
      }
      const index = districtIndexAt(draft.zone, districts, point);
      if (index === null || index === -1) {
        setMergeNote(
          index === null
            ? 'That spot is not inside an enclosed part.'
            : 'That part has no name yet – click a named district first.',
        );
        return;
      }
      setMergeInto(index);
      setMergeNote(null);
      return;
    }
    if (tool === 'name') {
      updateDistricts({
        names: [...districts.names, { name: `District ${districts.names.length + 1}`, at: point }],
      });
      setNameOf(districts.names.length);
      return;
    }
    if (tool === 'bar' || tool === 'poi') {
      const same = draft.hotspots.filter((h) => (h.kind ?? 'bar') === tool).length;
      update({
        hotspots: [
          ...draft.hotspots,
          tool === 'bar'
            ? {
                name: `Bar ${same + 1}`,
                position: point,
                radiusM: DEFAULT_HOTSPOT_RADIUS_M,
              }
            : {
                kind: 'poi',
                name: `Point of interest ${same + 1}`,
                task: DEFAULT_POI_TASK,
                position: point,
                radiusM: DEFAULT_HOTSPOT_RADIUS_M,
              },
        ],
      });
    } else if (tool === 'zone') {
      update({ zone: { ...draft.zone, center: point } });
    } else {
      update({ cornucopia: point });
    }
  };

  return (
    <main className="editor">
      <aside className="editor-side">
        <input
          className="title-input"
          placeholder="Arena name, e.g. Odense centrum"
          value={draft.name}
          onChange={(e) => update({ name: e.target.value })}
        />
        <div className="tools">
          {(['select', 'bar', 'poi', 'zone', 'cornucopia', 'cut', 'name', 'merge'] as const).map(
            (t) => (
              <button key={t} className={tool === t ? 'primary' : ''} onClick={() => pickTool(t)}>
                {TOOL_LABEL[t]}
              </button>
            ),
          )}
        </div>
        <p className="muted small">{TOOL_HELP[tool]}</p>
        {tool === 'merge' && (
          <p className="small">
            {mergeInto !== null
              ? `Now click the part that should join ${districts.names[mergeInto]?.name ?? ''}.`
              : (mergeNote ?? 'Click the district to merge into.')}
            {mergeInto !== null && (
              <button className="ghost small" onClick={() => setMergeInto(null)}>
                Cancel
              </button>
            )}
          </p>
        )}
        {tool === 'cut' && (
          <div className="row">
            <button
              className="primary small"
              disabled={drawing.length < 2}
              onClick={() => finishCut()}
            >
              ✓ Finish cut ({drawing.length} points)
            </button>
            <button
              className="small"
              disabled={drawing.length === 0}
              onClick={() => setDrawing(drawing.slice(0, -1))}
            >
              ↶ Undo point
            </button>
            <button
              className="ghost small"
              disabled={drawing.length === 0}
              onClick={() => setDrawing([])}
            >
              Cancel
            </button>
          </div>
        )}
        <details
          className="loot-details"
          open={
            tool === 'cut' || tool === 'name' || tool === 'merge' || cutOf !== null || undefined
          }
        >
          <summary>
            🗺️ Districts ({districts.names.length} named, {districts.cuts.length} cuts)
          </summary>
          <p className="muted small">
            Draw lines to enclose parts of the map and name them (Midtbyen, Eventyrhaven…); merge
            neighbouring parts into one district. Photos and videos are tagged with the district
            they were taken in.
          </p>
          <ul className="bar-list">
            {districts.names.map((n, i) => (
              <li key={i} className={nameOf === i ? 'selected' : ''}>
                <input
                  type="color"
                  className="district-swatch"
                  title="District colour"
                  value={districtColor(i, districts)}
                  onChange={(e) =>
                    updateDistricts({
                      names: districts.names.map((x, j) =>
                        j === i ? { ...x, color: e.target.value } : x,
                      ),
                    })
                  }
                />
                <input
                  value={n.name}
                  maxLength={60}
                  autoFocus={nameOf === i}
                  onFocus={() => setNameOf(i)}
                  onChange={(e) =>
                    updateDistricts({
                      names: districts.names.map((x, j) =>
                        j === i ? { ...x, name: e.target.value } : x,
                      ),
                    })
                  }
                />
                {(n.also?.length ?? 0) > 0 && (
                  <button
                    className="ghost small"
                    title="Undo the merges: the joined parts lose this name"
                    onClick={() =>
                      updateDistricts({
                        names: districts.names.map((x, j) =>
                          j === i ? { name: x.name, at: x.at } : x,
                        ),
                      })
                    }
                  >
                    🔗 +{n.also!.length} ↺
                  </button>
                )}
                <button
                  className="ghost"
                  title="Remove name"
                  onClick={() => {
                    updateDistricts({ names: districts.names.filter((_, j) => j !== i) });
                    setMergeInto(null);
                  }}
                >
                  ✕
                </button>
              </li>
            ))}
            {districts.cuts.map((c, i) => (
              <li key={`cut-${i}`} id={`cut-${i}`} className={cutOf === i ? 'selected' : ''}>
                <button
                  className="ghost small"
                  title="Highlight this cut on the map"
                  onClick={() => highlightCut(cutOf === i ? null : i)}
                >
                  ✂️ Cut {i + 1} ({c.length} points)
                </button>
                <button className="ghost" title="Remove cut" onClick={() => removeCut(i)}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </details>
        <label>
          Zone radius: {Math.round(draft.zone.radiusM)} m
          <input
            type="range"
            min={MIN_ZONE_RADIUS_M * 4}
            max={5000}
            step={50}
            value={draft.zone.radiusM}
            onChange={(e) => update({ zone: { ...draft.zone, radiusM: Number(e.target.value) } })}
          />
        </label>
        <details className="loot-details">
          <summary>🎲 Item chances for random loot</summary>
          <p className="muted small">
            How likely each item is when a 🎲 random item is rolled, for bars and points of interest
            separately. Games copy these and can change them while running.
          </p>
          <LootChancesPanel value={draft.loot} onChange={(loot) => update({ loot })} />
        </details>
        <h3>
          Bars ({draft.hotspots.filter((h) => h.kind !== 'poi').length}) and points of interest (
          {draft.hotspots.filter((h) => h.kind === 'poi').length})
        </h3>
        <p className="muted small">
          🎒 sets the loot each bar starts a game with. 🎲 Random items are rolled when the game
          starts.
        </p>
        <ul className="bar-list">
          {draft.hotspots.map((h, i) => (
            <li key={i} id={`place-${i}`} className={lootOf === i ? 'selected' : ''}>
              <input
                value={h.name}
                title={h.kind === 'poi' ? 'Point of interest' : 'Bar'}
                className={h.kind === 'poi' ? 'poi-name' : ''}
                onChange={(e) => updateBar(i, { name: e.target.value })}
              />
              <input
                type="number"
                min={5}
                max={500}
                value={h.radiusM}
                title="Check-in radius in metres"
                onChange={(e) => updateBar(i, { radiusM: Number(e.target.value) })}
              />
              <span className="muted small">m</span>
              <button
                className={lootOf === i ? 'primary small' : 'small'}
                title="Loot at the start of a game"
                onClick={() => setLootOf(lootOf === i ? null : i)}
              >
                🎒 {presetLoot(h.stock).length}
              </button>
              <button
                className="ghost"
                title="Remove bar"
                onClick={() => {
                  update({ hotspots: draft.hotspots.filter((_, j) => j !== i) });
                  setLootOf(null);
                }}
              >
                ✕
              </button>
              {lootOf === i && (
                <div className="bar-loot">
                  {h.kind === 'poi' && (
                    <label className="stack small">
                      📸 Photo task
                      <input
                        value={h.task ?? ''}
                        maxLength={200}
                        placeholder={DEFAULT_POI_TASK}
                        onChange={(e) => updateBar(i, { task: e.target.value })}
                      />
                    </label>
                  )}
                  <ItemListEditor
                    allowRandom
                    items={presetLoot(h.stock)}
                    onChange={(stock) => updateBar(i, { stock })}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
        <div className="row">
          <button
            className="primary"
            disabled={!draft.name.trim() || save.isPending || (!dirty && id !== undefined)}
            onClick={() => save.mutate({ ...draft, name: draft.name.trim() })}
          >
            {save.isPending ? 'Saving…' : dirty || id === undefined ? 'Save arena' : 'Saved'}
          </button>
          {id !== undefined &&
            (confirmDelete ? (
              <>
                <button className="danger" onClick={() => remove.mutate()}>
                  Delete for good
                </button>
                <button onClick={() => setConfirmDelete(false)}>Cancel</button>
              </>
            ) : (
              <button className="ghost" onClick={() => setConfirmDelete(true)}>
                Delete arena
              </button>
            ))}
        </div>
        {save.isError && <p className="error">Saving failed. Check that every bar has a name.</p>}
        <p className="muted small">Editing an arena doesn't change games already made from it.</p>
      </aside>
      <div className={`editor-map-wrap ${tool === 'select' ? '' : 'adding'}`}>
        <BaseMap className="map editor-map" tiles="streets">
          <FitZone zone={id === undefined ? undefined : draft.zone} />
          <MapClick onClick={onMapClick} />
          <Zone zone={draft.zone} />
          <DistrictLayer
            area={draft.zone}
            districts={districts}
            onSelectName={setNameOf}
            highlight={mergeInto ?? undefined}
            onMoveName={(i, at) =>
              updateDistricts({
                names: districts.names.map((x, j) => (j === i ? { ...x, at } : x)),
              })
            }
          />
          {districts.cuts.map((c, i) => (
            <Polyline
              key={i}
              positions={c}
              interactive={false}
              pathOptions={
                cutOf === i
                  ? { color: '#d9a62e', weight: 4, opacity: 1, dashArray: undefined }
                  : { color: '#fff', weight: 1, opacity: 0.5, dashArray: '2 4' }
              }
            />
          ))}
          {cutOf !== null &&
            districts.cuts[cutOf]?.map((p, i) => (
              <CircleMarker
                key={`cut-point-${i}`}
                center={p}
                radius={3}
                interactive={false}
                pathOptions={{ color: '#d9a62e', fillOpacity: 1 }}
              />
            ))}
          {/* With the hand, a wide invisible line over each cut makes it easy to click. */}
          {tool === 'select' &&
            districts.cuts.map((c, i) => (
              <Polyline
                key={`hit-${i}`}
                positions={c}
                pathOptions={{ opacity: 0, weight: 14, bubblingMouseEvents: false }}
                eventHandlers={{ click: () => highlightCut(cutOf === i ? null : i) }}
              >
                <Tooltip sticky>Cut {i + 1}</Tooltip>
              </Polyline>
            ))}
          {drawing.length > 0 && (
            <>
              <Polyline
                positions={drawing}
                interactive={false}
                pathOptions={{ color: '#d9a62e', weight: 3, dashArray: '6 4' }}
              />
              {drawing.map((p, i) => (
                <CircleMarker
                  key={i}
                  center={p}
                  radius={4}
                  interactive={false}
                  pathOptions={{ color: '#d9a62e', fillOpacity: 1 }}
                />
              ))}
            </>
          )}
          <Marker
            position={draft.cornucopia}
            icon={icons.cornucopia}
            draggable
            eventHandlers={{ dragend: (e) => update({ cornucopia: toLatLng(e) }) }}
          >
            <Tooltip direction="top" offset={[0, -14]}>
              Cornucopia
            </Tooltip>
          </Marker>
          {draft.hotspots.map((h, i) => (
            <span key={i}>
              <Circle
                center={h.position}
                radius={h.radiusM}
                pathOptions={{
                  color: placeColor(h.kind),
                  weight: lootOf === i ? 3 : 1,
                  fillOpacity: lootOf === i ? 0.25 : 0.12,
                }}
                eventHandlers={{
                  // In the other tools a click here adds something, so only the hand selects.
                  click: () => tool === 'select' && select(i),
                }}
              />
              <Marker
                position={h.position}
                icon={h.kind === 'poi' ? icons.poi : icons.bar}
                draggable
                eventHandlers={{
                  click: () => select(i),
                  dragend: (e) => updateBar(i, { position: toLatLng(e) }),
                }}
              >
                <Tooltip direction="top" offset={[0, -12]} permanent>
                  {h.name}
                </Tooltip>
              </Marker>
            </span>
          ))}
        </BaseMap>
      </div>
    </main>
  );
}
