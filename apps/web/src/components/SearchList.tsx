import { useState, type ReactNode } from 'react';
import { matchesSearch } from '../format';

/** Picks one from a list that's all there to see, with a search field above it to narrow it down. */
export function SearchList<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  /** What is searched, e.g. "Search tributes". */
  label: string;
  options: { value: T; name: string; icon?: ReactNode }[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  const [query, setQuery] = useState('');
  const found = options.filter((o) => matchesSearch(o.name, query));
  return (
    <div className="search-list">
      <input
        type="search"
        placeholder={`${label}…`}
        aria-label={label}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul>
        {found.map((o) => (
          <li key={o.value}>
            <button
              type="button"
              className={o.value === value ? 'selected' : ''}
              aria-pressed={o.value === value}
              onClick={() => onChange(o.value)}
            >
              {o.icon && <span className="search-list-icon">{o.icon}</span>}
              {o.name}
            </button>
          </li>
        ))}
        {found.length === 0 && (
          <li className="muted small">
            {query ? `Nothing matches “${query}”.` : 'Nothing to pick.'}
          </li>
        )}
      </ul>
    </div>
  );
}
