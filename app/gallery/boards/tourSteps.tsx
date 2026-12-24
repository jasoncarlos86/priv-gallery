import type { TourStep } from '../../components/Tour';

export const boardsTour: TourStep[] = [
  { id: 'boards', title: 'Boards collect ideas', nextLabel: 'Take a look', body: <p>Gallery boards are the ones everyone shares. These are your own: put a picture here because you like it. The same picture can be on as many boards as you want, and nothing gets copied.</p> },
  { id: 'cards', target: '[data-tour="board-cards"]', title: 'Your boards', body: <p>Open one to arrange it, pick its cover, or pin favourites to the top.</p> },
  { id: 'new', target: '[data-tour="new-board"]', title: 'Start a new one', body: <p>All it needs is a name. It’s private unless you invite people or publish it.</p> },
  { id: 'tabs', target: '[data-tour="board-tabs"]', title: 'More to explore', body: <p><b>My uploads</b> is your own private space for pictures. <b>Discover</b> and <b>Community</b> show what members chose to publish, and <b>Activity</b> tells you who liked or commented.</p> },
  { id: 'end', title: 'That’s boards', body: <p>Back in the gallery, press <b>Save</b> on any picture. It goes to the board you used last, and you can change it from the message that appears.</p>, link: { href: '/gallery', label: 'Find something to save' }, nextLabel: 'Stay here' }
];
