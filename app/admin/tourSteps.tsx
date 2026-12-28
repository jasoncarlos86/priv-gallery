import type { TourStep } from '../components/Tour';

export const adminTour: TourStep[] = [
  { id: 'admin', title: 'This is the back room', nextLabel: 'Show me', body: <p>Only you can see these pages. Here’s where things are, in four stops.</p> },
  { id: 'nav', target: '[data-tour="admin-nav"]', title: 'Everything by job', body: <p><b>Users</b> decides who sees what. <b>Duplicates</b> finds copies. <b>Insights</b> shows who comes, when, and where they go. <b>Settings</b> holds boards, locks, tags, sign-ups and backups.</p> },
  { id: 'tasks', target: '[data-tour="shortcuts"]', title: 'The four things you’ll do most', body: <p>File what was sent in, clear out copies, approve new people, and download a backup.</p> },
  { id: 'stats', target: '[data-tour="stats"]', title: 'How the gallery is doing', body: <p>Anything that needs you turns red. Press a card to go to the details.</p> },
  { id: 'health', title: 'It looks after itself', body: <p>Expired accounts, old trash and leftover records are cleaned up every night. The <b>Health</b> button shows the last time that ran, and whether everything is connected.</p>, link: { href: '/admin/settings?tab=system&sub=health', label: 'Open Health' } }
];
