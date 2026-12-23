import type { Circle as ZoneCircle, LatLng } from '@thirsty/core';
import {
  BAR_PHOTO_TASK,
  districtShapes,
  intervalText,
  ODENSE,
  type Districts,
  type Hazard,
  type PlaceKind,
} from '@thirsty/core';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Circle,
  MapContainer,
  Marker,
  Polygon,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import type { Position } from '../types';
import { itemIcon, itemName, placeIcon, timeAgo } from '../format';

/**
 * Esri's Dark Gray Canvas base (no API key): streets, buildings, parks and water, with no shops,
 * businesses or other points of interest, so the arena's own places and districts stand out.
 * Already dark: no CSS filter. Native tiles stop at zoom 16; closer zooms enlarge them.
 */
const TILES =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
const ATTRIBUTION =
  'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors';

/**
 * OpenStreetMap's own tiles (free, no API key) with shops, bars and street names: for designing
 * arenas, where finding the bars matters. Darkened with CSS (.street-tiles).
 */
const STREET_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const STREET_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export function BaseMap({
  children,
  center = ODENSE,
  zoom = 15,
  className = 'map',
  tiles = 'grey',
}: {
  children?: ReactNode;
  center?: LatLng;
  zoom?: number;
  className?: string;
  /** grey: the game map, without shops or businesses; streets: everything, for the arena editor. */
  tiles?: 'grey' | 'streets';
}) {
  return (
    <MapContainer center={center} zoom={zoom} className={className} zoomControl>
      {tiles === 'streets' ? (
        <TileLayer
          url={STREET_TILES}
          attribution={STREET_ATTRIBUTION}
          className="street-tiles"
          maxZoom={19}
        />
      ) : (
        <TileLayer url={TILES} attribution={ATTRIBUTION} maxNativeZoom={16} maxZoom={19} />
      )}
      {children}
    </MapContainer>
  );
}

/** Zooms the map to the zone the first time it's known (and when `key` changes). */
export function FitZone({
  zone,
  snug = false,
}: {
  zone: ZoneCircle | undefined;
  /** Fill the map with the zone exactly, instead of at the nearest whole zoom step. */
  snug?: boolean;
}) {
  const map = useMap();
  const done = useRef(false);
  useEffect(() => {
    if (!zone || done.current) return;
    done.current = true;
    if (snug) map.options.zoomSnap = 0;
    map.fitBounds(L.latLng(zone.center).toBounds(zone.radiusM * 2), { padding: [20, 20] });
  }, [map, zone, snug]);
  return null;
}

/** Zoom when jumping to a spot: the streets around it. Someone zoomed in closer stays there. */
const SPOT_ZOOM = 16;

/** Moves the map to `spot` each time `times` goes up (the player's "where am I"). */
export function CenterOn({ spot, times }: { spot: LatLng | null; times: number }) {
  const map = useMap();
  const done = useRef(times);
  useEffect(() => {
    if (!spot || times === done.current) return;
    done.current = times;
    map.flyTo(spot, Math.max(map.getZoom(), SPOT_ZOOM), { duration: 0.6 });
  }, [map, spot, times]);
  return null;
}

/**
 * Keeps the whole zone in view, zooming smoothly (not in steps) as it closes in: for /live.
 */
export function FollowZone({
  zone,
  next,
  recenter = 0,
  insetLeft = 0,
}: {
  zone: ZoneCircle | undefined;
  /** The zone it's shrinking to, kept in view too: it may stick out over the current one. */
  next?: ZoneCircle;
  /** Bump it to fit the zone again (after someone panned or zoomed the map). */
  recenter?: number;
  /** Pixels on the left covered by a panel: the zone is fitted beside it. */
  insetLeft?: number;
}) {
  const map = useMap();
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!zone) return;
    const key = `${zone.center.lat},${zone.center.lng},${Math.round(zone.radiusM)},${next?.center.lat},${next?.center.lng},${next?.radiusM},${recenter}`;
    if (key === last.current) return;
    const first = last.current === null;
    last.current = key;
    map.options.zoomSnap = 0;
    const bounds = L.latLng(zone.center).toBounds(zone.radiusM * 2);
    if (next) bounds.extend(L.latLng(next.center).toBounds(next.radiusM * 2));
    map.fitBounds(bounds, {
      paddingTopLeft: [24 + insetLeft, 24],
      paddingBottomRight: [24, 24],
      animate: !first,
      duration: 0.9,
    });
  }, [map, zone, next, recenter, insetLeft]);
  return null;
}

