import { Compass, Heart, MoreHorizontal, Sparkles, Upload } from 'lucide-react';
import type { TourStep } from '../components/Tour';
import type { Item, Me } from './types';

const TILE = '.home .cell:not(.locked)';
const viewerOpen = () => !!document.querySelector('.lb');
const closeViewer = () => { if (viewerOpen()) document.querySelector<HTMLElement>('.lb-back')?.click(); };

/** The home tour. Steps whose target isn't on the page (no boards for view-only accounts, no admin…) skip themselves. */
export function galleryTour(me: Me, items: Item[]): TourStep[] {
  const fan = items.filter(i => i.media === 'image' && !i.locked && i.thumb).slice(0, 5);
  const admin = me.role === 'admin';
  return [
    {
      id: 'hello', title: `Hello, ${me.username}`, nextLabel: 'Show me around', before: closeViewer,
      body: (
        <>
          {fan.length > 2 && <div className="tour-fan" aria-hidden>{fan.map((it, i) => <i key={it.id} style={{ backgroundImage: `url("${it.thumb}")`, transform: `rotate(${(i - (fan.length - 1) / 2) * 13}deg)`, animationDelay: `${120 + i * 70}ms` }} />)}</div>}
          <p>I’ll light up one thing at a time and tell you what it does. It takes about two minutes, and twice you’ll get to try it yourself.</p>
        </>
      )
    },
    { id: 'shelf', target: '[data-tour="shelf"]', title: 'Your folders', body: <p>Every folder you can open sits on this shelf. A folder with a lock asks for its code once, then stays open for you.</p> },
    { id: 'reel', target: '[data-tour="reel"]', title: 'Today’s reel', body: <p>Ten pictures you’ve never opened, played like a story. There’s a new set every day.</p> },
    { id: 'chips', target: '[data-tour="chips"]', title: 'Quick filters', body: <p><b>For you</b> learns from what you like. Anything new, your favourites and every tag are one press away here.</p> },
    { id: 'search', target: '[data-tour="search"]', title: 'Find anything', body: <p>Type a name, folder or tag. Or press <b><Sparkles size={16} /> Describe</b> and say what’s in the picture, like “boat at sunset”.</p> },
    {
      id: 'tile', target: TILE, peek: true, title: 'Pictures have shortcuts',
      body: me.restricted
        ? <p>Point at a picture to find the <Heart size={17} />. It keeps the picture in your Favourites.</p>
        : <p>Point at a picture and press <b>Save</b> to put it on a board. The <Heart size={17} /> keeps it in Favourites, and <MoreHorizontal size={17} /> has the rest.</p>
    },
    {
      id: 'open', target: TILE, title: 'Now open one', body: <p>Press the picture in the light.</p>,
      until: viewerOpen, doIt: { label: 'Open it for me', run: () => document.querySelector<HTMLElement>(`${TILE} .tile-activate`)?.click() }
    },
    { id: 'actions', target: '[data-tour="viewer-actions"]', title: 'Everything about this picture', body: <p>Like it, hide what’s not for you, or share it{me.restricted ? '' : ' with a link that stops working after 10 minutes'}. Details, tags and comments are just below.</p> },
    { id: 'more', target: '[data-tour="more-like"]', title: 'Follow what you like', body: <p>Keep scrolling and press anything that catches your eye. Your path stays at the top as a <b>trail</b>, so you can always walk back.</p> },
    {
      id: 'back', target: '[data-tour="viewer-back"]', title: 'Go back', body: <p>Press the arrow, or the Esc key.</p>,
      until: () => !viewerOpen(), doIt: { label: 'Do it for me', run: closeViewer }
    },
    { id: 'create', target: '[data-tour="create"]', title: 'Make something', before: closeViewer, body: <p>Start a board or add your own pictures. New boards are private until you decide otherwise.</p> },
    { id: 'boards', target: '[data-tour="boards"]', title: 'Your boards live here', body: <p>Collect pictures by idea instead of by folder, then keep a board to yourself, invite people, or publish it to members.</p> },
    { id: 'bell', target: '[data-tour="bell"]', title: 'What’s new', body: <p>New pictures, replies to your comments, and anyone who writes <b>@{me.username}</b>.</p> },
    { id: 'theme', target: '[data-tour="theme"]', live: true, title: 'Light table or darkroom', body: <p>Go ahead, press it. The gallery remembers your choice, and Auto (in your menu) follows your device.</p> },
    { id: 'you', target: '[data-tour="you"]', title: 'Your menu', body: <p>Your password, your devices, light and dark, and signing out.</p> },
    ...(admin ? [
      { id: 'inbox', target: '[data-tour="inbox"]', title: 'Your inbox', body: <p>What you send from Grok or X waits here, and only you see it. Select the files, then <b>File them</b> into a folder.</p> },
      { id: 'manage', target: '[data-tour="manage"]', title: 'Look after the pictures', body: <p><b>Select</b> moves, tags, locks or trashes many files at once. Inside a folder you also get <b><Upload size={16} /> Upload</b>.</p> },
      { id: 'admin', target: '[data-tour="admin"]', title: 'Run the gallery', body: <p>Members, reports, duplicates, backups and a health check. It has a short tour of its own.</p> }
    ] satisfies TourStep[] : []),
    {
      id: 'done', title: 'It’s all yours',
      body: <p><Compass size={17} /> Lost later on? <b>Help</b> has “Show me around”, and <kbd>?</kbd> lists every keyboard shortcut.</p>,
      ...(me.restricted ? {} : { link: { href: '/gallery/boards?tour=1', label: 'See boards next' } })
    }
  ];
}
