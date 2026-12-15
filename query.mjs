const searchable = (value) => value.normalize("NFKC").toLowerCase();

export function searchTerms(query) {
  return searchable(query).trim().split(/\s+/u).filter(Boolean);
}

export function matchesTerms(values, terms) {
  const text = values.map(searchable).join(" ");
  return terms.every((term) => text.includes(term));
}
