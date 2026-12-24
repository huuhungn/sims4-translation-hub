const viNumber = new Intl.NumberFormat('vi-VN');

/** 167237 -> "167.237". The locale is fixed: the server has no Vietnamese default and the browser may have another one. */
export function formatNumber(value: number): string {
  return viNumber.format(value);
}
