export function HpBar({ hp, maxHp }: { hp: number; maxHp: number }) {
  const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
  const tone = pct > 60 ? 'good' : pct > 30 ? 'mid' : 'low';
  return (
    <div className="hp" title={`${hp} / ${maxHp} HP`}>
      <div className={`hp-fill hp-${tone}`} style={{ width: `${pct}%` }} />
      <span className="hp-text">
        {hp} / {maxHp} HP
      </span>
    </div>
  );
}
