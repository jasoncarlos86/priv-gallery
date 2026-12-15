import { redirect } from 'next/navigation';

// Insights now live on the Dashboard and each user's profile.
export default function InsightsMoved() {
  redirect('/admin');
}