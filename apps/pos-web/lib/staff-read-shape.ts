export function isDataRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isRecordList(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every(isDataRecord);
}

export function isOptionalRecordList(value: unknown): boolean {
  return value == null || isRecordList(value);
}
