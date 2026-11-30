const moneyFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const wholeMoney = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export const money = (value) => (Number.isFinite(value) ? moneyFormat.format(value) : "—");
export const roundMoney = (value) => (Number.isFinite(value) ? wholeMoney.format(value) : "—");

// Prices under $1 need more decimals to show any movement.
export function price(value) {
  if (!Number.isFinite(value)) return "—";
  if (value < 1) return `$${value.toFixed(4)}`;
  return moneyFormat.format(value);
}

export const percent = (value, digits = 2) => (Number.isFinite(value) ? `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(digits)}%` : "—");
export const tone = (value) => (!Number.isFinite(value) || value === 0 ? "flat" : value > 0 ? "up" : "down");

export function holding(bars, granularity) {
  const hours = (bars * granularity) / 3600;
  return hours < 48 ? `${hours.toFixed(hours < 10 ? 1 : 0)} h` : `${(hours / 24).toFixed(1)} days`;
}

export function timeAgo(iso) {
  const seconds = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (seconds < 45) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
}

export const shortDate = (seconds) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(seconds * 1000));
