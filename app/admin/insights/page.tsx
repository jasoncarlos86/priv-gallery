'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, CircleAlert, CircleCheck, Download, Info, RefreshCw } from 'lucide-react';
import type { Person, Report } from '@/lib/insight-report';
import { hourName, type Finding } from '@/lib/insight-rules';
import { api, Avatar, fmtBytes } from '../_lib/ui';
import { Columns, day, Empty, FlowChart, Hours, many, mins, n1, Panel, pct, Presence, Rows, stay, WeekMap } from './charts';
import './insights.css';

const TABS = [['overview', 'Overview'], ['people', 'People and habits'], ['paths', 'Paths'], ['boards', 'Boards and pictures'], ['system', 'System']] as const;
type Tab = (typeof TABS)[number][0];

export default function InsightsPage() {
  const [tab, setTab] = useState<Tab>('overview');
  const [days, setDays] = useState(30);
  const [r, setR] = useState<Report | null>(null);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState('');

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (TABS.some(([k]) => k === t)) setTab(t as Tab);
  }, []);
  const go = (t: Tab) => {
    setTab(t);
    window.history.replaceState(window.history.state, '', t === 'overview' ? '/admin/insights' : `/admin/insights?tab=${t}`);
    window.scrollTo({ top: 0 });
  };

  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    setBusy(true); setErr('');
    api<Report>(`/api/admin/report?days=${days}`).then(d => { if (live) setR(d); }).catch(e => { if (live) setErr((e as Error).message); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [days, again]);

  return (
    <main className="wrap">
      <div className="top">
        <h1>Insights</h1>
        <button className="btn btn-ic" style={{ marginLeft: 'auto' }} onClick={() => setAgain(n => n + 1)} disabled={busy}><RefreshCw size={15} /> {busy ? 'Working…' : 'Refresh'}</button>
      </div>
      <div className="in-bar">
        <div className="tabs" role="tablist" aria-label="Parts of the report">
          {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className="tab" onClick={() => go(k)}>{l}</button>)}
        </div>
        <div className="right" role="group" aria-label="Period">
          {[7, 30, 90].map(d => <button key={d} className="chip" aria-pressed={days === d} onClick={() => setDays(d)}>{d} days</button>)}
        </div>
      </div>
      {err && <p className="gm-err" role="alert">{err}</p>}
      {!r && !err && <p className="muted">Reading the last {days} days…</p>}
      {r && (
        <div className={busy ? 'in-busy' : undefined}>
          {r.cut && <p className="muted in-note">There is more in this period than the paths can read at once, so paths use the newest 20,000 entries. Everything else is complete.</p>}
          {tab === 'overview' && <Overview r={r} go={go} />}
          {tab === 'people' && <People r={r} />}
          {tab === 'paths' && <Paths r={r} />}
          {tab === 'boards' && <Boards r={r} />}
          {tab === 'system' && <System r={r} />}
        </div>
      )}
    </main>
  );
}

/* ---------- overview ---------- */

const ICON = { watch: CircleAlert, good: CircleCheck, info: Info };

function Change({ now, then }: { now: number; then: number | null | undefined }) {
  if (then === undefined || then === null) return null;
  if (!then) return <>nothing the period before</>;
  const c = Math.round(((now - then) / then) * 100);
  return <><span className="chg">{c > 0 ? '▲' : c < 0 ? '▼' : ''} {c ? `${Math.abs(c)}%` : 'same'}</span> {c > 0 ? 'more than' : c < 0 ? 'less than' : 'as'} the period before</>;
}

