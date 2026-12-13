//! In-memory full-text index of repository READMEs, so search can find a
//! repository by anything its README mentions.

use crate::models::ReadmeMatch;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

/// README text kept per repository. Longer files are truncated.
const MAX_INDEXED_BYTES: usize = 256 * 1024;
const MAX_MATCHES: usize = 300;
const SNIPPET_CONTEXT: usize = 70;

struct Entry {
    text: String,
    /// ASCII-lowercased copy; byte offsets match `text`.
    folded: String,
}

#[derive(Default)]
pub struct ReadmeIndex {
    entries: Mutex<HashMap<String, Entry>>,
}

fn truncate_to_boundary(text: &str, limit: usize) -> &str {
    if text.len() <= limit {
        return text;
    }
    let mut end = limit;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

fn floor_boundary(text: &str, mut index: usize) -> usize {
    index = index.min(text.len());
    while !text.is_char_boundary(index) {
        index -= 1;
    }
    index
}

fn ceil_boundary(text: &str, mut index: usize) -> usize {
    index = index.min(text.len());
    while !text.is_char_boundary(index) {
        index += 1;
    }
    index
}

fn snippet(text: &str, start: usize, length: usize) -> String {
    let from = floor_boundary(text, start.saturating_sub(SNIPPET_CONTEXT));
    let to = ceil_boundary(text, start + length + SNIPPET_CONTEXT * 2);
    let body: String = text[from..to]
        .chars()
        .map(|character| match character {
            '#' | '*' | '`' | '|' | '>' | '_' => ' ',
            character if character.is_whitespace() => ' ',
            character => character,
        })
        .collect();
    let body = body.split_whitespace().collect::<Vec<_>>().join(" ");
    format!(
        "{}{}{}",
        if from > 0 { "…" } else { "" },
        body,
        if to < text.len() { "…" } else { "" }
    )
}

impl ReadmeIndex {
    pub fn insert(&self, id: &str, text: Option<&str>) {
        let mut entries = self
            .entries
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        match text {
            Some(text) => {
                let text = truncate_to_boundary(text, MAX_INDEXED_BYTES).to_string();
                let folded = text.to_ascii_lowercase();
                entries.insert(id.to_string(), Entry { text, folded });
            }
            None => {
                entries.remove(id);
            }
        }
    }

    fn ensure(&self, id: &str, readme_path: Option<&str>) {
        let present = self
            .entries
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .contains_key(id);
        if present {
            return;
        }
        let text = readme_path
            .and_then(|path| crate::scanner::read_text_lossy(Path::new(path), MAX_INDEXED_BYTES));
        self.insert(id, Some(text.as_deref().unwrap_or("")));
    }

    /// Repositories whose README contains every whitespace-separated term of
    /// `query`, with a snippet around the first match. READMEs not yet in
    /// the index are read from `readme_path`.
    pub fn search(&self, candidates: &[(String, Option<String>)], query: &str) -> Vec<ReadmeMatch> {
        let terms: Vec<String> = query
            .split_whitespace()
            .map(|term| term.to_ascii_lowercase())
            .filter(|term| !term.is_empty())
            .collect();
        if terms.is_empty() {
            return Vec::new();
        }
        for (id, readme_path) in candidates {
            self.ensure(id, readme_path.as_deref());
        }
        let entries = self
            .entries
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut matches = Vec::new();
        for (id, _) in candidates {
            let Some(entry) = entries.get(id) else {
                continue;
            };
            let mut first: Option<(usize, usize)> = None;
            let mut all = true;
            for term in &terms {
                match entry.folded.find(term.as_str()) {
                    Some(index) => {
                        if first.is_none_or(|(current, _)| index < current) {
                            first = Some((index, term.len()));
                        }
                    }
                    None => {
                        all = false;
                        break;
                    }
                }
            }
            if let (true, Some((index, length))) = (all, first) {
                matches.push(ReadmeMatch {
                    id: id.clone(),
                    snippet: snippet(&entry.text, index, length),
                });
                if matches.len() >= MAX_MATCHES {
                    break;
                }
            }
        }
        matches
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_readmes_containing_every_term_with_a_snippet() {
        let index = ReadmeIndex::default();
        index.insert(
            "a",
            Some("# Alpha\n\nA **WebSocket** relay written for édge servers."),
        );
        index.insert("b", Some("# Beta\n\nA websocket client."));
        index.insert("c", Some("Nothing relevant."));
        let candidates: Vec<(String, Option<String>)> = ["a", "b", "c"]
            .iter()
            .map(|id| (id.to_string(), None))
            .collect();

        let found = index.search(&candidates, "websocket relay");
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id, "a");
        assert_eq!(
            found[0].snippet,
            "Alpha A WebSocket relay written for édge servers."
        );

        let both = index.search(&candidates, "WEBSOCKET");
        assert_eq!(both.len(), 2);
        assert!(index.search(&candidates, "   ").is_empty());
    }

    #[test]
    fn snippets_respect_character_boundaries() {
        let text = format!("{}needle{}", "é".repeat(200), "ü".repeat(200));
        let result = snippet(&text, text.find("needle").unwrap(), 6);
        assert!(result.starts_with('…') && result.ends_with('…'));
        assert!(result.contains("needle"));
    }
}
