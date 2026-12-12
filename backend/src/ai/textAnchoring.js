const SPACE = /\s/u;
const HYPHENATED_LINE_BREAK = /(?<=[\p{L}])-[\t ]*\n[\t ]*(?=[\p{L}])/gu;

function normalizedCharacter(character) {
  if (/^[\u2022\u2023\u25aa\u25ab\u25cf\u25e6\u2043\u2219\u25a0\u25a1]$/u.test(character)) {
    return " ";
  }
  if (/^[\u2018\u2019\u201a\u201b\u2032\u2035]$/u.test(character)) return "'";
  if (/^[\u201c\u201d\u201e\u201f\u2033\u2036]$/u.test(character)) return "\"";
  if (/^[\u2010-\u2015\u2212\u2e3a\u2e3b\ufe58\ufe63\uff0d]$/u.test(character)) return "-";
  if (character === "\u00ad") return "";
  return character.toLocaleLowerCase("en");
}

function canonicalizeWithOffsets(source) {
  const entries = [];
  let sourceOffset = 0;
  for (const sourceCharacter of source) {
    const sourceEnd = sourceOffset + sourceCharacter.length;
    const compatibilityCharacter = sourceCharacter.normalize("NFKC");
    for (const character of compatibilityCharacter) {
      const normalized = normalizedCharacter(character);
      for (let index = 0; index < normalized.length; index += 1) {
        entries.push({ character: normalized[index], start: sourceOffset, end: sourceEnd });
      }
    }
    sourceOffset = sourceEnd;
  }

  const beforeHyphenation = entries.map(({ character }) => character).join("");
  const removed = new Set();
  for (const match of beforeHyphenation.matchAll(HYPHENATED_LINE_BREAK)) {
    for (let index = match.index; index < match.index + match[0].length; index += 1) {
      removed.add(index);
    }
  }

  const canonicalEntries = [];
  let offset = 0;
  for (const entry of entries) {
    if (removed.has(offset)) {
      offset += entry.character.length;
      continue;
    }
    if (SPACE.test(entry.character)) {
      const previous = canonicalEntries.at(-1);
      if (previous?.character === " ") previous.end = entry.end;
      else canonicalEntries.push({ character: " ", start: entry.start, end: entry.end });
    } else {
      canonicalEntries.push(entry);
    }
    offset += entry.character.length;
  }

  while (canonicalEntries[0]?.character === " ") canonicalEntries.shift();
  while (canonicalEntries.at(-1)?.character === " ") canonicalEntries.pop();
  return {
    text: canonicalEntries.map(({ character }) => character).join(""),
    offsets: canonicalEntries.map(({ start, end }) => ({ start, end })),
  };
}

export function findSourceTextSpan(source, quote) {
  if (typeof source !== "string" || typeof quote !== "string" || !quote.trim()) return null;
  const normalizedSource = canonicalizeWithOffsets(source);
  const normalizedQuote = canonicalizeWithOffsets(quote).text;
  if (!normalizedQuote) return null;
  const start = normalizedSource.text.indexOf(normalizedQuote);
  if (start < 0) return null;
  const first = normalizedSource.offsets[start];
  const last = normalizedSource.offsets[start + normalizedQuote.length - 1];
  return first && last ? { start: first.start, end: last.end, text: source.slice(first.start, last.end) } : null;
}

function tokenDice(left, right) {
  const leftTokens = left.match(/[\p{L}\p{N}]+/gu) || [];
  const rightTokens = right.match(/[\p{L}\p{N}]+/gu) || [];
  if (!leftTokens.length || !rightTokens.length) return 0;
  const counts = new Map();
  for (const token of leftTokens) counts.set(token, (counts.get(token) || 0) + 1);
  let overlap = 0;
  for (const token of rightTokens) {
    const count = counts.get(token) || 0;
    if (count > 0) {
      overlap += 1;
      counts.set(token, count - 1);
    }
  }
  return (2 * overlap) / (leftTokens.length + rightTokens.length);
}

function editSimilarity(left, right) {
  if (!left || !right) return 0;
  if (left === right) return 1;
  if (Math.abs(left.length - right.length) / Math.max(left.length, right.length) > 0.25) return 0;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1] + 1,
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return 1 - previous[right.length] / Math.max(left.length, right.length);
}

function candidateRanges(source) {
  const ranges = [];
  for (const match of source.matchAll(/[^\n.!?;]+(?:[.!?;]+|$)/gu)) {
    const start = match.index;
    const end = start + match[0].length;
    if (match[0].trim().length >= 24) ranges.push({ start, end });
  }
  const words = [...source.matchAll(/\S+/gu)];
  for (let index = 0; index < words.length; index += 1) {
    for (let size = 1; size <= 3; size += 1) {
      const last = words[index + size - 1];
      if (!last) break;
      const start = words[index].index;
      const end = last.index + last[0].length;
      if (end - start >= 24 && end - start <= 400) ranges.push({ start, end });
    }
  }
  return ranges;
}

export function findBestSourceTextSpan(source, quote, threshold = 0.9) {
  const normalizedQuote = canonicalizeWithOffsets(quote).text;
  const quoteTokens = normalizedQuote.match(/[\p{L}\p{N}]+/gu) || [];
  if (normalizedQuote.length < 24 || quoteTokens.length < 4 || normalizedQuote.length > 400) return null;

  let best = null;
  for (const range of candidateRanges(source)) {
    const text = source.slice(range.start, range.end);
    const normalizedCandidate = canonicalizeWithOffsets(text).text;
    if (!normalizedCandidate || normalizedCandidate.length > 400) continue;
    const tokenScore = tokenDice(normalizedQuote, normalizedCandidate);
    const editScore = editSimilarity(normalizedQuote, normalizedCandidate);
    const score = Math.max(editScore, tokenScore * 0.94 + editScore * 0.06);
    if (score >= threshold && (!best || score > best.score)) {
      best = { start: range.start, end: range.end, text, score };
    }
  }
  return best;
}

export function findBestSourceTextMatch(source, quote) {
  const exact = findSourceTextSpan(source, quote);
  if (exact) return { ...exact, method: "normalized_quote" };
  const fuzzy = findBestSourceTextSpan(source, quote);
  return fuzzy ? { ...fuzzy, method: "similar_sentence" } : null;
}