function Overview({ r, go }: { r: Report; go: (t: Tab) => void }) {
  const t = r.totals, b = r.before ?? undefined;
  return (
    <>
      <div className="stats">
        <div className="stat"><span className="k">Visits</span><span className="v">{n1(t.visits)}</span><span className="s">{b && b.visits !== null ? <Change now={t.visits} then={b.visits} /> : `on ${many(r.daily.filter(d => d.visits).length, 'day')}`}</span></div>
        <div className="stat"><span className="k">People who came</span><span className="v">{t.people}</span><span className="s">of {t.signedUp} with an account</span></div>
        <div className="stat"><span className="k">Usual visit</span><span className="v">{stay(t.typical)}</span><span className="s">{n1(t.perVisit)} pictures opened on average</span></div>
        <div className="stat"><span className="k">Pictures opened</span><span className="v">{n1(t.opened)}</span><span className="s"><Change now={t.opened} then={b?.opened} /></span></div>
        <div className="stat"><span className="k">Time on pictures</span><span className="v">{mins(t.minutes)}</span><span className="s"><Change now={t.minutes} then={b?.minutes} /></span></div>
      </div>
      <p className="muted in-note">
        A visit ends after 30 minutes without doing anything. Your own browsing is never counted.
        {(r.flowSince === null || r.flowSince > r.today - r.days + 1) && ` Visits where nobody opened a picture are counted ${r.flowSince === null ? 'from now on' : `since ${day(r.flowSince)}`}.`}
        {!r.comparable && (r.days === 90 ? ' History is kept for 90 days, so there is no earlier period to compare with.' : ' There isn’t enough history yet to compare with the period before.')}
      </p>
      <div className="in-grid">
        <Panel title="What stands out" wide>
          {r.findings.length ? (
            <ul className="in-say">
              {r.findings.map((f: Finding, i) => {
                const I = ICON[f.tone];
                return <li key={i} className={f.tone}><button onClick={() => go(f.tab)}><I size={20} /><span>{f.text}</span><ChevronRight size={18} className="muted" /></button></li>;
              })}
            </ul>
          ) : <Empty>Not enough has happened in these {r.days} days to draw conclusions. This fills up as people visit.</Empty>}
        </Panel>
        <Panel title="Visits per day">
          <Columns label={`Visits per day for ${r.days} days`} rows={r.daily.map(d => ({ key: day(d.day), n: d.visits, tip: `${day(d.day, true)}: ${many(d.visits, 'visit')}, ${many(d.people, 'person', 'people')}` }))} />
        </Panel>
        <Panel title="How long they stay"><Rows rows={r.lengths.map(l => ({ name: l.label, n: l.n, text: many(l.n, 'visit') }))} /></Panel>
        <Panel title="When they come" note={r.tz === 'UTC' ? 'Times are UTC. Set GALLERY_TZ in Vercel, for example Asia/Karachi, to see them in your own time.' : `Times are ${r.tz.replace(/_/g, ' ')}.`} wide><WeekMap grid={r.grid} /></Panel>
      </div>
    </>
  );
}

/* ---------- people ---------- */

const STATE: Record<Person['state'], [string, string]> = {
  regular: ['Regular', 'good'], new: ['New', 'good'], back: ['Came back', 'good'], 'now and then': ['Now and then', ''], quiet: ['Gone quiet', 'watch'], never: ['No visits yet', 'watch']
};

/** Someone's habits in one or two sentences. */
function habits(p: Person, days: number): string {
  if (!p.visits) return p.state === 'never' ? 'No visit on record in the last 90 days.' : `Nothing in these ${days} days.`;
  const s: string[] = [];
  const time = p.peak && p.peak.share >= 0.35 ? `mostly between ${hourName(p.peak.from)} and ${hourName((p.peak.from + 3) % 24)}` : p.visits >= 4 ? 'at no fixed time' : '';
  const when = p.weekend === null ? '' : p.weekend >= 0.6 ? ', usually at the weekend' : p.weekend <= 0.12 ? ', on working days' : '';
  s.push(`Came on ${many(p.activeDays, 'day')}${time ? `, ${time}` : ''}${when}. A usual visit lasts ${stay(p.typical)}.`);
  const all = p.media.image + p.media.video + p.media.other;
  if (all >= 5) {
    const v = p.media.video / all;
    s.push(`Opens ${v >= 0.7 ? 'mostly videos' : v <= 0.15 ? 'mostly pictures' : 'both pictures and videos'}${p.boards[0] ? `, most of all from ${p.boards[0].name}` : ''}.`);
  }
  return s.join(' ');
}