/** Clicks on the map: the point, and how many metres one screen pixel is there (for snapping). */
export function MapClick({
  onClick,
}: {
  onClick: (point: LatLng, metresPerPixel: number) => void;
}) {
  const map = useMapEvents({
    click: (event) => {
      const { lat, lng } = event.latlng;
      const metresPerPixel = (156_543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** map.getZoom();
      onClick({ lat, lng }, metresPerPixel);
    },
  });
  return null;
}

const icon = (className: string, html: string, size = 30) =>
  L.divIcon({
    className: `pin ${className}`,
    html,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const times = (icon: string, n: number) => (n === 0 ? '' : ` ${icon}${n > 1 ? n : ''}`);

/**
 * "📦 +3 💣 📹" above a place: how many items lie there, and (gamemaster) the mines and spycams
 * planted there.
 */
const stockBadge = (count: number | boolean | null, mines: number, cams: number) =>
  L.divIcon({
    className: `stock-badge${count === 0 || count === false ? ' empty' : ''}`,
    // A player near a bar learns only whether anything lies there (true/false), not how much.
    html: `<span>${count === null ? '' : typeof count === 'boolean' ? '📦' : `📦 +${count}`}${times('💣', mines)}${times('📹', cams)}</span>`,
    iconSize: [110, 20],
    iconAnchor: [55, 38],
  });

/** "✈ 4:12" under a place an airstrike is heading for. */
const strikeLabel = (text: string) =>
  L.divIcon({
    className: 'strike-label',
    html: `<span>✈ ${text}</span>`,
    iconSize: [80, 20],
    iconAnchor: [40, -18],
  });

/** "☣ 1:43" (or "☣ clears 1:43"), under the spot (a district's name is written on it). */
const hazardLabel = (text: string) =>
  L.divIcon({
    className: 'strike-label hazard-label',
    html: `<span>☣ ${text}</span>`,
    iconSize: [110, 24],
    iconAnchor: [55, -10],
  });

/** Re-renders every second while `active`: for countdowns. */
export function useNow(active = true) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** "4:12" */
export const clock = (ms: number) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

/** Places an airstrike is heading for: a pulsing red ring and a countdown. */
export function AirstrikeTargets({
  strikes,
  hotspots,
}: {
  strikes: { hotspotId: number; landsAt: string | null }[];
  hotspots: { id: number; lat: number; lng: number; radiusM: number }[];
}) {
  const now = useNow(strikes.length > 0);
  return (
    <>
      {strikes.map((s, i) => {
        const h = hotspots.find((x) => x.id === s.hotspotId);
        if (!h || !s.landsAt) return null;
        return (
          <span key={`${s.hotspotId}-${i}`}>
            <Circle
              center={h}
              radius={h.radiusM}
              interactive={false}
              pathOptions={{
                color: '#ff3b30',
                weight: 3,
                dashArray: '6 6',
                fillOpacity: 0.18,
                className: 'airstrike-zone',
              }}
            />
            <Marker
              position={h}
              icon={strikeLabel(clock(Date.parse(s.landsAt) - now))}
              interactive={false}
            />
          </span>
        );
      })}
    </>
  );
}

type TributeState = 'alive' | 'dead' | 'stale' | 'me';
type SeenBy = 'tracker' | 'spycam' | null;

const tributeClass = (state: TributeState, avatar: string | null, seenBy: SeenBy) =>
  `pin pin-tribute pin-${state}${avatar ? ' pin-avatar' : ''}${seenBy === 'tracker' ? ' pin-tracked' : seenBy === 'spycam' ? ' pin-spotted' : ''}`;

const tributeFace = (name: string, avatar: string | null) =>
  avatar
    ? `<span><img src="${escapeHtml(avatar)}" alt=""></span>`
    : `<span>${escapeHtml(name.slice(0, 2).toUpperCase())}</span>`;

export const icons = {
  bar: icon('pin-bar', '🍺'),
  poi: icon('pin-poi', '📸'),
  ruin: icon('pin-ruin', '🏚️'),
  airdrop: icon('pin-airdrop', '📦', 36),
  falling: icon('pin-airdrop falling', '🪂', 36),
  cache: icon('pin-cache', '🎒', 26),
  cornucopia: icon('pin-cornucopia', '🏛️', 36),
  /** A circle with the tribute's profile picture, or their initials without one. */
  tribute: (
    name: string,
    state: TributeState,
    avatar: string | null = null,
    seenBy: SeenBy = null,
  ) =>
    L.divIcon({
      className: tributeClass(state, avatar, seenBy),
      html: tributeFace(name, avatar),
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    }),
  /** A tribute's real spot when their picture sits in a group box above. */
  tributeDot: (state: TributeState, seenBy: SeenBy = null) =>
    L.divIcon({
      className: `${tributeClass(state, null, seenBy)} pin-dot`,
      html: '<span></span>',
      iconSize: [12, 12],
      iconAnchor: [6, 6],
    }),
};

/** Colours of the districts, in the order their names were added. */
export const DISTRICT_COLORS = [
  '#3fae5a',
  '#e8d9a0',
  '#a36aa0',
  '#8fd3e8',
  '#e08a4a',
  '#5f86d6',
  '#d4d45a',
  '#d65f7a',
];
/** A district's colour: the one the gamemaster picked, else from the palette by its place. */
export const districtColor = (index: number, districts?: Districts | null) =>
  index < 0
    ? '#888'
    : (districts?.names[index]?.color ?? DISTRICT_COLORS[index % DISTRICT_COLORS.length]!);

const districtLabel = (name: string, color: string, editable: boolean) =>
  L.divIcon({
    className: `district-label${editable ? ' editable' : ''}`,
    html: `<span style="--district:${color}">${escapeHtml(name)}</span>`,
    iconSize: [0, 0],
  });

/**
 * The arena's districts: each part filled in its colour with its name written where the label
 * was put. With `onMoveName` the names can be dragged (the arena editor); a part with no name
 * inside it is grey.
 */
export function DistrictLayer({
  area,
  districts,
  onMoveName,
  onSelectName,
  highlight,
}: {
  area: ZoneCircle;
  districts: Districts | null | undefined;
  onMoveName?: (index: number, at: LatLng) => void;
  onSelectName?: (index: number) => void;
  /** A district drawn brighter (the arena editor while merging). */
  highlight?: number;
}) {
  const shapes = useMemo(() => districtShapes(area, districts), [area, districts]);
  if (!districts) return null;
  return (
    <>
      {shapes.map((shape, i) => (
        <Polygon
          key={`${i}-${shape.outline.length}-${shape.holes.length}`}
          positions={[shape.outline, ...shape.holes]}
          interactive={false}
          pathOptions={{
            color: districtColor(shape.index, districts),
            weight: highlight !== undefined && shape.index === highlight ? 4 : 2,
            opacity: 0.7,
            fillOpacity:
              highlight !== undefined && shape.index === highlight
                ? 0.35
                : shape.index < 0
                  ? 0.04
                  : 0.12,
            dashArray: shape.index < 0 ? '4 6' : undefined,
          }}
        />
      ))}
      {districts.names.map((n, i) => (
        <Marker
          key={i}
          position={n.at}
          icon={districtLabel(n.name, districtColor(i, districts), onMoveName !== undefined)}
          draggable={onMoveName !== undefined}
          interactive={onMoveName !== undefined}
          zIndexOffset={-500}
          eventHandlers={
            onMoveName
              ? {
                  click: () => onSelectName?.(i),
                  dragend: (e) => {
                    const { lat, lng } = (e.target as L.Marker).getLatLng();
                    onMoveName(i, { lat, lng });
                  },
                }
              : {}
          }
        />
      ))}
    </>
  );
}

export function Zone({ zone }: { zone: ZoneCircle }) {
  return (
    <Circle
      center={zone.center}
      radius={zone.radiusM}
      pathOptions={{ color: '#d9a62e', weight: 3, fillOpacity: 0.04, dashArray: '8 6' }}
    />
  );
}

export function Cornucopia({ position }: { position: LatLng }) {
  return (
    <Marker position={position} icon={icons.cornucopia}>
      <Tooltip direction="top" offset={[0, -14]}>
        Cornucopia
      </Tooltip>
    </Marker>
  );
}

/** Bars are amber, points of interest violet, airdrops gold. */
export const placeColor = (kind: PlaceKind | undefined, ruined = false) =>
  ruined ? '#777' : kind === 'poi' ? '#a274e0' : kind === 'airdrop' ? '#ffd23f' : '#e0803a';

/** "📦 4:12" under the spot where an airdrop will land. */
const landingLabel = (text: string) =>
  L.divIcon({
    className: 'strike-label landing-label',
    html: `<span>📦 ${text}</span>`,
    iconSize: [80, 20],
    iconAnchor: [40, -20],
  });

/** Bars, points of interest and airdrops (with a countdown until they land). */
export function Bars({
  hotspots,
  onSelect,
  selected,
}: {
  /** Gamemaster: clicking a place selects it instead of opening its popup. */
  onSelect?: (id: number) => void;
  selected?: number | null;
  hotspots: {
    id?: number;
    kind?: PlaceKind;
    landsAt?: string | null;
    landed?: boolean;
    name: string;
    lat: number;
    lng: number;
    radiusM: number;
    stock?: string[];
    /** Players standing at a bar before their photo: whether anything lies there. */
    hasItems?: boolean;
    /** Players: their photo here counts (a point of interest's task is done). */
    done?: boolean;
    task?: string | null;
    ruined?: boolean;
    mines?: unknown[];
    spycams?: unknown[];
  }[];
}) {
  const now = useNow(hotspots.some((h) => h.landed === false));
  return (
    <>
      {hotspots.map((h, i) => (
        <span key={h.id ?? i}>
          {h.landed === false && h.landsAt && (
            <Marker
              position={h}
              icon={landingLabel(clock(Date.parse(h.landsAt) - now))}
              interactive={false}
            />
          )}
          <Circle
            center={h}
            radius={h.radiusM}
            pathOptions={{
              color: placeColor(h.kind, h.ruined),
              weight: selected === h.id ? 3 : 1,
              fillOpacity: selected === h.id ? 0.25 : 0.12,
            }}
          />
          {/* The gamemaster and /live see every place's count; players only at the bar they
              stand at: whether anything lies there, and the count once their photo unlocked it. */}
          {!h.ruined &&
            (h.stock !== undefined ||
              h.hasItems !== undefined ||
              (h.mines?.length ?? 0) + (h.spycams?.length ?? 0) > 0) && (
              <Marker
                position={h}
                icon={stockBadge(
                  h.stock?.length ?? h.hasItems ?? null,
                  h.mines?.length ?? 0,
                  h.spycams?.length ?? 0,
                )}
                interactive={false}
              />
            )}
          <Marker
            position={h}
            icon={
              h.ruined
                ? icons.ruin
                : h.kind === 'airdrop'
                  ? h.landed === false
                    ? icons.falling
                    : icons.airdrop
                  : h.kind === 'poi'
                    ? icons.poi
                    : icons.bar
            }
            zIndexOffset={h.kind === 'airdrop' ? 200 : 0}
            eventHandlers={onSelect && h.id ? { click: () => onSelect(h.id!) } : {}}
          >
            <Tooltip direction="top" offset={[0, -12]}>
              {h.name}
              {h.stock !== undefined
                ? ` · ${h.stock.length} item${h.stock.length === 1 ? '' : 's'}`
                : h.hasItems !== undefined && (h.hasItems ? ' · items here' : ' · nothing here')}
            </Tooltip>
            {/* Tap for details: phones can't hover. */}
            {!onSelect && (
              <Popup offset={[0, -8]}>
                <div className="place-popup">
                  <strong>
                    {placeIcon(h.kind)} {h.name}
                  </strong>
                  {h.ruined ? (
                    <div className="muted small">Blown up by the Gamemakers. Nothing is left.</div>
                  ) : (
                    <>
                      {h.kind === 'poi' ? (
                        // Points of interest say nothing of items: only the task, or that it's done.
                        <div className="poi-task">
                          {h.done
                            ? 'The task here has already been completed.'
                            : (h.task ?? 'Go there to see the task.')}
                        </div>
                      ) : (
                        <>
                          <div className="poi-task">
                            {h.kind !== 'airdrop'
                              ? BAR_PHOTO_TASK
                              : h.landed === false
                                ? 'It lands here when the time is up.'
                                : 'Take a photo right next to it to open it.'}
                          </div>
                          {h.stock !== undefined ? (
                            <div className="muted small">
                              {h.stock.length === 0
                                ? 'Nothing lies here right now.'
                                : `${h.stock.length} item${h.stock.length === 1 ? '' : 's'} here.`}
                            </div>
                          ) : (
                            h.hasItems !== undefined && (
                              <div className="muted small">
                                {h.hasItems
                                  ? 'Something lies here. A photo unlocks it.'
                                  : 'Nothing lies here right now.'}
                              </div>
                            )
                          )}
                        </>
                      )}
                    </>
                  )}
                </div>
              </Popup>
            )}
          </Marker>
        </span>
      ))}
    </>
  );
}

/** Items left on the ground. */
export function Caches({
  caches,
}: {
  caches: { id: number; lat: number; lng: number; items: string[] }[];
}) {
  return (
    <>
      {caches.map((c) => (
        <Marker key={c.id} position={c} icon={icons.cache}>
          <Tooltip direction="top" offset={[0, -10]}>
            {c.items.map((k) => `${itemIcon(k)} ${itemName(k)}`).join(', ')}
          </Tooltip>
        </Marker>
      ))}
    </>
  );
}

/** A position older than this is drawn faded. */
export const STALE_MS = 5 * 60 * 1000;

const tributeState = (position: Position, alive: boolean, me: boolean): TributeState => {
  const stale = Date.now() - new Date(position.seenAt).getTime() > STALE_MS;
  return !alive ? 'dead' : me ? 'me' : stale ? 'stale' : 'alive';
};

export type TributeMarkerProps = Parameters<typeof TributeMarker>[0];

/** Tributes closer than this on screen share a group box. */
const GROUP_PX = 34;

/**
 * All tributes on a map. Ones too close together to tell apart become small dots at their real
 * spots, with their pictures in a box above and a line from each picture down to its dot.
 * Regrouped whenever the zoom changes.
 */
export function TributeMarkers({
  markers,
}: {
  markers: (TributeMarkerProps & { id: string | number })[];
}) {
  const map = useMap();
  const [zoom, setZoom] = useState(map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  // Pixel spots at this zoom (independent of panning).
  const points = markers.map((m) => map.project([m.position.lat, m.position.lng], zoom));
  // Single-linkage groups: anyone within GROUP_PX of a member joins.
  const group = markers.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i]!)));
  for (let i = 0; i < markers.length; i++)
    for (let j = i + 1; j < markers.length; j++)
      if (points[i]!.distanceTo(points[j]!) < GROUP_PX) group[root(i)] = root(j);
  const groups = new Map<number, number[]>();
  markers.forEach((_, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), i]));
  const grouped = new Set([...groups.values()].filter((g) => g.length > 1).flat());
  return (
    <>
      {markers.map(({ id, ...m }, i) => (
        <TributeMarker key={id} {...m} dot={grouped.has(i)} />
      ))}
      {[...groups.values()]
        .filter((g) => g.length > 1)
        .map((g) => {
          const members = g
            .map((i) => ({ m: markers[i]!, p: points[i]! }))
            .sort((a, b) => a.p.x - b.p.x);
          const cx = members.reduce((sum, x) => sum + x.p.x, 0) / members.length;
          const top = Math.min(...members.map((x) => x.p.y));
          const center = map.unproject([cx, top], zoom);
          return (
            <Marker
              key={`group-${members.map((x) => x.m.id).join('-')}`}
              position={center}
              icon={groupIcon(
                members.map(({ m, p }) => ({
                  ...m,
                  state: tributeState(m.position, m.alive, m.me ?? false),
                  dx: p.x - cx,
                  dy: p.y - top,
                })),
              )}
              zIndexOffset={2000}
              interactive={false}
            />
          );
        })}
    </>
  );
}

