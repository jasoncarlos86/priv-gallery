'use client';

import { useNudge } from '../components/useNudge';
import * as Popover from '@radix-ui/react-popover';
import { CheckSquare, Grid2X2, Eye, LayoutDashboard, List, RefreshCw, SlidersHorizontal, Upload } from 'lucide-react';
import { KINDS, SORT_KEYS, SORT_LABELS, type Density, type Kind, type Sort, type View } from './types';

function Toggle({ on, onChange, children }: { on: boolean; onChange: () => void; children: string }) {
  return <button type="button" className="switch" role="switch" aria-checked={on} onClick={onChange}><span>{children}</span><i /></button>;
}

/** The line above the pictures: where you are, what to show, and how it should look. */
export default function GalleryHeader(p: {
  title: string;
  count: string;
  kind: Kind;
  onKind: (k: Kind) => void;
  showSort: boolean;
  favMode: boolean;
  sort: Sort;
  onSort: (s: Sort) => void;
  view: View;
  onView: (v: View) => void;
  density: Density;
  onDensity: (d: Density) => void;
  details: boolean;
  onDetails: () => void;
  groupMonths: boolean;
  onGroupMonths: () => void;
  foldersHidden: boolean;
  onFoldersHidden: () => void;
  onRefresh?: () => void;
  showAdminTools: boolean;
  canUpload: boolean;
  canSelect: boolean;
  onUpload: () => void;
  onSelect: () => void;
  /** Members who may add pictures of their own. */
  invite?: boolean;
  /** Admin: look at this as other people see it. */
  onViewAs?: () => void;
}) {
  const { shake, used } = useNudge(!!p.invite);
  return (
    <header className="ghead">
      <div className="ghead-title">
        <h1>{p.title}</h1>
        <span>{p.count}</span>
      </div>
      <div className="ghead-tools">
        {p.onRefresh && <button type="button" className="icon-btn" onClick={p.onRefresh} title="Shuffle in a new mix" aria-label="Shuffle in a new mix"><RefreshCw size={20} /></button>}
        <div className="seg" role="group" aria-label="Show">
          {KINDS.map(k => <button key={k.key} type="button" aria-pressed={p.kind === k.key} onClick={() => p.onKind(k.key)}>{k.label}</button>)}
        </div>
        <Popover.Root>
          <Popover.Trigger asChild><button type="button" className="btn" data-tour="view"><SlidersHorizontal size={18} /> View</button></Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className="pop view-pop" align="end" sideOffset={8} collisionPadding={12}>
              <h2>Make it yours</h2>
              <div className="viewtog" role="group" aria-label="Layout">
                <button type="button" aria-pressed={p.view === 'masonry'} onClick={() => p.onView('masonry')}><LayoutDashboard size={17} /> Pins</button>
                <button type="button" aria-pressed={p.view === 'grid'} onClick={() => p.onView('grid')}><Grid2X2 size={17} /> Grid</button>
                <button type="button" aria-pressed={p.view === 'list'} onClick={() => p.onView('list')}><List size={17} /> List</button>
              </div>
              <div className="viewtog" role="group" aria-label="Picture size">
                {(['compact', 'balanced', 'large'] as const).map(d => (
                  <button key={d} type="button" aria-pressed={p.density === d} onClick={() => p.onDensity(d)}>{d === 'compact' ? 'Small' : d === 'balanced' ? 'Medium' : 'Large'}</button>
                ))}
              </div>
              {p.showSort && (
                <label className="view-sort">Sort by
                  <select className="sort" value={p.sort} onChange={e => p.onSort(e.target.value as Sort)}>
                    {SORT_KEYS.filter(s => !p.favMode || (s !== 'largest' && s !== 'smallest')).map(s => (
                      <option key={s} value={s}>{p.favMode && (s === 'newest' || s === 'oldest') ? `${SORT_LABELS[s]} (added)` : SORT_LABELS[s]}</option>
                    ))}
                  </select>
                </label>
              )}
              <Toggle on={p.details} onChange={p.onDetails}>Names on pictures</Toggle>
              <Toggle on={p.groupMonths} onChange={p.onGroupMonths}>Month headings</Toggle>
              <Toggle on={!p.foldersHidden} onChange={p.onFoldersHidden}>Board shelf</Toggle>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        {p.invite && <a className={`btn btn-primary${shake ? ' nudge' : ''}`} href="/gallery/boards?mode=uploads&upload=1" onClick={used} title="Add your own pictures and videos"><Upload size={18} /> Upload</a>}
        {p.showAdminTools && (
          <span className="ghead-admin" data-tour="manage">
            {p.onViewAs && <button type="button" className="btn" onClick={p.onViewAs} title="See this the way other people see it"><Eye size={18} /> Preview</button>}
            <button type="button" className="btn" onClick={p.onSelect} disabled={!p.canSelect}><CheckSquare size={18} /> Select</button>
            {p.canUpload && <button type="button" className="btn btn-primary" onClick={p.onUpload}><Upload size={18} /> Upload</button>}
          </span>
        )}
      </div>
    </header>
  );
}
