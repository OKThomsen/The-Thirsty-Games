import {
  canShrinkTo,
  districtAt,
  MIN_ZONE_RADIUS_M,
  TRACKER,
  ZONE_DAMAGE,
  ZONE_INTERVAL_S,
  type Circle as ZoneCircle,
  type LatLng,
} from '@thirsty/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Circle, Marker } from 'react-leaflet';
import { useNavigate, useParams } from 'react-router';
import { api, ApiError } from '../../api';
import {
  Bars,
  Caches,
  BaseMap,
  DistrictLayer,
  Cornucopia,
  FitZone,
  Hazards,
  MapClick,
  TributeMarkers,
  AirstrikeTargets,
  icons,
  Zone,
} from '../../components/GameMap';
import { NextZone, useLiveZone, ZoneCountdown } from '../../components/LiveZone';
import { BattleList } from '../../components/BattleList';
import { News } from '../../components/News';
import {
  AirdropTool,
  RestockTool,
  type AirdropDraft,
  DistrictsTool,
  HazardTool,
  LootTool,
  SponsorTool,
  type HazardDraft,
} from './GameTools';
import { BattleVideos, NewBattleVideos } from './BattleVideos';
import { RecapTool } from './RecapTool';
import { PlacesTool, type Adding } from './PlacesTool';
import { TributeEditor } from './TributeEditor';
import { AirstrikeTool, RadioCalls } from './Airstrikes';
import { AvatarPicker } from '../../components/AvatarPicker';
import { HpBar } from '../../components/HpBar';
import { MediaPreview } from '../../components/Media';
import { errorText, itemIcon, itemName, timeAgo, whereTaken } from '../../format';
import type { GameState, UserAccount } from '../../types';

function errorOf(error: unknown) {
  const code = error instanceof ApiError ? error.code : undefined;
  return (code && errorText[code]) ?? 'Something went wrong.';
}

