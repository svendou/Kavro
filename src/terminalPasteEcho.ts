// Readline wraps pasted text in SGR 7/27, sometimes restarting the pair at a
// screen wrap. Remove the pairs only when the entire line matches our paste.
const reverseOn = "\x1b[7m";
const reverseOff = "\x1b[27m";
const wrap = reverseOff + reverseOn;

const maxLineBytes = 8192;

function bytesToString(bytes: Uint8Array) {
  let text = "";
  for (let offset = 0; offset < bytes.length; offset += maxLineBytes) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + maxLineBytes));
  }
  return text;
}

const stringToBytes = (text: string) => Uint8Array.from(text, (byte) => byte.charCodeAt(0));
const foldSpaces = (line: string) => line.replace(/ +/g, " ");

export function createPasteEcho(write: (bytes: Uint8Array) => void) {
  const lines = new Map<string, number>();
  const tabbedLines = new Map<string, number>();
  let buffered = "";
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clear() {
    clearTimeout(timer);
    lines.clear();
    tabbedLines.clear();
    if (!buffered) return;
    const tail = buffered;
    buffered = "";
    write(stringToBytes(tail));
  }

  function expect(text: string) {
    clear();
    const encoder = new TextEncoder();
    for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
      const expanded = line.replaceAll("\t", " ");
      if (!expanded || expanded.length > maxLineBytes || /\p{Cc}/u.test(expanded)) continue;
      const index = line.includes("\t") ? tabbedLines : lines;
      const key = bytesToString(encoder.encode(index === tabbedLines ? foldSpaces(expanded) : expanded));
      if (key.length <= maxLineBytes) index.set(key, (index.get(key) ?? 0) + 1);
    }
    if (lines.size || tabbedLines.size) timer = setTimeout(clear, 2000);
  }

  function matchLine(source: string, start: number) {
    let offset = start + reverseOn.length;
    let rawLine = "";
    let matched: { rawLine: string; index: Map<string, number>; key: string; end: number } | undefined;
    while (rawLine.length <= maxLineBytes) {
      const escape = source.indexOf("\x1b", offset);
      const part = source.slice(offset, escape < 0 ? undefined : escape);
      if (!part && escape >= 0) return matched;
      rawLine += part;
      if (rawLine.length > maxLineBytes || /[\r\n]/.test(rawLine)) return matched;
      // Readline uses NUL padding on some wrapped lines and expands tabs.
      const line = rawLine.replaceAll("\x00", "");
      const folded = tabbedLines.size ? foldSpaces(line) : line;
      if (escape >= 0 && source.startsWith(reverseOff, escape)) {
        const index = lines.has(line) ? lines : tabbedLines;
        const key = index === lines ? line : folded;
        if (index.has(key)) matched = { rawLine, index, key, end: escape + reverseOff.length };
      }
      const tail = escape >= 0 ? source.slice(escape) : "";
      const mightWrap = wrap.startsWith(tail) || tail.startsWith(wrap);
      if (!mightWrap) return matched;
      const matchedCurrentRun = matched?.rawLine === rawLine;
      const hasPrefix = (index: Map<string, number>, prefix: string) => {
        for (const expected of index.keys()) {
          if (expected.startsWith(prefix) && (!matchedCurrentRun || expected.length > prefix.length)) return true;
        }
        return false;
      };
      if (!hasPrefix(lines, line) && !hasPrefix(tabbedLines, folded)) return matched;
      if (tail.length < wrap.length) return "partial";
      offset = escape + wrap.length;
    }
    return matched;
  }

  function filter(text: string) {
    const source = buffered + text;
    buffered = "";
    let start = 0;
    let result = "";
    while (start < source.length) {
      if (!lines.size && !tabbedLines.size) return result + source.slice(start);
      const marker = source.indexOf(reverseOn, start);
      if (marker === -1) {
        let partial = Math.min(reverseOn.length - 1, source.length - start);
        while (partial && !reverseOn.startsWith(source.slice(-partial))) partial--;
        if (partial) buffered = source.slice(-partial);
        return result + source.slice(start, source.length - partial);
      }
      result += source.slice(start, marker);
      const match = matchLine(source, marker);
      if (match === "partial") {
        buffered = source.slice(marker);
        return result;
      }
      if (match) {
        const count = match.index.get(match.key) ?? 1;
        if (count === 1) match.index.delete(match.key);
        else match.index.set(match.key, count - 1);
        result += match.rawLine;
        start = match.end;
      } else {
        result += reverseOn;
        start = marker + reverseOn.length;
      }
    }
    return result;
  }
  return {
    expect,
    filter: (bytes: Uint8Array) => lines.size || tabbedLines.size ? stringToBytes(filter(bytesToString(bytes))) : bytes,
    clear,
  };
}
