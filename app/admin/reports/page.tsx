'use client';

import ReportsPanel from '../_lib/reports-panel';

export default function ReportsPage() {
  return (
    <main className="wrap">
      <div className="top"><h1>Reports</h1></div>
      <p className="muted" style={{ margin: '-4px 0 12px' }}>
        Users report from the flag button in the viewer. Closed reports stay here as history.
      </p>
      <ReportsPanel />
    </main>
  );
}