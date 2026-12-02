export const VN_OFFSET_MS = 7 * 3600 * 1000;

export function getVietnamDateAndHour(nowMs = Date.now()): {
  dateKey: string;
  dateLabel: string;
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  const vn = new Date(nowMs + VN_OFFSET_MS);
  const year = vn.getUTCFullYear();
  const month = vn.getUTCMonth() + 1;
  const day = vn.getUTCDate();
  const hour = vn.getUTCHours();
  const minute = vn.getUTCMinutes();
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return {
    dateKey: `${year}-${mm}-${dd}`,
    dateLabel: `${dd}/${mm}/${year}`,
    year,
    month,
    day,
    hour,
    minute,
  };
}

export function getTodayVnYmd(nowMs = Date.now()): string {
  return getVietnamDateAndHour(nowMs).dateKey;
}

export function formatYmdToDmy(ymd: string): string {
  const parts = ymd.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : ymd;
}

export function vnMidnightUtcMs(year: number, monthIndex0: number, day: number): number {
  return Date.UTC(year, monthIndex0, day, 0, 0, 0, 0) - VN_OFFSET_MS;
}

export function getChallengeDayEndIso(
  dateLabel?: string | null,
  unlockDateIso?: string | null
): string {
  if (dateLabel && /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(dateLabel.trim())) {
    const [dd, mm, yyyy] = dateLabel.trim().split('/').map(Number);
    const endMs = Date.UTC(yyyy, mm - 1, dd, 17, 0, 0, 0);
    return new Date(endMs).toISOString();
  }
  const unlockMs = unlockDateIso ? new Date(unlockDateIso).getTime() : Date.now();
  const d = new Date(unlockMs + VN_OFFSET_MS);
  const nextVnMidnightUtc = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate() + 1,
    17,
    0,
    0,
    0
  );
  return new Date(nextVnMidnightUtc).toISOString();
}
