import type { Circle as ZoneCircle, LatLng } from '@thirsty/core';
import { BAR_PHOTO_TASK, ODENSE } from '@thirsty/core';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Circle,
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import type { Position } from '../types';
import { itemIcon, itemName, timeAgo } from '../format';

/** OpenStreetMap's own tiles: free, no API key. Darkened with CSS (.map .leaflet-tile-pane). */
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export function BaseMap({
  children,
  center = ODENSE,
  zoom = 15,
  className = 'map',
}: {
  children?: ReactNode;
  center?: LatLng;
  zoom?: number;
  className?: string;
}) {
  return (
    <MapContainer center={center} zoom={zoom} className={className} zoomControl>
      <TileLayer url={TILES} attribution={ATTRIBUTION} maxZoom={19} />
      {children}
    </MapContainer>
  );
}

/** Zooms the map to the zone the first time it's known (and when `key` changes). */
export function FitZone({ zone }: { zone: ZoneCircle | undefined }) {
  const map = useMap();
  const done = useRef(false);
  useEffect(() => {
    if (!zone || done.current) return;
    done.current = true;
    map.fitBounds(L.latLng(zone.center).toBounds(zone.radiusM * 2), { padding: [20, 20] });
  }, [map, zone]);
  return null;
}

/**
 * Keeps the whole zone in view, zooming smoothly (not in steps) as it closes in: for /live.
 */
export function FollowZone({
  zone,
  recenter = 0,
  insetLeft = 0,
}: {
  zone: ZoneCircle | undefined;
  /** Bump it to fit the zone again (after someone panned or zoomed the map). */
  recenter?: number;
  /** Pixels on the left covered by a panel: the zone is fitted beside it. */
  insetLeft?: number;
}) {
  const map = useMap();
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!zone) return;
    const key = `${zone.center.lat},${zone.center.lng},${Math.round(zone.radiusM)},${recenter}`;
    if (key === last.current) return;
    const first = last.current === null;
    last.current = key;
    map.options.zoomSnap = 0;
    map.fitBounds(L.latLng(zone.center).toBounds(zone.radiusM * 2), {
      paddingTopLeft: [24 + insetLeft, 24],
      paddingBottomRight: [24, 24],
      animate: !first,
      duration: 0.9,
    });
  }, [map, zone, recenter, insetLeft]);
  return null;
}

export function MapClick({ onClick }: { onClick: (point: LatLng) => void }) {
  useMapEvents({ click: (event) => onClick({ lat: event.latlng.lat, lng: event.latlng.lng }) });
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
const stockBadge = (count: number | null, mines: number, cams: number) =>
  L.divIcon({
    className: `stock-badge${count === 0 ? ' empty' : ''}`,
    html: `<span>${count === null ? '' : `📦 +${count}`}${times('💣', mines)}${times('📹', cams)}</span>`,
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
              radius={h.radiusM + 15}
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

export const icons = {
  bar: icon('pin-bar', '🍺'),
  poi: icon('pin-poi', '📸'),
  ruin: icon('pin-ruin', '🏚️'),
  cache: icon('pin-cache', '🎒', 26),
  cornucopia: icon('pin-cornucopia', '🏛️', 36),
  /** A circle with the tribute's profile picture, or their initials without one. */
  tribute: (
    name: string,
    state: 'alive' | 'dead' | 'stale' | 'me',
    avatar: string | null = null,
    seenBy: 'tracker' | 'spycam' | null = null,
  ) =>
    L.divIcon({
      className: `pin pin-tribute pin-${state}${avatar ? ' pin-avatar' : ''}${seenBy === 'tracker' ? ' pin-tracked' : seenBy === 'spycam' ? ' pin-spotted' : ''}`,
      html: avatar
        ? `<span><img src="${escapeHtml(avatar)}" alt=""></span>`
        : `<span>${escapeHtml(name.slice(0, 2).toUpperCase())}</span>`,
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    }),
};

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

/** Bars are amber, points of interest violet. */
export const placeColor = (kind: 'bar' | 'poi' | undefined, ruined = false) =>
  ruined ? '#777' : kind === 'poi' ? '#a274e0' : '#e0803a';

/** Bars and points of interest. */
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
    kind?: 'bar' | 'poi';
    name: string;
    lat: number;
    lng: number;
    radiusM: number;
    stock?: string[];
    task?: string | null;
    ruined?: boolean;
    mines?: unknown[];
    spycams?: unknown[];
  }[];
}) {
  return (
    <>
      {hotspots.map((h, i) => (
        <span key={h.id ?? i}>
          <Circle
            center={h}
            radius={h.radiusM}
            pathOptions={{
              color: placeColor(h.kind, h.ruined),
              weight: selected === h.id ? 3 : 1,
              fillOpacity: selected === h.id ? 0.25 : 0.12,
            }}
          />
          {/* The gamemaster and /live see every place's count; players only those near them. */}
          {!h.ruined &&
            (h.stock !== undefined || (h.mines?.length ?? 0) + (h.spycams?.length ?? 0) > 0) && (
              <Marker
                position={h}
                icon={stockBadge(
                  h.stock?.length ?? null,
                  h.mines?.length ?? 0,
                  h.spycams?.length ?? 0,
                )}
                interactive={false}
              />
            )}
          <Marker
            position={h}
            icon={h.ruined ? icons.ruin : h.kind === 'poi' ? icons.poi : icons.bar}
            eventHandlers={onSelect && h.id ? { click: () => onSelect(h.id!) } : {}}
          >
            <Tooltip direction="top" offset={[0, -12]}>
              {h.name}
              {h.stock !== undefined &&
                ` · ${h.stock.length} item${h.stock.length === 1 ? '' : 's'}`}
            </Tooltip>
            {/* Tap for details: phones can't hover. */}
            {!onSelect && (
              <Popup offset={[0, -8]}>
                <div className="place-popup">
                  <strong>
                    {h.kind === 'poi' ? '📸' : '🍺'} {h.name}
                  </strong>
                  {h.ruined ? (
                    <div className="muted small">Blown up by the Gamemakers. Nothing is left.</div>
                  ) : (
                    <>
                      <div className="poi-task">
                        {h.kind === 'poi'
                          ? (h.task ?? 'Go there to see the task.')
                          : BAR_PHOTO_TASK}
                      </div>
                      {h.stock !== undefined && (
                        <div className="muted small">
                          {h.stock.length === 0
                            ? 'Nothing lies here right now.'
                            : `${h.stock.length} item${h.stock.length === 1 ? '' : 's'} here, unlocked by the photo.`}
                        </div>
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

export function TributeMarker({
  name,
  avatar = null,
  position,
  alive,
  me = false,
  seenBy = null,
  onMove,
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
}) {
  const stale = Date.now() - new Date(position.seenAt).getTime() > STALE_MS;
  const state = !alive ? 'dead' : me ? 'me' : stale ? 'stale' : 'alive';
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
        icon={icons.tribute(name, state, avatar, seenBy)}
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

export function Hazards({
  hazards,
}: {
  hazards: { id: number; name: string; area: ZoneCircle; damage: number; intervalMin: number }[];
}) {
  return (
    <>
      {hazards.map((h) => (
        <Circle
          key={h.id}
          center={h.area.center}
          radius={h.area.radiusM}
          pathOptions={{ color: '#9b3dff', weight: 2, fillColor: '#9b3dff', fillOpacity: 0.22 }}
        >
          <Tooltip sticky>
            ☣ {h.name} · {h.damage} HP / {h.intervalMin} min
          </Tooltip>
        </Circle>
      ))}
    </>
  );
}