/** Running one game: tributes, start/finish, the live map and the gamemaster's tools. */
export function GamePage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const game = useQuery({ queryKey: ['game', id], queryFn: () => api<GameState>(`/games/${id}`) });
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<UserAccount[]>('/users') });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['game', id] });
  const action = useMutation({
    mutationFn: ({
      path,
      method = 'POST',
      body,
    }: {
      path: string;
      method?: string;
      body?: unknown;
    }) => api(`/games/${id}${path}`, { method, body }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: () => api(`/games/${id}`, { method: 'DELETE' }),
    onSuccess: () => navigate('/gm'),
  });
  const [addUser, setAddUser] = useState('');
  const [newZone, setNewZone] = useState<ZoneCircle | null>(null);
  const [confirm, setConfirm] = useState<'finish' | 'delete' | null>(null);
  const [confirmKill, setConfirmKill] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [hazard, setHazard] = useState<HazardDraft | null>(null);
  const [moveTributes, setMoveTributes] = useState(false);
  const [place, setPlace] = useState<number | null>(null);
  const [adding, setAdding] = useState<Adding>(null);
  const [airdrop, setAirdrop] = useState<AirdropDraft | null>(null);
  const [shrinkDelay, setShrinkDelay] = useState(10);
  const [shrinkDuration, setShrinkDuration] = useState(10);
  const liveZone = useLiveZone(game.data?.zone, game.data?.zoneShrink);

  const state = game.data;
  if (!state)
    return <main className="page muted">{game.isError ? 'Game not found.' : 'Loading…'}</main>;

  const inGame = new Set(state.tributes.map((t) => t.userId));
  const addable = users.data?.filter((u) => u.status === 'active' && !inGame.has(u.id)) ?? [];
  const zoneValid =
    newZone !== null && newZone.radiusM >= MIN_ZONE_RADIUS_M && canShrinkTo(newZone, state.zone);
  const alive = state.tributes.filter((t) => t.alive).length;
  const unannounced = state.tributes.filter((t) => !t.alive && !t.deathAnnounced);

  return (
    <main className="editor">
      <aside className="editor-side">
        <h1 className="no-margin">{state.name}</h1>
        <NewBattleVideos state={state} act={action.mutate} />
        <RadioCalls state={state} act={action.mutate} />
        <p>
          <span className={`badge status-${state.status}`}>{state.status}</span>{' '}
          <span className="muted">
            {alive} of {state.tributes.length} alive
          </span>
        </p>
        <label className={`test-bar row ${state.testMode ? 'on' : ''}`}>
          <input
            type="checkbox"
            checked={state.testMode}
            onChange={(e) =>
              action.mutate({
                path: '/test-mode',
                method: 'PUT',
                body: { testMode: e.target.checked },
              })
            }
          />
          🧪 Testing mode
          <span className="muted small">
            {state.testMode
              ? 'Players can set their location on the map. Not shown on the front page.'
              : 'Off: real GPS only.'}
          </span>
        </label>
        {state.status === 'finished' && <RecapTool state={state} />}
        <div className="row">
          {state.status === 'setup' && (
            <button
              className="primary"
              disabled={state.tributes.length === 0}
              onClick={() => action.mutate({ path: '/start' })}
            >
              ▶ Start the games
            </button>
          )}
          {state.status === 'running' &&
            (confirm === 'finish' ? (
              <>
                <button className="danger" onClick={() => action.mutate({ path: '/finish' })}>
                  End the game
                </button>
                <button onClick={() => setConfirm(null)}>Cancel</button>
              </>
            ) : (
              <button onClick={() => setConfirm('finish')}>■ End game</button>
            ))}
          {confirm === 'delete' ? (
            <>
              <button className="danger" onClick={() => remove.mutate()}>
                Delete for good
              </button>
              <button onClick={() => setConfirm(null)}>Cancel</button>
            </>
          ) : (
            <button className="ghost" onClick={() => setConfirm('delete')}>
              Delete game
            </button>
          )}
        </div>
        {action.isError && <p className="error">{errorOf(action.error)}</p>}

        {state.status === 'running' && (
          <section className="card tight">
            <h3>The fallen</h3>
            {unannounced.length > 0 ? (
              <>
                <p className="small">
                  Not announced yet: <strong>{unannounced.map((t) => t.name).join(', ')}</strong>.
                  Players still count them as alive.
                </p>
                <button
                  className="primary"
                  onClick={() => action.mutate({ path: '/announce-fallen' })}
                >
                  📯 Announce the fallen ({unannounced.length})
                </button>
              </>
            ) : (
              <p className="muted small">Nobody has fallen since the last announcement.</p>
            )}
            {state.latestFallen && (
              <p className="muted small">
                Last announcement {timeAgo(state.latestFallen.createdAt)}:{' '}
                {state.latestFallen.fallen.join(', ')}.
              </p>
            )}
          </section>
        )}

        {state.status === 'running' && (
          <>
            <AirdropTool
              state={state}
              act={action.mutate}
              draft={airdrop}
              setDraft={(draft) => {
                setAirdrop(draft);
                // One thing at a time is placed by clicking the map.
                if (draft) {
                  setHazard(null);
                  setNewZone(null);
                  setAdding(null);
                }
              }}
            />
            <RestockTool state={state} act={action.mutate} />
            <SponsorTool state={state} act={action.mutate} />
            <AirstrikeTool state={state} act={action.mutate} />
            <HazardTool
              state={state}
              act={action.mutate}
              draft={hazard}
              setDraft={(draft) => {
                setHazard(draft);
                if (draft) {
                  setNewZone(null);
                  setAirdrop(null);
                }
              }}
            />
          </>
        )}
        {/* Full control: places can be added, stocked and removed before, during and after a game. */}
        <PlacesTool
          state={state}
          act={action.mutate}
          selected={place}
          setSelected={setPlace}
          adding={adding}
          setAdding={(kind) => {
            setAdding(kind);
            if (kind) setAirdrop(null);
          }}
        />
        <LootTool state={state} act={action.mutate} />
        <DistrictsTool state={state} act={action.mutate} />

        {state.status === 'running' && (
          <details className="tool">
            <summary>⭕ Shrink the zone</summary>
            {state.zoneShrink ? (
              <>
                <ZoneCountdown phase={liveZone.phase} />
                <p className="muted small">
                  Target: {Math.round(state.zoneShrink.target.radiusM)} m radius (white dashed
                  circle). Players can see it.
                </p>
                {liveZone.phase.phase === 'announced' && (
                  <button
                    className="ghost"
                    onClick={() => action.mutate({ path: '/zone', method: 'DELETE' })}
                  >
                    Call it off
                  </button>
                )}
              </>
            ) : newZone === null ? (
              <button
                onClick={() => {
                  setHazard(null);
                  setAirdrop(null);
                  setNewZone({
                    center: state.zone.center,
                    radiusM: Math.round(state.zone.radiusM * 0.6),
                  });
                }}
              >
                ⭕ Plan a smaller zone
              </button>
            ) : (
              <>
                <p className="muted small">
                  Click the map to move the new centre. It must be inside the current zone; the edge
                  may stick out.
                </p>
                <label>
                  New radius: {newZone.radiusM} m
                  <input
                    type="range"
                    min={MIN_ZONE_RADIUS_M}
                    max={Math.ceil(state.zone.radiusM) - 1}
                    step={10}
                    value={newZone.radiusM}
                    onChange={(e) => setNewZone({ ...newZone, radiusM: Number(e.target.value) })}
                  />
                </label>
                <div className="row">
                  <label>
                    Starts closing in (min)
                    <input
                      type="number"
                      min={0}
                      max={120}
                      value={shrinkDelay}
                      onChange={(e) => setShrinkDelay(Number(e.target.value))}
                    />
                  </label>
                  <label>
                    Closes over (min)
                    <input
                      type="number"
                      min={0}
                      max={120}
                      value={shrinkDuration}
                      onChange={(e) => setShrinkDuration(Number(e.target.value))}
                    />
                  </label>
                </div>
                <div className="row">
                  <button
                    className="primary"
                    disabled={!zoneValid}
                    onClick={() =>
                      action.mutate(
                        {
                          path: '/zone',
                          body: {
                            target: newZone,
                            delayMin: shrinkDelay,
                            durationMin: shrinkDuration,
                          },
                        },
                        { onSuccess: () => setNewZone(null) },
                      )
                    }
                  >
                    Announce shrink
                  </button>
                  <button onClick={() => setNewZone(null)}>Cancel</button>
                </div>
                {!zoneValid && <p className="error small">{errorText.zone_not_inside}</p>}
                <p className="muted small">
                  Players see the new zone right away. After {shrinkDelay} min it closes in over{' '}
                  {shrinkDuration} min. Anyone outside the closing edge loses {ZONE_DAMAGE} HP every{' '}
                  {ZONE_INTERVAL_S} s.
                </p>
              </>
            )}
          </details>
        )}

        <h3>Tributes</h3>
        {state.status !== 'finished' && (
          <div className="row">
            <select value={addUser} onChange={(e) => setAddUser(e.target.value)}>
              <option value="">Add an approved player…</option>
              {addable.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName}
                </option>
              ))}
            </select>
            <button
              disabled={!addUser}
              onClick={() =>
                action.mutate(
                  { path: '/tributes', body: { userId: Number(addUser) } },
                  { onSuccess: () => setAddUser('') },
                )
              }
            >
              Add
            </button>
          </div>
        )}
        <ul className="tribute-list">
          {state.tributes.map((t) => (
            <li key={t.id} className={t.alive ? '' : 'dead'}>
              <div className="row spread">
                <span className="row">
                  <strong>{t.alive ? t.name : `✖ ${t.name}`}</strong>
                  {!t.alive && (
                    <span className={`tag ${t.deathAnnounced ? '' : 'unannounced'}`}>
                      {t.deathAnnounced ? 'announced' : 'not announced'}
                    </span>
                  )}
                </span>
                <span className="row">
                  {state.status === 'setup' && (
                    <button
                      className="ghost small"
                      onClick={() => action.mutate({ path: `/tributes/${t.id}`, method: 'DELETE' })}
                    >
                      Remove
                    </button>
                  )}
                  {state.status === 'running' &&
                    (t.alive ? (
                      confirmKill === t.id ? (
                        <>
                          <button
                            className="danger small"
                            onClick={() =>
                              action.mutate(
                                { path: `/tributes/${t.id}/eliminate` },
                                { onSuccess: () => setConfirmKill(null) },
                              )
                            }
                          >
                            Eliminate
                          </button>
                          <button className="small" onClick={() => setConfirmKill(null)}>
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button className="ghost small" onClick={() => setConfirmKill(t.id)}>
                          ☠ Eliminate…
                        </button>
                      )
                    ) : null)}
                  <button
                    className={`small ${editing === t.id ? 'primary' : 'ghost'}`}
                    onClick={() => setEditing(editing === t.id ? null : t.id)}
                  >
                    {t.alive ? '✎ Edit' : '💚 Revive / edit'}
                  </button>
                </span>
              </div>
              <HpBar hp={t.hp} maxHp={t.maxHp} />
              <div className="muted small">
                {t.items.length > 0
                  ? t.items.map((k) => `${itemIcon(k)} ${itemName(k)}`).join(', ')
                  : 'No items'}
                {t.pendingItem && ` · deciding on a ${itemName(t.pendingItem)}`}
                {t.trackerTargetId !== null &&
                  t.items.includes(TRACKER) &&
                  ` · 📡 tracking ${state.tributes.find((x) => x.id === t.trackerTargetId)?.name ?? '?'}`}
                {' · '}
                {t.position
                  ? `seen ${timeAgo(t.position.seenAt)} via ${t.position.source}${t.position.battery !== null ? ` · 🔋${t.position.battery}%` : ''}`
                  : 'no position yet'}
                {!t.hasTracking && ' · OwnTracks not set up'}
              </div>
              {editing === t.id && (
                <AvatarPicker
                  name={t.name}
                  avatar={t.avatar}
                  path={`/users/${t.userId}/avatar`}
                  size={48}
                  onChanged={refresh}
                />
              )}
              {editing === t.id && (
                <TributeEditor
                  key={`${t.id}-${t.hp}-${t.alive}-${t.items.join()}`}
                  tribute={t}
                  act={action.mutate}
                  onClose={() => setEditing(null)}
                />
              )}
            </li>
          ))}
          {state.tributes.length === 0 && <li className="muted">No tributes yet.</li>}
        </ul>
        {state.testMode && (
          <label className="test-bar row">
            <input
              type="checkbox"
              checked={moveTributes}
              onChange={(e) => setMoveTributes(e.target.checked)}
            />
            🧪 Move tributes (drag their markers on the map)
          </label>
        )}
        {state.photos.length > 0 && (
          <>
            <h3>📸 Photos and videos ({state.photos.length})</h3>
            <div className="photo-grid">
              {state.photos.map((p) => (
                <a key={p.id} href={`/api/photos/${p.id}`} target="_blank" rel="noreferrer">
                  <MediaPreview id={p.id} type={p.type} />
                  <span className="small">
                    {state.tributes.find((t) => t.id === p.tributeId)?.name} ·{' '}
                    {whereTaken(state.hotspots.find((h) => h.id === p.hotspotId)?.name, p.district)}{' '}
                    · {timeAgo(p.createdAt)}
                  </span>
                </a>
              ))}
            </div>
          </>
        )}
        <h3>Trades</h3>
        {state.trades.length === 0 ? (
          <p className="muted small">No trades yet.</p>
        ) : (
          <ul className="battle-list">
            {state.trades.slice(0, 8).map((t) => (
              <li key={t.id} className={t.status === 'done' ? 'muted' : ''}>
                <div className="small">
                  🤝 <strong>{t.from.name}</strong> {t.from.ok && '✅'} gives{' '}
                  {t.from.items.map((k) => itemIcon(k)).join(' ') || 'nothing'} ·{' '}
                  <strong>{t.to.name}</strong> {t.to.ok && '✅'} gives{' '}
                  {t.to.items.map((k) => itemIcon(k)).join(' ') || 'nothing'}
                </div>
                <div className="small muted">
                  {t.status === 'done' ? 'Done' : 'Open'} · {timeAgo(t.endedAt ?? t.createdAt)}
                </div>
              </li>
            ))}
          </ul>
        )}
        <BattleVideos state={state} act={action.mutate} />
        <h3>Battles</h3>
        <BattleList
          battles={state.battles}
          onStop={(id) => action.mutate({ path: `/battles/${id}/stop` })}
        />
        <h3>News</h3>
        <News
          news={state.news}
          limit={25}
          names={new Map(state.tributes.map((t) => [t.id, t.name]))}
        />
      </aside>
      <BaseMap className="map editor-map">
        <FitZone zone={state.zone} />
        {newZone && <MapClick onClick={(center) => setNewZone({ ...newZone, center })} />}
        {hazard && (
          <MapClick
            onClick={(spot) =>
              setHazard(
                hazard.target === 'circle'
                  ? { ...hazard, area: { ...hazard.area, center: spot } }
                  : {
                      ...hazard,
                      district:
                        districtAt(state.startZone, state.districts, spot) ?? hazard.district,
                    },
              )
            }
          />
        )}
        {airdrop && <MapClick onClick={(position) => setAirdrop({ ...airdrop, position })} />}
        {airdrop?.position && (
          <Marker position={airdrop.position} icon={icons.falling} interactive={false} />
        )}
        <Hazards hazards={state.hazards} area={state.startZone} districts={state.districts} />
        {hazard && (
          <Hazards
            draft
            hazards={[
              {
                id: 0,
                name: hazard.name,
                damage: hazard.damage,
                intervalS: hazard.intervalS,
                startsAt: '',
                started: true,
                endsAt: null,
                area: hazard.target === 'circle' ? hazard.area : null,
                district: hazard.target === 'district' ? hazard.district : null,
              },
            ]}
            area={state.startZone}
            districts={state.districts}
          />
        )}
        <DistrictLayer area={state.startZone} districts={state.districts} />
        <Zone zone={liveZone.current ?? state.zone} />
        <NextZone shrink={state.zoneShrink} />
        {newZone && (
          <Circle
            center={newZone.center}
            radius={newZone.radiusM}
            pathOptions={{ color: zoneValid ? '#e04a3a' : '#888', weight: 3, fillOpacity: 0.08 }}
          />
        )}
        <Cornucopia position={state.cornucopia} />
        {adding && (
          <MapClick
            onClick={(position) =>
              action.mutate(
                {
                  path: '/hotspots',
                  body: {
                    kind: adding,
                    name: `${adding === 'bar' ? 'Bar' : 'Point of interest'} ${state.hotspots.filter((h) => h.kind === adding).length + 1}`,
                    position,
                    radiusM: 40,
                  },
                },
                { onSuccess: () => setAdding(null) },
              )
            }
          />
        )}
        <Bars hotspots={state.hotspots} onSelect={setPlace} selected={place} />
        <AirstrikeTargets
          strikes={state.airstrikes.filter((s) => s.status === 'scheduled')}
          hotspots={state.hotspots}
        />
        <Caches caches={state.caches} />
        <TributeMarkers
          markers={state.tributes.flatMap((t) => {
            // While moving tributes, ones with no position yet wait at the cornucopia to be dragged out.
            const position =
              t.position ??
              (moveTributes
                ? {
                    ...state.cornucopia,
                    accuracyM: null,
                    battery: null,
                    source: 'browser' as const,
                    seenAt: new Date(0).toISOString(),
                  }
                : null);
            if (!position) return [];
            return [
              {
                id: t.id,
                name: t.name,
                avatar: t.avatar,
                position,
                alive: t.alive,
                onMove: moveTributes
                  ? (point: LatLng) =>
                      action.mutate({ path: `/tributes/${t.id}/position`, body: point })
                  : undefined,
              },
            ];
          })}
        />
      </BaseMap>
    </main>
  );
}
