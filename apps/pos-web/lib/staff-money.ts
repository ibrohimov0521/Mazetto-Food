const wholeMoney = new Intl.NumberFormat("uz-UZ");
const transferMoney = new Intl.NumberFormat("uz-UZ", { maximumFractionDigits: 2 });

export function formatStaffWholeMoney(value: number | string): string {
  return wholeMoney.format(Math.round(Number(value || 0))) + " so'm";
}

export function formatStaffTransferMoney(value: number | string): string {
  return transferMoney.format(Number(value)) + " so'm";
}