function save(name: string, rows: (string | number)[][]) {
  const cell = (x: string | number) => { const s = String(x); return `"${(/^[=+\-@\t\r]/.test(s) && typeof x === 'string' ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function People({ r }: { r: Report }) {
  if (!r.people.length) return <Empty>Nobody has an account yet.</Empty>;
  const here = r.people.filter(p => p.visits), prev = r.before !== null && r.before.visits !== null;
  const file = () => save(`people-${r.days}-days.csv`, [
    ['Person', 'State', 'Visits', 'Days here', 'Usual visit (min)', 'Pictures opened', 'Time on pictures (min)', 'Likes', 'Saved', 'Comments', 'Dislikes', 'Links made', 'Favourite board', 'Last here'],
    ...r.people.map(p => [p.name, STATE[p.state][0], p.visits, p.activeDays, Math.round(p.typical), p.opened, Math.round(p.minutes), p.likes, p.saved, p.comments, p.dislikes, p.shares, p.boards[0]?.name ?? '', p.lastDay === null ? '' : new Date(p.lastDay * 86_400_000).toISOString().slice(0, 10)])
  ]);
  return (
    <>
      <div className="in-grid" style={{ marginBottom: 14 }}>
        <Panel title="Comings and goings" note="Each square is a day. Darker means more visits that day." wide>
          <Presence people={r.people} from={r.today - r.days + 1} />
        </Panel>
        <Panel title="Side by side" wide>
          <div className="in-table-box">
            <table className="in-table">
              <thead><tr><th>Person</th><th>Visits</th>{prev && <th>Before</th>}<th>Days here</th><th>Usual visit</th><th>Opened</th><th>Time</th><th>Likes</th><th>Saved</th><th>Comments</th><th>Links</th><th>Last here</th></tr></thead>
              <tbody>{r.people.map(p => (
                <tr key={p.name}><td><Link href={`/admin/users/${encodeURIComponent(p.name)}`}>{p.name}</Link></td><td>{p.visits}</td>{prev && <td>{p.before}</td>}<td>{p.activeDays}</td><td>{p.visits ? stay(p.typical) : '–'}</td><td>{n1(p.opened)}</td><td>{mins(p.minutes)}</td><td>{p.likes}</td><td>{p.saved}</td><td>{p.comments}</td><td>{p.shares}</td><td>{p.lastDay === null ? '–' : p.lastDay === r.today ? 'today' : day(p.lastDay)}</td></tr>
              ))}</tbody>
            </table>
          </div>
          <div><button className="btn btn-ic" onClick={file}><Download size={15} /> Download as a spreadsheet</button></div>
        </Panel>
      </div>
      <div className="in-people" style={{ marginBottom: 14 }}>
        {r.people.map(p => (
          <article key={p.name} className="in-person">
            <header>
              <Avatar name={p.name} />
              <h3><Link href={`/admin/users/${encodeURIComponent(p.name)}`}>{p.name}</Link></h3>
              <span className="state"><span className={`in-state ${STATE[p.state][1]}`}>{STATE[p.state][0]}</span></span>
            </header>
            <p>{habits(p, r.days)}</p>
            {p.visits > 0 && <>
              <dl className="in-facts">
                <div><dt>visits</dt><dd>{p.visits}</dd></div>
                <div><dt>opened</dt><dd>{n1(p.opened)}</dd></div>
                <div><dt>on pictures</dt><dd>{mins(p.minutes)}</dd></div>
                <div><dt>likes and saves</dt><dd>{p.likes + p.saved}</dd></div>
              </dl>
              <Hours hours={p.hours} />
              {p.boards.length > 0 && <Rows rows={p.boards.slice(0, 4).map(b => ({ name: b.name, n: b.n, text: `${n1(b.n)} opened` }))} />}
              {(p.devices.length > 0 || p.places.length > 0) && <p className="muted">{[p.devices.join(' and '), p.places.join(', ')].filter(Boolean).join(' · ')}</p>}
            </>}
          </article>
        ))}
      </div>
      <div className="in-grid">
        <Panel title="Do they keep coming?" note="Days here in each of the last 12 weeks.">
          <div className="in-table-box">
            <table className="in-table">
              <thead><tr><th>Person</th>{Array.from({ length: 12 }, (_, i) => <th key={i}>{i === 11 ? 'now' : i === 0 ? '−11' : ''}</th>)}</tr></thead>
              <tbody>{r.people.map(p => <tr key={p.name}><td>{p.name}</td>{p.weeks.map((w, i) => <td key={i} className={w ? '' : 'muted'}>{w || '·'}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </Panel>
        <Panel title="Similar taste" note="Of what one of them opened, how much the other opened too.">
          {r.pairs.length ? <Rows max={1} rows={r.pairs.map(p => ({ name: `${p.a} and ${p.b}`, n: p.share, text: `${pct(p.share)}, ${many(p.both, 'file')}` }))} />
            : <Empty>{here.length < 2 ? 'This needs at least two people who visited.' : 'No two people have opened enough of the same files yet.'}</Empty>}
        </Panel>
      </div>
    </>
  );
}

/* ---------- paths ---------- */

const clock = (s: number) => new Date(s * 1000).toLocaleString(undefined, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function Paths({ r }: { r: Report }) {
  const [by, setBy] = useState<'places' | 'boards'>(r.steps.visits ? 'places' : 'boards');
  const m = by === 'places' ? r.steps : r.opened;
  const s = r.steps;
  return (
    <div className="in-grid">
      <Panel title="Where they come from and where they go" wide
        note={by === 'places' ? 'Every visit from left to right: how it began, the places opened after that, and where it ended. The thicker the band, the more visits.'
          : 'Worked out from the pictures they opened: which board the first one was on, and which board came next.'}>
        <div className="tabs" style={{ margin: 0 }} role="group" aria-label="What to follow">
          <button className="chip" aria-pressed={by === 'places'} onClick={() => setBy('places')}>Places opened</button>
          <button className="chip" aria-pressed={by === 'boards'} onClick={() => setBy('boards')}>Boards of opened pictures</button>
        </div>
        {m.visits ? <FlowChart key={by} map={m.map} heads={by === 'places' ? ['Came from', 'First place', 'Then', 'Then', 'Then'] : ['First board', 'Then', 'Then', 'Then']} />
          : <Empty>{by === 'places' ? 'Places are recorded from the day this version went live. The first visits will show up here.' : 'Nobody opened a picture in this period.'}</Empty>}
        {by === 'places' && r.flowSince !== null && r.flowSince > r.today - r.days + 1 && <p className="muted" style={{ margin: 0 }}>Places have been recorded since {day(r.flowSince)}. For earlier visits, use “Boards of opened pictures”.</p>}
      </Panel>
      <Panel title="Most common moves" note="From one place straight to the next.">
        {s.moves.length ? <Rows rows={s.moves.map(x => ({ name: `${x.from} → ${x.to}`, n: x.n, text: `${x.n}×` }))} /> : <Empty>Nothing recorded yet.</Empty>}
      </Panel>
      <Panel title="How visits begin" note="Only the name of the site is kept, never the page.">
        {s.sources.length ? <Rows rows={s.sources.map(x => ({ name: x.name, n: x.n, text: many(x.n, 'visit') }))} /> : <Empty>Nothing recorded yet.</Empty>}
      </Panel>
      <Panel title="Places, one by one" note="“Ended here” is the share of stops where the visit finished." wide>
        {s.places.length ? (
          <div className="in-table-box"><table className="in-table">
            <thead><tr><th>Place</th><th>Times opened</th><th>People</th><th>Usual stay</th><th>Ended here</th></tr></thead>
            <tbody>{s.places.map(p => <tr key={p.name}><td>{p.name}</td><td>{p.stops}</td><td>{p.people}</td><td>{p.typical ? mins(p.typical / 60) : '–'}</td><td>{pct(p.left / p.stops)}</td></tr>)}</tbody>
          </table></div>
        ) : <Empty>Nothing recorded yet.</Empty>}
      </Panel>
      <Panel title="What they search for">
        {s.searches.length ? <Rows rows={s.searches.map(x => ({ name: x.text, sub: x.found === null ? undefined : `${n1(x.found)} found`, n: x.n, text: `${x.n}× by ${many(x.people, 'person', 'people')}` }))} /> : <Empty>No searches recorded yet.</Empty>}
      </Panel>
      <Panel title="Searched, and found nothing" note="Ideas for what to add, or for tags to put on files.">
        {s.emptySearches.length ? <Rows rows={s.emptySearches.map(x => ({ name: x.text, n: x.n, text: `${x.n}×` }))} /> : <Empty>{s.searches.length ? 'Every search found something.' : 'No searches recorded yet.'}</Empty>}
      </Panel>
      <Panel title="Latest visits, step by step" wide>
        {s.recent.length ? (
          <ul className="in-visits">{s.recent.map((v, i) => (
            <li key={i}>
              <div className="who"><strong>{v.user}</strong><span>{clock(v.at)}</span><span className="muted">{stay(v.minutes)} · {many(v.opened, 'picture')} opened · {v.src}</span></div>
              <div className="trail">{v.stops.map((x, j) => <span key={j}>{x.name}{x.note ? ` “${x.note}”` : ''}{x.seconds > 0 && <small>{mins(x.seconds / 60)}</small>}</span>)}</div>
            </li>
          ))}</ul>
        ) : <Empty>Visits appear here from the day this version went live.</Empty>}
      </Panel>
    </div>
  );
}

/* ---------- boards ---------- */

const KIND: Record<string, string> = { image: 'Pictures', video: 'Videos', audio: 'Sound', other: 'Other files' };

function Boards({ r }: { r: Report }) {
  const l = r.library;
  const [all, setAll] = useState(false);
  const rows = useMemo(() => (l ? (all ? l.boards : l.boards.slice(0, 15)) : []), [l, all]);
  if (!l) return <Empty>The library could not be read just now. Try Refresh in a minute.</Empty>;
  const file = () => save(`boards-${r.days}-days.csv`, [['Board', 'Files', 'Added', 'Files opened', 'Times opened', 'People', 'Time (min)', 'Likes', 'Biggest fans'], ...l.boards.map(b => [b.name, b.files, b.added, b.opened, b.views, b.people, Math.round(b.minutes), b.likes, b.fans.join('; ')])]);
  return (
    <>
      <div className="stats">
        <div className="stat"><span className="k">Library</span><span className="v">{n1(l.files)}</span><span className="s">files, {fmtBytes(l.bytes)}</span></div>
        <div className="stat"><span className="k">Opened by somebody</span><span className="v">{l.files ? pct(l.reached / l.files) : '0%'}</span><span className="s">{n1(l.reached)} files in {r.days} days</span></div>
        <div className="stat"><span className="k">Not opened</span><span className="v">{n1(l.files - l.reached)}</span><span className="s">files nobody opened</span></div>
        {l.focus !== null && <div className="stat"><span className="k">Favourites</span><span className="v">{pct(l.focus)}</span><span className="s">of openings go to the top tenth of opened files</span></div>}
      </div>
      <div className="in-grid">
        <Panel title="Board by board" note="“Reached” is how much of the board was opened by at least one person." wide>
          <div className="in-table-box"><table className="in-table">
            <thead><tr><th>Board</th><th>Files</th><th>Added</th><th>Reached</th><th>Opened</th><th>People</th><th>Time</th><th>Likes</th><th className="t">Biggest fans</th></tr></thead>
            <tbody>{rows.map(b => <tr key={b.name}><td>{b.name}</td><td>{n1(b.files)}</td><td>{b.added || '–'}</td><td>{b.files ? pct(b.opened / b.files) : '–'}</td><td>{n1(b.views)}</td><td>{b.people}</td><td>{b.minutes ? mins(b.minutes) : '–'}</td><td>{b.likes || '–'}</td><td className="t">{b.fans.join(', ') || '–'}</td></tr>)}</tbody>
          </table></div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {l.boards.length > 15 && <button className="btn" onClick={() => setAll(x => !x)}>{all ? 'Show fewer' : `Show all ${l.boards.length}`}</button>}
            <button className="btn btn-ic" onClick={file}><Download size={15} /> Download as a spreadsheet</button>
          </div>
        </Panel>
        <Panel title="Pictures or videos?" note="Times each file was opened, on average.">
          <Rows rows={l.media.map(m => ({ name: KIND[m.kind], sub: many(m.files, 'file'), n: m.files ? m.views / m.files : 0, text: m.files ? `${(m.views / m.files).toFixed(2)} per file, ${n1(m.views)} in all` : '' }))} />
        </Panel>
        <Panel title="Old or new?" note="Times each file was opened, by how long ago it was added.">
          <Rows rows={l.ages.filter(a => a.files).map(a => ({ name: a.label, sub: many(a.files, 'file'), n: a.views / a.files, text: `${(a.views / a.files).toFixed(2)} per file, ${n1(a.views)} in all` }))} />
        </Panel>
        <Panel title="How far videos are watched" note={r.videos.plays ? `${many(r.videos.plays, 'play')}; ${pct(r.videos.finished / r.videos.plays)} got through nearly all of it.` : undefined}>
          {r.videos.plays ? <Rows rows={r.videos.parts.map(p => ({ name: p.label, n: p.n, text: `${many(p.n, 'play')} (${pct(p.n / r.videos.plays)})` }))} /> : <Empty>No video was played in this period.</Empty>}
        </Panel>
        <Panel title="Do short videos do better?" note="How much of a video is watched, on average, by its length.">
          {r.videos.plays ? <Rows max={1} rows={r.videos.lengths.filter(x => x.plays).map(x => ({ name: x.label, sub: many(x.plays, 'play'), n: x.watched, text: pct(x.watched) }))} /> : <Empty>No video was played in this period.</Empty>}
        </Panel>
        <Panel title="Tags that draw people">
          {r.tags.length ? <Rows rows={r.tags.slice(0, 12).map(t => ({ name: `#${t.name}`, sub: many(t.people, 'person', 'people'), n: t.views, text: `${n1(t.views)} opened` }))} /> : <Empty>None of the opened files has a tag.</Empty>}
        </Panel>
        <Panel title="Files added per week" note="The last 12 weeks.">
          <Columns label="Files added per week" rows={l.weeks.map(w => ({ key: day(w.day), n: w.n, tip: `Week of ${day(w.day)}: ${many(w.n, 'file')}` }))} />
        </Panel>
      </div>
    </>
  );
}

