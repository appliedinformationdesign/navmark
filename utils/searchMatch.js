// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2025-2027 Miles Hochstein
// Navmark by Applied Information Design · https://appliedinformationdesign.com

// utils/searchMatch.js — shared typo-tolerant word matching for Navmark's search boxes.
//
// Idea: split what the user typed into words, and for each word that isn't found as
// plain text, look for a word in the item (title, site name) that is within a few
// single-letter edits of it. So "gmial" finds "Inbox (3) - Gmail" and "portlnd news"
// finds "Portland News Today". Short words (under 5 letters) never get typo help,
// because short words are one edit away from too many unrelated words.
//
// Used by the Bookmarks search (index.js). Written so the Tabs search can reuse it.

// Splits text into lowercase words (letters and digits in any language).
export function wordsOf(text) {
     return String(text || '')
          .toLowerCase()
          .split(/[^\p{L}\p{N}]+/u)
          .filter(Boolean);
}

// How many typos a query word may have: none under 5 letters, 1 for 5-8, 2 for 9+.
// (4-letter words are left out because they hit too many unrelated short words.)
export function typoAllowance(len) {
     if (len < 5) return 0;
     if (len < 9) return 1;
     return 2;
}

// Edit distance (Levenshtein, plus swapped neighbor letters counting as one edit,
// so "gmial" is 1 away from "gmail"): how many single-letter edits turn a into b.
// Stops early and returns max + 1 once the answer is sure to exceed max.
export function editDistance(a, b, max = Infinity) {
     const m = a.length;
     const n = b.length;
     if (Math.abs(m - n) > max) return max + 1;
     if (m === 0) return n;
     if (n === 0) return m;

     let prev2 = null; // row i-2 (for swaps)
     let prev = Array.from({ length: n + 1 }, (_, j) => j); // row i-1
     for (let i = 1; i <= m; i++) {
          const cur = new Array(n + 1);
          cur[0] = i;
          let rowMin = i;
          for (let j = 1; j <= n; j++) {
               const cost = a[i - 1] === b[j - 1] ? 0 : 1;
               let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
               if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                    v = Math.min(v, prev2[j - 2] + 1); // swapped neighbors
               }
               cur[j] = v;
               if (v < rowMin) rowMin = v;
          }
          if (rowMin > max) return max + 1; // every path is already too long
          prev2 = prev;
          prev = cur;
     }
     return prev[n];
}

// Remembers word-vs-word answers per query word, since the same words repeat across
// thousands of bookmarks and the user types the same word on every keystroke.
const typoCache = new Map(); // queryWord -> Map(itemWord -> boolean)

// True when queryWord is a likely typo of word, or of the start of a longer word
// (so a half-typed word with a typo, "bookmrk" for "bookmarks", still counts).
function isTypoOfWord(queryWord, word, allow) {
     if (editDistance(queryWord, word, allow) <= allow) return true;
     // Start of a longer word, same length or one longer (a missed letter)
     for (const extra of [0, 1]) {
          const len = queryWord.length + extra;
          if (word.length > len && editDistance(queryWord, word.slice(0, len), allow) <= allow) {
               return true;
          }
     }
     return false;
}

// True when queryWord is a likely typo of one of the item's words.
export function isTypoOfAny(queryWord, itemWords) {
     const allow = typoAllowance(queryWord.length);
     if (!allow) return false;
     let memo = typoCache.get(queryWord);
     if (!memo) {
          if (typoCache.size > 20) typoCache.clear();
          memo = new Map();
          typoCache.set(queryWord, memo);
     }
     for (const w of itemWords) {
          let hit = memo.get(w);
          if (hit === undefined) {
               hit = isTypoOfWord(queryWord, w, allow);
               memo.set(w, hit);
          }
          if (hit) return true;
     }
     return false;
}

// Compares the typed query with one item. haystack is the item's searchable text
// (lowercase); itemWords is wordsOf() of its title and site name.
// Returns { exact, typo, all }: how many query words were found as plain text, how
// many only as typos, and whether every query word was found one way or the other.
export function matchQueryWords(query, haystack, itemWords) {
     const qWords = wordsOf(query);
     let exact = 0;
     let typo = 0;
     for (const qw of qWords) {
          if (haystack.includes(qw)) exact++;
          else if (isTypoOfAny(qw, itemWords)) typo++;
     }
     return { exact, typo, all: qWords.length > 0 && exact + typo === qWords.length };
}

// Plain-text rank for short names such as folder titles (no typo help: names are
// short and exact). Returns -1 when not every typed word appears in the text.
// Lower is better: 0 the name starts with the whole query, 1 a word in the name
// starts with it, 2 the name contains it, 3 all the words appear in any order.
export function plainWordsRank(query, text) {
     const q = String(query || '').trim().toLowerCase();
     const t = String(text || '').toLowerCase();
     if (!q) return 0;
     if (t.startsWith(q)) return 0;
     if (wordsOf(t).some((w) => w.startsWith(q))) return 1;
     if (t.includes(q)) return 2;
     const qWords = q.split(/\s+/).filter(Boolean);
     return qWords.length > 1 && qWords.every((w) => t.includes(w)) ? 3 : -1;
}

// Sorts items by a rank function (skipping rank -1), keeping their original order
// within the same rank (Array.prototype.sort is stable).
export function filterByRank(items, rankOf) {
     return items
          .map((item, i) => ({ item, rank: rankOf(item), i }))
          .filter((x) => x.rank >= 0)
          .sort((a, b) => a.rank - b.rank || a.i - b.i)
          .map((x) => x.item);
}
