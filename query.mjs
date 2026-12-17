const searchable = (value) => String(value ?? "").normalize("NFKC").toLowerCase();

export function searchTerms(query) {
  return searchable(query).trim().split(/\s+/u).filter(Boolean);
}

export function matchesTerms(values, terms) {
  const text = values.map(searchable).join(" ");
  return terms.every((term) => text.includes(term));
}

function countOccurrences(haystack, needle) {
  if (!haystack || !needle) return 0;
  let count = 0;
  let index = 0;
  while ((index = haystack.indexOf(needle, index)) !== -1) {
    count++;
    index += needle.length;
  }
  return count;
}

function boundaryMatch(haystack, needle) {
  let index = 0;
  while ((index = haystack.indexOf(needle, index)) !== -1) {
    const before = index === 0 ? " " : haystack[index - 1];
    const after = index + needle.length >= haystack.length ? " " : haystack[index + needle.length];
    if (!/[a-z0-9_]/u.test(before) && !/[a-z0-9_]/u.test(after)) return true;
    index += needle.length;
  }
  return false;
}

export function scoreSearchMatch({ title = "", text = "", salience = 0, pinned = false, active = true }, terms, rawQuery = "") {
  const normText = searchable(text);
  const normTitle = searchable(title);
  const phrase = searchable(rawQuery).trim().replace(/\s+/gu, " ");

  let lexical = 0;
  if (phrase && normText.includes(phrase)) {
    lexical += 4.5 + (normText === phrase ? 3 : 0);
  } else if (phrase && normTitle.includes(phrase)) {
    lexical += 2.0;
  }

  const lengthNorm = 1 / (1 + Math.max(0, normText.length - 80) / 320);
  for (const term of terms) {
    const textHits = countOccurrences(normText, term);
    const titleHits = countOccurrences(normTitle, term);
    if (textHits > 0) {
      // BM25-inspired term frequency saturation
      const tf = (textHits * 2.2) / (textHits + 1.2);
      lexical += (2.4 * tf + (boundaryMatch(normText, term) ? 0.6 : 0)) * lengthNorm;
    }
    if (titleHits > 0) {
      const tf = (titleHits * 2.0) / (titleHits + 1.0);
      lexical += 1.0 * tf;
    }
  }

  const quality = pinned
    ? 2.2
    : active
      ? Math.min(2.0, Math.log1p(Math.max(0, salience)) * 0.85)
      : -1.5;

  return Math.round((lexical + quality) * 1000) / 1000;
}
