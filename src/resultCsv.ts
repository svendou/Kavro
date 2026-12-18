function csvField(value: string | null) {
  const text = value ?? "";
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function resultCsv({ columns, rows }: { columns: string[]; rows: (string | null)[][] }) {
  return [columns, ...rows].map((row) => row.map(csvField).join(",")).join("\r\n");
}