/* ---------- system ---------- */

function System({ r }: { r: Report }) {
  const s = r.system;
  const list = (l: { name: string; n: number }[], one: string) => l.length ? <Rows rows={l.slice(0, 10).map(x => ({ ...x, text: many(x.n, one) }))} /> : <Empty>Nothing in this period.</Empty>;
  return (
    <>
      <div className="stats">
        <div className="stat"><span className="k">Sign-ins</span><span className="v">{s.signins}</span><span className="s">{s.failed ? `${s.failed} failed` : 'none failed'}</span></div>
        <div className="stat"><span className="k">Links shared</span><span className="v">{s.shares}</span><span className="s">opened {s.shareOpens} times</span></div>
        <div className="stat"><span className="k">Locks opened</span><span className="v">{s.unlocks}</span><span className="s">{s.unlockFails ? `${s.unlockFails} wrong codes` : 'no wrong codes'}</span></div>
        <div className="stat"><span className="k">New requests</span><span className="v">{s.signups}</span><span className="s">to join, and {many(s.reports, 'report')}</span></div>
      </div>
      <div className="in-grid">
        <Panel title="What they use">{list(s.devices, 'device')}</Panel>
        <Panel title="Where they are" note="Worked out from the internet connection, so it can be wrong.">{list(s.cities, 'device')}</Panel>
        <Panel title="Browsers">{list(s.browsers, 'device')}</Panel>
        <Panel title="Systems">{list(s.systems, 'device')}</Panel>
        <Panel title="What is kept" wide note={`Visits and paths are deleted after 90 days.${s.dbBytes ? ` The whole database is ${fmtBytes(s.dbBytes)}.` : ''}`}>
          <Rows rows={s.rows.map(x => ({ ...x, text: many(x.n, 'entry', 'entries') }))} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><Link className="btn" href="/admin/settings?tab=system&sub=health">Storage and limits</Link><Link className="btn" href="/admin/activity">Activity log</Link></div>
        </Panel>
      </div>
    </>
  );
}
