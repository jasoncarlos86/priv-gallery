'use client';

import ActivityPanel from '../_lib/activity-panel';

export default function ActivityPage() {
  return (
    <main className="wrap">
      <div className="top"><h1>Activity</h1></div>
      <ActivityPanel />
    </main>
  );
}