/**
 * Formats milliseconds into HH:MM:SS format, correctly handling runs > 1 hour.
 */
export function formatDurationHms(ms?: number | null): string {
  if (!ms || ms <= 0) return '00:00:00';
  const totSec = Math.floor(ms / 1000);
  const h = Math.floor(totSec / 3600);
  const m = Math.floor((totSec % 3600) / 60);
  const s = totSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Formats milliseconds into natural human-readable Turkish duration (e.g., "1 sa 12 dk 30 sn" or "45 sn").
 */
export function formatDurationHuman(ms?: number | null): string {
  if (!ms || ms <= 0) return '0 sn';
  const totSec = Math.floor(ms / 1000);
  const m = Math.floor(totSec / 60);
  const s = totSec % 60;
  if (m === 0) return `${s} sn`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  if (h === 0) return `${m} dk ${s} sn`;
  return `${h} sa ${remM} dk ${s} sn`;
}
