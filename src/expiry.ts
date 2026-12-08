export type ExpiryRenewal = { period: "monthly" | "yearly"; anchor: string };

export function localCalendarDate(date = new Date()) {
  const two = (value: number) => String(value).padStart(2, "0");
  return String(date.getFullYear()).padStart(4, "0") + "-" + two(date.getMonth() + 1) + "-" + two(date.getDate());
}

function monthLength(year: number, month: number) {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function parseDate(value: string) {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > monthLength(year, month)) return;
  return { year, month, day };
}

export function rollExpiry(expiresAt: string, renewal: ExpiryRenewal, today: string): string {
  if (expiresAt >= today || !parseDate(expiresAt)) return expiresAt;
  const interval = renewal.period === "monthly" ? 1 : renewal.period === "yearly" ? 12 : 0;
  const anchor = parseDate(renewal.anchor);
  const current = parseDate(today);
  if (!interval || !anchor || !current) return expiresAt;
  const anchorMonth = anchor.year * 12 + anchor.month - 1;
  const currentMonth = current.year * 12 + current.month - 1;
  const anchorDay = anchor.day;
  const monthEnd = anchorDay === monthLength(anchor.year, anchor.month);
  const monthIndex = anchorMonth + Math.max(1, Math.floor((currentMonth - anchorMonth) / interval)) * interval;
  function dateAt(index: number) {
    const year = Math.floor(index / 12);
    if (year > 9999) return;
    const month = index % 12 + 1;
    const last = monthLength(year, month);
    const day = monthEnd ? last : Math.min(anchorDay, last);
    return [String(year).padStart(4, "0"), String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
  }
  let next = dateAt(monthIndex);
  if (next && next < today) next = dateAt(monthIndex + interval);
  return next ?? expiresAt;
}