const FACE_PX = 28;
const FACE_GAP = 4;
/** Gap between the box and the highest dot. */
const LIFT_PX = 30;

/** The box of pictures above a group, anchored at its highest dot, with a line to each dot. */
function groupIcon(
  members: (TributeMarkerProps & { state: TributeState; dx: number; dy: number })[],
) {
  const width = members.length * FACE_PX + (members.length - 1) * FACE_GAP;
  const left = -width / 2;
  const bottom = -LIFT_PX;
  const faceX = (i: number) => left + i * (FACE_PX + FACE_GAP) + FACE_PX / 2;
  const lines = members
    .map((m, i) => `<line x1="${faceX(i)}" y1="${bottom + 4}" x2="${m.dx}" y2="${m.dy}" />`)
    .join('');
  const faces = members
    .map(
      (m) =>
        `<div class="${tributeClass(m.state, m.avatar ?? null, m.seenBy ?? null)}" title="${escapeHtml(m.name)}">${tributeFace(m.name, m.avatar ?? null)}</div>`,
    )
    .join('');
  return L.divIcon({
    className: 'tribute-group',
    html: `<svg class="tribute-group-lines" width="1" height="1">${lines}</svg><div class="tribute-group-box" style="left:${left - 4}px;top:${bottom - FACE_PX - 4}px">${faces}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export function TributeMarker({
  name,
  avatar = null,
  position,
  alive,
  me = false,
  seenBy = null,
  onMove,
  dot = false,
}: {
  name: string;
  /** Profile picture URL: drawn in the circle instead of the initials. */
  avatar?: string | null;
  position: Position;
  alive: boolean;
  me?: boolean;
  /** The tribute the player follows with a tracker: an amber ring and a 📡 in the tooltip. */
  seenBy?: 'tracker' | 'spycam' | null;
  /** Makes the marker draggable (test tool); called with where it was dropped. */
  onMove?: (point: LatLng) => void;
  /** Just a small dot: the picture is in a group box above (see TributeMarkers). */
  dot?: boolean;
}) {
  const state = tributeState(position, alive, me);
  return (
    <>
      {position.accuracyM !== null && position.accuracyM > 15 && (
        <Circle
          center={position}
          radius={position.accuracyM}
          pathOptions={{ color: '#6fb3ff', weight: 0, fillOpacity: 0.12 }}
        />
      )}
      <Marker
        position={position}
        icon={dot ? icons.tributeDot(state, seenBy) : icons.tribute(name, state, avatar, seenBy)}
        zIndexOffset={1000}
        draggable={onMove !== undefined}
        eventHandlers={
          onMove
            ? {
                dragend: (e) => {
                  const { lat, lng } = (e.target as L.Marker).getLatLng();
                  onMove({ lat, lng });
                },
              }
            : {}
        }
      >
        <Tooltip direction="top" offset={[0, -14]}>
          {seenBy === 'tracker' ? '📡 ' : seenBy === 'spycam' ? '📹 ' : ''}
          {name} · {timeAgo(position.seenAt)}
          {position.battery !== null && ` · 🔋${position.battery}%`}
        </Tooltip>
      </Marker>
    </>
  );
}

const HAZARD_STYLE = { color: '#9b3dff', weight: 2, fillColor: '#9b3dff', fillOpacity: 0.22 };
/** Announced, not in effect yet. */
const HAZARD_PENDING_STYLE = { ...HAZARD_STYLE, dashArray: '6 6', fillOpacity: 0.08 };
const HAZARD_DRAFT_STYLE = { color: '#c58bff', weight: 3, dashArray: '6 6', fillOpacity: 0.15 };

/** Hazards on the map: circles, or whole districts; dashed with a countdown until they start,
 * then a countdown until they clear (if they do by themselves). */
export function Hazards({
  hazards,
  area,
  districts,
  draft = false,
}: {
  hazards: Hazard[];
  /** The zone the districts were cut from (the game's start zone). */
  area: ZoneCircle;
  districts: Districts | null | undefined;
  /** Being placed: dashed, and clicks go through to the map. */
  draft?: boolean;
}) {
  const shapes = useMemo(() => districtShapes(area, districts), [area, districts]);
  const now = useNow(hazards.some((h) => !h.started || h.endsAt));
  const countdowns = hazards.flatMap((h) => {
    const at = h.area?.center ?? districts?.names.find((n) => n.name === h.district)?.at;
    const until = h.started ? h.endsAt : h.startsAt;
    if (!at || !until) return [];
    const left = clock(Date.parse(until) - now);
    return [{ id: h.id, at, text: h.started ? `clears ${left}` : left }];
  });
  return (
    <>
      {countdowns.map((c) => (
        <Marker
          key={`countdown-${c.id}`}
          position={c.at}
          icon={hazardLabel(c.text)}
          interactive={false}
        />
      ))}
      {hazards.map((h) => {
        const pathOptions = draft
          ? HAZARD_DRAFT_STYLE
          : h.started
            ? HAZARD_STYLE
            : HAZARD_PENDING_STYLE;
        const tooltip = !draft && (
          <Tooltip sticky>
            ☣ {h.name} · {h.damage} HP every {intervalText(h.intervalS)}
            {!h.started && ', not in effect yet'}
          </Tooltip>
        );
        if (h.area) {
          return (
            <Circle
              key={h.id}
              center={h.area.center}
              radius={h.area.radiusM}
              pathOptions={pathOptions}
              interactive={!draft}
            >
              {tooltip}
            </Circle>
          );
        }
        return shapes
          .filter((s) => s.name !== null && s.name === h.district)
          .map((s, i) => (
            <Polygon
              key={`${h.id}-${h.district}-${i}`}
              positions={[s.outline, ...s.holes]}
              pathOptions={pathOptions}
              interactive={!draft}
            >
              {tooltip}
            </Polygon>
          ));
      })}
    </>
  );
}
