export function wrapEscPosPair(
  left: string,
  right: string,
  columns: number,
): string[] {
  const leftLines = wrapEscPosText(left, columns);
  const finalLine = leftLines.pop() ?? "";
  if (finalLine.length + right.length + 1 <= columns) {
    leftLines.push(
      finalLine + " ".repeat(columns - finalLine.length - right.length) + right,
    );
  } else {
    leftLines.push(
      finalLine,
      ...wrapEscPosText(right, columns).map((line) => line.padStart(columns)),
    );
  }
  return leftLines;
}

export function wrapEscPosText(
  value: string,
  columns: number,
  continuationIndent = "",
): string[] {
  const words = value.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const wordWidth = Math.max(1, columns - continuationIndent.length);
    const parts =
      word.length > wordWidth
        ? Array.from(
            { length: Math.ceil(word.length / wordWidth) },
            (_, index) =>
              word.slice(index * wordWidth, (index + 1) * wordWidth),
          )
        : [word];
    for (const part of parts) {
      const candidate = line
        ? line + " " + part
        : (lines.length > 0 ? continuationIndent : "") + part;
      if (candidate.length <= columns) line = candidate;
      else {
        if (line) lines.push(line);
        line = continuationIndent + part;
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}
