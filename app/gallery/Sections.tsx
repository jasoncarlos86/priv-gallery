'use client';

import { useState, type JSX } from 'react';
import { CheckSquare, SquareX } from 'lucide-react';
import Masonry from './Masonry';
import LockedStrip from './LockedStrip';
import { GroupTools } from './GroupSheets';
import type { Density, Item, View } from './types';
import './groups.css';

export type Section = {
  key: string;
  label: string;
  start: number;
  items: Item[];
  groupId?: string;
  groupLocked?: boolean;
  note?: string;
};

function monthLabel(ym: string): string {
  const d = new Date(`${ym}-01T12:00:00`);
  return Number.isNaN(d.getTime()) ? ym : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

/** Headings: the folder's own groups first (when it has any), then months. */
export function buildSections(items: Item[], o: { dated: boolean; isInbox: boolean; groupMonths?: boolean }): Section[] {
  if (!o.dated) return [{ key: 'all', label: '', start: 0, items }];
  const out: Section[] = [];
  items.forEach((it, i) => {
    const key = it.groupId ? `g:${it.groupId}` : o.groupMonths === false ? 'ungrouped' : it.created ? it.created.slice(0, 7) : 'undated';
    const last = out[out.length - 1];
    if (last && last.key === key) { last.items.push(it); return; }
    const label = it.groupId ? it.group || 'Group' : key === 'ungrouped' ? '' : key === 'undated' ? 'Undated' : monthLabel(key);
    out.push({
      key, label, start: i, items: [it],
      groupId: it.groupId, groupLocked: it.groupLocked,
      note: (it as Item & { groupNote?: string }).groupNote
    });
  });
  // in a folder with groups, say plainly which month headings are "not in a group"
  if (!o.isInbox && out.some(s => s.groupId)) {
    out.forEach(s => { if (!s.groupId) s.label = s.label ? `${s.label} · not in a group` : 'Ungrouped'; });
  }
  return out;
}

/** A group's description: two lines, tap to read all of it. */
function GroupNote({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <p className={`gnote${open ? ' open' : ''}`} onClick={() => setOpen(true)} title={open ? undefined : 'Tap to read it all'}>
      {text}
    </p>
  );
}

/** The grid itself: each heading with its files; locked ones (for this person) as one faded row. */
export default function Sections(p: {
  sections: Section[];
  view: View;
  density: Density;
  isAdmin: boolean;
  isInbox: boolean;
  renderCell: (it: Item, index: number, ratio?: number) => JSX.Element;
  onLockGroup: (id: string, name: string) => void;
  onChanged: () => void;
  onError: (msg: string) => void;
  onUnlock: (it: Item) => void;
  /** Set when whole headings can be picked at once. */
  selected?: Set<string>;
  onSelectSection?: (g: Section, on: boolean) => void;
}) {
  const groupIds = p.sections.filter(g => g.groupId).map(g => g.groupId as string);

  return (
    <>
      {p.sections.map(g => {
        const openItems: Item[] = [];
        const openIdx: number[] = [];
        const lockedItems: Item[] = [];
        g.items.forEach((it, i) => {
          if (it.locked) lockedItems.push(it);
          else { openItems.push(it); openIdx.push(g.start + i); }
        });

        const all = !!p.selected && g.items.every(i => p.selected!.has(i.id));
        return (
          <section key={`${g.key}-${g.start}`} className="mgroup">
            {g.label && (
              <h2 className="mhead">
                {g.label}
                {g.groupId && <span className="gcount">{g.items.length}</span>}
                {p.onSelectSection && (
                  <button type="button" className="btn gpick" aria-pressed={all} onClick={() => p.onSelectSection!(g, !all)}>
                    {all ? <><SquareX size={16} /> Unselect</> : <><CheckSquare size={16} /> Select {g.groupId ? 'set' : 'these'}</>}
                  </button>
                )}
                {p.isAdmin && g.groupId && !p.isInbox && (
                  <GroupTools
                    id={g.groupId}
                    name={g.label}
                    first={groupIds[0] === g.groupId}
                    last={groupIds[groupIds.length - 1] === g.groupId}
                    locked={!!g.groupLocked}
                    onLock={() => p.onLockGroup(g.groupId as string, g.label)}
                    onChanged={p.onChanged}
                    onError={p.onError}
                  />
                )}
              </h2>
            )}
            {g.note && <GroupNote text={g.note} />}
            {openItems.length > 0 && (p.view === 'masonry' ? (
              <Masonry density={p.density} items={openItems} render={(it, i, r) => p.renderCell(it, openIdx[i], r)} />
            ) : (
              <div className={p.view === 'list' ? 'grid media-list' : 'grid'}>{openItems.map((it, i) => p.renderCell(it, openIdx[i]))}</div>
            ))}
            {lockedItems.length > 0 && <LockedStrip items={lockedItems} onUnlock={p.onUnlock} />}
          </section>
        );
      })}
    </>
  );
}