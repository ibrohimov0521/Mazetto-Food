/** Electron requires the Windows queue's internal name, not the display label. */
export function resolveInstalledPrintQueue(
  selectedName: string,
  installed: readonly { name: string; displayName?: string }[],
): string {
  const normalize = (value: string) => value.trim().toLocaleLowerCase();
  const key = normalize(selectedName);
  const byName = installed.filter((printer) => printer.name && normalize(printer.name) === key);
  const matches = byName.length > 0 ? byName : installed.filter((printer) =>
    printer.name && printer.displayName && normalize(printer.displayName) === key,
  );
  if (matches.length === 1) return matches[0]!.name;
  if (matches.length > 1) {
    throw new Error("Bir xil nomli bir nechta Windows printeri topildi. Chop etish sozlamalaridan aniq printerni tanlang.");
  }
  throw new Error("Saqlangan printer Windows’da topilmadi. Chop etish sozlamalaridan printerni qayta tanlang.");
}
