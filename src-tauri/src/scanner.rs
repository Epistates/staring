use crate::git_info::{self, GitInspection, Identity};
use crate::models::{
    CommitInfo, GitHubRepo, GitRemote, GitRepoStatus, LanguageStat, ManifestInfo, RepoDetails,
    RepoSummary, ScriptEntry,
};
use ignore::WalkBuilder;
use rayon::prelude::*;
use regex::Regex;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

const MAX_LANGUAGE_FILES: usize = 6000;
const MAX_README_BYTES: usize = 1_000_000;

fn skipped_directory(name: &str) -> bool {
    matches!(
        name,
        ".git"
            | ".svn"
            | ".hg"
            | "node_modules"
            | "bower_components"
            | "target"
            | "dist"
            | "build"
            | "out"
            | "vendor"
            | "Pods"
            | "DerivedData"
            | ".next"
            | ".nuxt"
            | ".output"
            | ".vercel"
            | ".venv"
            | "venv"
            | "__pycache__"
            | ".pytest_cache"
            | ".mypy_cache"
            | ".tox"
            | ".cache"
            | ".gradle"
            | ".terraform"
            | ".idea"
            | ".vscode"
            | "coverage"
            | ".yarn"
            | ".pnpm-store"
    )
}

fn language_for(path: &Path) -> Option<(&'static str, &'static str, bool)> {
    let file_name = path.file_name()?.to_string_lossy().to_lowercase();
    match file_name.as_str() {
        "dockerfile" | "containerfile" => return Some(("Dockerfile", "#384d54", true)),
        "makefile" | "gnumakefile" => return Some(("Makefile", "#427819", true)),
        "cmakelists.txt" => return Some(("CMake", "#DA3434", true)),
        _ => {}
    }
    let extension = path.extension()?.to_string_lossy().to_lowercase();
    let language = match extension.as_str() {
        "rs" => ("Rust", "#dea584", true),
        "ts" | "mts" | "cts" => ("TypeScript", "#3178c6", true),
        "tsx" => ("TSX", "#3178c6", true),
        "js" | "mjs" | "cjs" => ("JavaScript", "#f1e05a", true),
        "jsx" => ("JSX", "#f1e05a", true),
        "py" | "pyw" => ("Python", "#3572A5", true),
        "go" => ("Go", "#00ADD8", true),
        "java" => ("Java", "#b07219", true),
        "kt" | "kts" => ("Kotlin", "#A97BFF", true),
        "swift" => ("Swift", "#F05138", true),
        "c" => ("C", "#555555", true),
        "h" => ("C", "#555555", true),
        "cpp" | "cc" | "cxx" | "hpp" | "hh" | "hxx" => ("C++", "#f34b7d", true),
        "cs" => ("C#", "#178600", true),
        "rb" => ("Ruby", "#701516", true),
        "php" => ("PHP", "#4F5D95", true),
        "html" | "htm" => ("HTML", "#e34c26", true),
        "css" => ("CSS", "#563d7c", true),
        "scss" | "sass" => ("SCSS", "#c6538c", true),
        "less" => ("Less", "#1d365d", true),
        "vue" => ("Vue", "#41b883", true),
        "svelte" => ("Svelte", "#ff3e00", true),
        "astro" => ("Astro", "#ff5a03", true),
        "sh" | "bash" | "zsh" | "fish" => ("Shell", "#89e051", true),
        "lua" => ("Lua", "#000080", true),
        "dart" => ("Dart", "#00B4AB", true),
        "ex" | "exs" => ("Elixir", "#6e4a7e", true),
        "erl" | "hrl" => ("Erlang", "#B83998", true),
        "hs" => ("Haskell", "#5e5086", true),
        "scala" | "sc" => ("Scala", "#c22d40", true),
        "clj" | "cljs" | "cljc" => ("Clojure", "#db5855", true),
        "r" => ("R", "#198CE7", true),
        "jl" => ("Julia", "#a270ba", true),
        "zig" => ("Zig", "#ec915c", true),
        "nim" => ("Nim", "#ffc200", true),
        "sol" => ("Solidity", "#AA6746", true),
        "tf" | "hcl" => ("HCL", "#7B42BC", true),
        "sql" => ("SQL", "#e38c00", true),
        "pl" | "pm" => ("Perl", "#0298c3", true),
        "ml" | "mli" => ("OCaml", "#ef7a08", true),
        "fs" | "fsx" => ("F#", "#b845fc", true),
        "gd" => ("GDScript", "#355570", true),
        "md" | "markdown" | "mdx" => ("Markdown", "#083fa1", false),
        "json" | "jsonc" | "json5" => ("JSON", "#8b8b8b", false),
        "yaml" | "yml" => ("YAML", "#cb171e", false),
        "toml" => ("TOML", "#9c4221", false),
        "xml" => ("XML", "#0060ac", false),
        "ini" | "cfg" | "conf" => ("Config", "#6b7280", false),
        _ => return None,
    };
    Some(language)
}

fn is_code_language(name: &str) -> bool {
    !matches!(
        name,
        "Markdown" | "JSON" | "YAML" | "TOML" | "XML" | "Config"
    )
}

pub fn language_stats(path: &Path) -> (Vec<LanguageStat>, u32) {
    let mut totals: HashMap<&'static str, (u64, &'static str, bool)> = HashMap::new();
    let walker = WalkBuilder::new(path)
        .hidden(true)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .max_depth(Some(14))
        .filter_entry(|entry| !skipped_directory(&entry.file_name().to_string_lossy()))
        .build();
    let mut file_count = 0u32;
    for entry in walker.flatten() {
        if file_count as usize >= MAX_LANGUAGE_FILES {
            break;
        }
        let Some(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue;
        }
        let Some((name, color, is_code)) = language_for(entry.path()) else {
            continue;
        };
        let size = entry
            .metadata()
            .map(|metadata| metadata.len())
            .unwrap_or(0)
            .min(2_000_000);
        if size == 0 {
            continue;
        }
        let total = totals.entry(name).or_insert((0, color, is_code));
        total.0 += size;
        file_count += 1;
    }
    let total_bytes: u64 = totals
        .values()
        .filter(|(_, _, is_code)| *is_code)
        .map(|(bytes, _, _)| *bytes)
        .sum();
    let denominator = if total_bytes > 0 {
        total_bytes
    } else {
        totals.values().map(|(bytes, _, _)| *bytes).sum()
    };
    let mut languages: Vec<LanguageStat> = totals
        .into_iter()
        .map(|(name, (bytes, color, _))| LanguageStat {
            name: name.to_string(),
            color: color.to_string(),
            bytes,
            percent: if denominator > 0 {
                (bytes as f64 / denominator as f64 * 1000.0).round() as f32 / 10.0
            } else {
                0.0
            },
        })
        .collect();
    languages.sort_by(|left, right| {
        right
            .bytes
            .cmp(&left.bytes)
            .then_with(|| left.name.cmp(&right.name))
    });
    (languages, file_count)
}

pub fn find_readme(repo_path: &Path) -> Option<PathBuf> {
    let preferred = [
        "readme.md",
        "readme.markdown",
        "readme.mdown",
        "readme.rst",
        "readme.txt",
        "readme",
    ];
    let mut candidates: Vec<PathBuf> = fs::read_dir(repo_path)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_file())
        .filter(|path| {
            path.file_name()
                .map(|name| name.to_string_lossy().to_lowercase().starts_with("readme"))
                .unwrap_or(false)
        })
        .collect();
    candidates.sort_by_key(|path| {
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        preferred
            .iter()
            .position(|candidate| *candidate == name)
            .unwrap_or(preferred.len())
    });
    candidates.into_iter().next()
}

pub fn read_text_lossy(path: &Path, limit: usize) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    let slice = if bytes.len() > limit {
        &bytes[..limit]
    } else {
        &bytes[..]
    };
    Some(String::from_utf8_lossy(slice).to_string())
}

fn inline_regexes() -> &'static (Regex, Regex, Regex, Regex, Regex) {
    static REGEXES: OnceLock<(Regex, Regex, Regex, Regex, Regex)> = OnceLock::new();
    REGEXES.get_or_init(|| {
        (
            Regex::new(r"<[^>]+>").unwrap(),
            Regex::new(r"!\[[^\]]*\]\([^)]*\)").unwrap(),
            Regex::new(r"\[([^\]]+)\]\([^)]*\)").unwrap(),
            Regex::new(r"\[([^\]]+)\]\[[^\]]*\]").unwrap(),
            Regex::new(r"\s+").unwrap(),
        )
    })
}

fn clean_inline(line: &str) -> String {
    let (html, images, links, reference_links, whitespace) = inline_regexes();
    let without_html = html.replace_all(line, "");
    let without_images = images.replace_all(&without_html, "");
    let with_links = links.replace_all(&without_images, "$1");
    let with_references = reference_links.replace_all(&with_links, "$1");
    let without_markup = with_references.replace(['*', '`', '_', '~'], "");
    whitespace
        .replace_all(without_markup.trim(), " ")
        .trim()
        .to_string()
}

pub fn extract_summary(markdown: &str) -> Option<String> {
    let mut in_fence = false;
    let mut paragraph = String::new();
    for raw_line in markdown.lines() {
        let line = raw_line.trim();
        if line.starts_with("```") || line.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        if line.is_empty() {
            if paragraph.len() >= 24 {
                break;
            }
            continue;
        }
        if line.starts_with('#')
            || line.starts_with('<')
            || line.starts_with('|')
            || line.contains('|')
            || line.starts_with('>')
            || line.starts_with("![")
            || line.starts_with("[![")
            || line.starts_with("---")
            || line.starts_with("===")
            || line.starts_with("[^")
        {
            continue;
        }
        let cleaned = clean_inline(line);
        if cleaned.is_empty() {
            continue;
        }
        if !paragraph.is_empty() {
            paragraph.push(' ');
        }
        paragraph.push_str(&cleaned);
        if paragraph.len() >= 340 {
            break;
        }
    }
    let summary = paragraph.trim().to_string();
    if summary.len() < 24 {
        return None;
    }
    if summary.len() > 320 {
        let mut truncated = summary.chars().take(317).collect::<String>();
        if let Some(last_space) = truncated.rfind(' ') {
            truncated.truncate(last_space);
        }
        truncated.push('…');
        Some(truncated)
    } else {
        Some(summary)
    }
}

const STOP_WORDS_RAW: &str = "about after again against all also and any are because been before being below between both but can cannot could did does doing down during each few for from further had has have having her here hers herself him himself his how into its itself just like made make many may might more most must our ours ourselves out over own same she should should some such than that the their theirs them themselves then there these they this those through too under until very was were what when where which while who whom why will with you your yours yourself yourselves install installation installing usage use used using getting started get start license licensed contributing contribution features feature documentation document docs readme project repository repo github gitlab com http https www org net html svg png jpg gif badge build building built run running runs new one two three way well see also available support supported supports using based simple easy easily fast faster fastest modern powerful flexible extensible lightweight cross platform open source free";

fn is_stop_word(word: &str) -> bool {
    static STOP_WORDS: OnceLock<HashSet<&'static str>> = OnceLock::new();
    STOP_WORDS
        .get_or_init(|| STOP_WORDS_RAW.split_whitespace().collect())
        .contains(word)
}

fn readme_keywords(markdown: &str, repo_name: &str) -> Vec<String> {
    let mut counts: HashMap<String, usize> = HashMap::new();
    let mut in_fence = false;
    let repo_name = repo_name.to_lowercase();
    for line in markdown.lines().take(700) {
        let trimmed = line.trim();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        let is_heading = trimmed.starts_with('#');
        let is_bold = trimmed.contains("**");
        if !is_heading && !is_bold {
            continue;
        }
        for word in trimmed.split(|character: char| !character.is_ascii_alphabetic()) {
            let word = word.to_lowercase();
            if word.len() < 4
                || word.len() > 24
                || is_stop_word(&word)
                || word == repo_name
                || word.chars().all(|character| character == 'x')
            {
                continue;
            }
            *counts.entry(word).or_insert(0) += 1;
        }
    }
    let mut words: Vec<(String, usize)> = counts.into_iter().collect();
    words.sort_by(|left, right| right.1.cmp(&left.1).then_with(|| left.0.cmp(&right.0)));
    words.into_iter().take(8).map(|(word, _)| word).collect()
}

pub fn parse_remote(url: &str) -> GitRemote {
    let trimmed = url.trim();
    let mut host = String::new();
    let mut path = String::new();
    if let Some(rest) = trimmed.strip_prefix("git@") {
        if let Some((found_host, found_path)) = rest.split_once(':') {
            host = found_host.to_string();
            path = found_path.to_string();
        }
    } else if let Ok(parsed) = url::Url::parse(trimmed) {
        host = parsed.host_str().unwrap_or_default().to_string();
        path = parsed.path().to_string();
    } else if let Some((found_host, found_path)) = trimmed.split_once('/') {
        host = found_host.to_string();
        path = found_path.to_string();
    }
    let cleaned = path
        .trim_matches('/')
        .trim_end_matches(".git")
        .trim_end_matches('/');
    let parts: Vec<&str> = cleaned.split('/').filter(|part| !part.is_empty()).collect();
    let (owner, repo) = if parts.len() >= 2 {
        (
            Some(parts[0].to_string()),
            Some(parts[parts.len() - 1].to_string()),
        )
    } else {
        (None, None)
    };
    GitRemote {
        url: trimmed.to_string(),
        host: host.trim_start_matches("www.").to_string(),
        owner,
        repo,
    }
}

#[derive(Debug, Default)]
struct GitInfo {
    branch: Option<String>,
    commit: Option<CommitInfo>,
    remote: Option<GitRemote>,
    status: GitRepoStatus,
    history: git_info::History,
}

fn read_git_info(path: &Path, now: i64) -> GitInfo {
    let Ok(mut repository) = git2::Repository::open(path) else {
        return GitInfo::default();
    };
    let inspection = GitInspection::from_repository(&mut repository);
    let identity = Identity::for_repository(&repository);
    let history = git_info::history(&repository, &identity, now);
    GitInfo {
        branch: inspection.branch.clone(),
        commit: inspection.commit.clone(),
        remote: git_info::primary_remote_url(&repository).map(|url| parse_remote(&url)),
        status: inspection.status(),
        history,
    }
}

fn string_field(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(|field| field.as_str())
        .map(|field| field.trim().to_string())
        .filter(|field| !field.is_empty())
}

fn string_array(value: &Value, key: &str) -> Vec<String> {
    value
        .get(key)
        .and_then(|field| field.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str())
                .map(|item| item.trim().to_string())
                .filter(|item| !item.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn dependency_keys(value: &Value, key: &str) -> Vec<String> {
    value
        .get(key)
        .and_then(|field| field.as_object())
        .map(|dependencies| dependencies.keys().cloned().collect())
        .unwrap_or_default()
}

fn parse_package_json(path: &Path) -> Option<ManifestInfo> {
    let contents = fs::read_to_string(path.join("package.json")).ok()?;
    let value: Value = serde_json::from_str(&contents).ok()?;
    let mut dependencies = Vec::new();
    for key in [
        "dependencies",
        "devDependencies",
        "peerDependencies",
        "optionalDependencies",
    ] {
        dependencies.extend(dependency_keys(&value, key));
    }
    let scripts = value
        .get("scripts")
        .and_then(|field| field.as_object())
        .map(|scripts| {
            scripts
                .iter()
                .filter_map(|(name, command)| {
                    command.as_str().map(|command| ScriptEntry {
                        name: name.clone(),
                        command: command.to_string(),
                    })
                })
                .take(30)
                .collect()
        })
        .unwrap_or_default();
    let license = string_field(&value, "license").or_else(|| {
        value
            .get("license")
            .and_then(|field| field.get("type"))
            .and_then(|field| field.as_str())
            .map(|field| field.to_string())
    });
    Some(ManifestInfo {
        kind: "package.json".to_string(),
        name: string_field(&value, "name"),
        version: string_field(&value, "version"),
        description: string_field(&value, "description"),
        license,
        keywords: string_array(&value, "keywords"),
        dependencies,
        scripts,
    })
}

fn toml_string(value: Option<&toml::Value>) -> Option<String> {
    value
        .and_then(|field| field.as_str())
        .map(|field| field.trim().to_string())
        .filter(|field| !field.is_empty())
}

fn toml_strings(value: Option<&toml::Value>) -> Vec<String> {
    value
        .and_then(|field| field.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str())
                .map(|item| item.to_string())
                .collect()
        })
        .unwrap_or_default()
}

fn cargo_dependency_names(value: &toml::Value) -> Vec<String> {
    let mut dependencies = Vec::new();
    for key in ["dependencies", "dev-dependencies", "build-dependencies"] {
        if let Some(table) = value.get(key).and_then(|field| field.as_table()) {
            dependencies.extend(table.keys().cloned());
        }
    }
    dependencies
}

/// Expands workspace member patterns. Supports plain paths and a trailing
/// `/*`; other glob forms are ignored.
fn workspace_members(root: &Path, patterns: &[String]) -> Vec<PathBuf> {
    const MAX_MEMBERS: usize = 64;
    let mut members = Vec::new();
    for pattern in patterns {
        let pattern = pattern.trim().trim_end_matches('/');
        if let Some(prefix) = pattern.strip_suffix("/*") {
            if prefix.contains(['*', '?', '[']) {
                continue;
            }
            let Ok(entries) = fs::read_dir(root.join(prefix)) else {
                continue;
            };
            let mut found: Vec<PathBuf> = entries
                .flatten()
                .map(|entry| entry.path())
                .filter(|path| path.join("Cargo.toml").is_file())
                .collect();
            found.sort();
            members.extend(found);
        } else if !pattern.contains(['*', '?', '[']) {
            members.push(root.join(pattern));
        }
        if members.len() >= MAX_MEMBERS {
            members.truncate(MAX_MEMBERS);
            break;
        }
    }
    members
}

fn parse_cargo_toml(path: &Path) -> Option<ManifestInfo> {
    let contents = fs::read_to_string(path.join("Cargo.toml")).ok()?;
    let value: toml::Value = toml::from_str(&contents).ok()?;
    let package = value.get("package");
    let workspace = value.get("workspace");
    if package.is_none() && workspace.is_none() {
        return None;
    }
    let shared = workspace.and_then(|workspace| workspace.get("package"));
    let field = |key: &str| {
        toml_string(package.and_then(|package| package.get(key)))
            .or_else(|| toml_string(shared.and_then(|shared| shared.get(key))))
    };
    let mut dependencies = cargo_dependency_names(&value);
    if let Some(workspace) = workspace {
        if let Some(table) = workspace
            .get("dependencies")
            .and_then(|field| field.as_table())
        {
            dependencies.extend(table.keys().cloned());
        }
        let patterns = toml_strings(workspace.get("members"));
        for member in workspace_members(path, &patterns) {
            let Ok(contents) = fs::read_to_string(member.join("Cargo.toml")) else {
                continue;
            };
            if let Ok(member_value) = toml::from_str::<toml::Value>(&contents) {
                dependencies.extend(cargo_dependency_names(&member_value));
            }
        }
    }
    let mut seen = HashSet::new();
    dependencies.retain(|dependency| seen.insert(dependency.clone()));
    let mut keywords = toml_strings(package.and_then(|package| package.get("keywords")));
    if keywords.is_empty() {
        keywords = toml_strings(shared.and_then(|shared| shared.get("keywords")));
    }
    Some(ManifestInfo {
        kind: "Cargo.toml".to_string(),
        name: toml_string(package.and_then(|package| package.get("name"))),
        version: field("version"),
        description: field("description"),
        license: field("license"),
        keywords,
        dependencies,
        scripts: Vec::new(),
    })
}

fn requirement_name(requirement: &str) -> String {
    requirement
        .trim()
        .chars()
        .take_while(|character| {
            character.is_ascii_alphanumeric()
                || *character == '-'
                || *character == '_'
                || *character == '.'
        })
        .collect::<String>()
        .to_lowercase()
}

fn parse_pyproject(path: &Path) -> Option<ManifestInfo> {
    let contents = fs::read_to_string(path.join("pyproject.toml")).ok()?;
    let value: toml::Value = toml::from_str(&contents).ok()?;
    let project = value
        .get("project")
        .or_else(|| value.get("tool").and_then(|tool| tool.get("poetry")))?;
    let mut dependencies: Vec<String> = project
        .get("dependencies")
        .and_then(|field| field.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str())
                .map(requirement_name)
                .filter(|name| !name.is_empty())
                .collect()
        })
        .unwrap_or_default();
    if let Some(table) = project
        .get("dependencies")
        .and_then(|field| field.as_table())
    {
        dependencies.extend(
            table
                .keys()
                .filter(|name| !name.eq_ignore_ascii_case("python"))
                .cloned(),
        );
    }
    let license = match project.get("license") {
        Some(toml::Value::String(license)) => Some(license.clone()),
        Some(toml::Value::Table(table)) => toml_string(table.get("text")),
        _ => None,
    };
    Some(ManifestInfo {
        kind: "pyproject.toml".to_string(),
        name: toml_string(project.get("name")),
        version: toml_string(project.get("version")),
        description: toml_string(project.get("description")),
        license,
        keywords: toml_strings(project.get("keywords")),
        dependencies,
        scripts: Vec::new(),
    })
}

fn swift_package_regexes() -> &'static (Regex, Regex) {
    static REGEXES: OnceLock<(Regex, Regex)> = OnceLock::new();
    REGEXES.get_or_init(|| {
        (
            Regex::new(r#"Package\s*\(\s*name:\s*"([^"]+)""#).unwrap(),
            Regex::new(r#"\.package\s*\([^)]*?url:\s*"([^"]+)""#).unwrap(),
        )
    })
}

fn parse_package_swift(path: &Path) -> Option<ManifestInfo> {
    let contents = fs::read_to_string(path.join("Package.swift")).ok()?;
    let (name, package) = swift_package_regexes();
    let dependencies = package
        .captures_iter(&contents)
        .filter_map(|captures| {
            let url = captures.get(1)?.as_str().trim_end_matches('/');
            let name = url.rsplit('/').next()?.trim_end_matches(".git");
            (!name.is_empty()).then(|| name.to_string())
        })
        .collect();
    Some(ManifestInfo {
        kind: "Package.swift".to_string(),
        name: name
            .captures(&contents)
            .and_then(|captures| captures.get(1))
            .map(|name| name.as_str().to_string()),
        version: None,
        description: None,
        license: None,
        keywords: Vec::new(),
        dependencies,
        scripts: Vec::new(),
    })
}

fn parse_go_mod(path: &Path) -> Option<ManifestInfo> {
    let contents = fs::read_to_string(path.join("go.mod")).ok()?;
    let mut name = None;
    let mut dependencies = Vec::new();
    let mut in_require_block = false;
    for line in contents.lines() {
        let trimmed = line.trim();
        if let Some(module) = trimmed.strip_prefix("module ") {
            name = Some(module.trim().to_string());
        } else if trimmed == "require (" {
            in_require_block = true;
        } else if trimmed == ")" {
            in_require_block = false;
        } else if let Some(requirement) = trimmed.strip_prefix("require ") {
            if let Some(module) = requirement.split_whitespace().next() {
                dependencies.push(module.to_string());
            }
        } else if in_require_block
            && !trimmed.is_empty()
            && !trimmed.starts_with("//")
            && let Some(module) = trimmed.split_whitespace().next()
        {
            dependencies.push(module.to_string());
        }
    }
    Some(ManifestInfo {
        kind: "go.mod".to_string(),
        name,
        version: None,
        description: None,
        license: None,
        keywords: Vec::new(),
        dependencies,
        scripts: Vec::new(),
    })
}

fn parse_requirements(path: &Path) -> Option<ManifestInfo> {
    let contents = fs::read_to_string(path.join("requirements.txt")).ok()?;
    let dependencies = contents
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#') && !line.starts_with('-'))
        .map(requirement_name)
        .filter(|name| !name.is_empty())
        .take(80)
        .collect();
    Some(ManifestInfo {
        kind: "requirements.txt".to_string(),
        name: None,
        version: None,
        description: None,
        license: None,
        keywords: Vec::new(),
        dependencies,
        scripts: Vec::new(),
    })
}

fn parse_composer(path: &Path) -> Option<ManifestInfo> {
    let contents = fs::read_to_string(path.join("composer.json")).ok()?;
    let value: Value = serde_json::from_str(&contents).ok()?;
    let mut dependencies = dependency_keys(&value, "require");
    dependencies.extend(dependency_keys(&value, "require-dev"));
    Some(ManifestInfo {
        kind: "composer.json".to_string(),
        name: string_field(&value, "name"),
        version: string_field(&value, "version"),
        description: string_field(&value, "description"),
        license: string_field(&value, "license"),
        keywords: string_array(&value, "keywords"),
        dependencies,
        scripts: Vec::new(),
    })
}

fn parse_gemfile(path: &Path) -> Option<ManifestInfo> {
    let contents = fs::read_to_string(path.join("Gemfile")).ok()?;
    let dependencies = contents
        .lines()
        .filter_map(|line| {
            let trimmed = line.trim();
            let rest = trimmed.strip_prefix("gem ")?;
            let name = rest
                .trim_start_matches(['"', '\''])
                .chars()
                .take_while(|character| {
                    character.is_ascii_alphanumeric() || *character == '-' || *character == '_'
                })
                .collect::<String>();
            if name.is_empty() { None } else { Some(name) }
        })
        .collect();
    Some(ManifestInfo {
        kind: "Gemfile".to_string(),
        name: None,
        version: None,
        description: None,
        license: None,
        keywords: Vec::new(),
        dependencies,
        scripts: Vec::new(),
    })
}

fn detect_frameworks(dependencies: &[String]) -> Vec<String> {
    let mut frameworks = Vec::new();
    let mut seen = HashSet::new();
    for dependency in dependencies {
        let dependency = dependency.to_lowercase();
        let framework = match dependency.as_str() {
            "react" => Some("React"),
            "next" => Some("Next.js"),
            "vue" => Some("Vue"),
            "nuxt" => Some("Nuxt"),
            "svelte" => Some("Svelte"),
            "@sveltejs/kit" => Some("SvelteKit"),
            "@angular/core" => Some("Angular"),
            "express" => Some("Express"),
            "fastify" => Some("Fastify"),
            "@nestjs/core" => Some("NestJS"),
            "electron" => Some("Electron"),
            "@tauri-apps/api" | "tauri" => Some("Tauri"),
            "vite" => Some("Vite"),
            "tailwindcss" => Some("Tailwind CSS"),
            "typescript" => Some("TypeScript"),
            "prisma" | "@prisma/client" => Some("Prisma"),
            "astro" => Some("Astro"),
            "@remix-run/react" => Some("Remix"),
            "solid-js" => Some("Solid"),
            "preact" => Some("Preact"),
            "three" => Some("Three.js"),
            "d3" => Some("D3"),
            "mongoose" => Some("MongoDB"),
            "axum" => Some("Axum"),
            "actix-web" => Some("Actix Web"),
            "rocket" => Some("Rocket"),
            "warp" => Some("Warp"),
            "clap" => Some("Clap"),
            "tokio" => Some("Tokio"),
            "leptos" => Some("Leptos"),
            "yew" => Some("Yew"),
            "dioxus" => Some("Dioxus"),
            "bevy" => Some("Bevy"),
            "egui" => Some("egui"),
            "ratatui" => Some("Ratatui"),
            "sqlx" => Some("SQLx"),
            "diesel" => Some("Diesel"),
            "tonic" => Some("Tonic"),
            "wgpu" => Some("wgpu"),
            "django" => Some("Django"),
            "flask" => Some("Flask"),
            "fastapi" => Some("FastAPI"),
            "torch" | "pytorch" => Some("PyTorch"),
            "tensorflow" => Some("TensorFlow"),
            "numpy" => Some("NumPy"),
            "pandas" => Some("pandas"),
            "typer" => Some("Typer"),
            "click" => Some("Click"),
            "textual" => Some("Textual"),
            "sqlalchemy" => Some("SQLAlchemy"),
            "celery" => Some("Celery"),
            "streamlit" => Some("Streamlit"),
            "gradio" => Some("Gradio"),
            "pygame" => Some("Pygame"),
            "scrapy" => Some("Scrapy"),
            "github.com/gin-gonic/gin" => Some("Gin"),
            "github.com/labstack/echo" | "github.com/labstack/echo/v4" => Some("Echo"),
            "github.com/gofiber/fiber" | "github.com/gofiber/fiber/v2" => Some("Fiber"),
            "github.com/spf13/cobra" => Some("Cobra"),
            "github.com/charmbracelet/bubbletea" => Some("Bubble Tea"),
            "gorm.io/gorm" => Some("GORM"),
            "fyne.io/fyne" | "fyne.io/fyne/v2" => Some("Fyne"),
            "hono" => Some("Hono"),
            "elysia" => Some("Elysia"),
            "@modelcontextprotocol/sdk" | "rmcp" | "mcp" | "fastmcp" => Some("MCP"),
            "@anthropic-ai/sdk" | "anthropic" => Some("Claude API"),
            "openai" => Some("OpenAI API"),
            "ink" => Some("Ink"),
            "iced" => Some("iced"),
            "gpui" => Some("GPUI"),
            "pyo3" => Some("PyO3"),
            "wasm-bindgen" => Some("WebAssembly"),
            "transformers" => Some("Transformers"),
            "jax" => Some("JAX"),
            "mlx" => Some("MLX"),
            "langchain" => Some("LangChain"),
            "vapor" => Some("Vapor"),
            "hummingbird" => Some("Hummingbird"),
            "swift-composable-architecture" => Some("Composable Architecture"),
            "swift-argument-parser" => Some("ArgumentParser"),
            "swift-nio" => Some("SwiftNIO"),
            "grdb.swift" => Some("GRDB"),
            "alamofire" => Some("Alamofire"),
            _ => None,
        };
        if let Some(framework) = framework
            && seen.insert(framework)
        {
            frameworks.push(framework.to_string());
        }
        if frameworks.len() >= MAX_FRAMEWORKS {
            break;
        }
    }
    frameworks
}

const MAX_FRAMEWORKS: usize = 10;

/// Platforms and toolchains recognized from files at the repository root.
fn marker_frameworks(repo_path: &Path) -> Vec<&'static str> {
    let Ok(entries) = fs::read_dir(repo_path) else {
        return Vec::new();
    };
    let names: HashSet<String> = entries
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().to_lowercase())
        .collect();
    let has = |candidates: &[&str]| candidates.iter().any(|name| names.contains(*name));
    let mut markers = Vec::new();
    if names
        .iter()
        .any(|name| name.ends_with(".xcodeproj") || name.ends_with(".xcworkspace"))
    {
        markers.push("Xcode");
    }
    if has(&["package.swift"]) {
        markers.push("SwiftPM");
    }
    if has(&["src-tauri"]) {
        markers.push("Tauri");
    }
    if has(&["bun.lock", "bun.lockb", "bunfig.toml"]) {
        markers.push("Bun");
    }
    if has(&["deno.json", "deno.jsonc"]) {
        markers.push("Deno");
    }
    if has(&[
        "dockerfile",
        "containerfile",
        "compose.yaml",
        "compose.yml",
        "docker-compose.yml",
        "docker-compose.yaml",
    ]) {
        markers.push("Docker");
    }
    if has(&["flake.nix"]) {
        markers.push("Nix");
    }
    markers
}

#[derive(Debug, Default)]
pub struct ManifestAnalysis {
    pub info: Option<ManifestInfo>,
    pub frameworks: Vec<String>,
}

type ManifestParser = fn(&Path) -> Option<ManifestInfo>;

pub fn analyze_manifests(repo_path: &Path) -> ManifestAnalysis {
    let mut manifests = Vec::new();
    let primary: [(&str, ManifestParser); 5] = [
        ("package.json", parse_package_json),
        ("Cargo.toml", parse_cargo_toml),
        ("pyproject.toml", parse_pyproject),
        ("go.mod", parse_go_mod),
        ("Package.swift", parse_package_swift),
    ];
    for (file, parse) in primary {
        if repo_path.join(file).is_file()
            && let Some(manifest) = parse(repo_path)
        {
            manifests.push(manifest);
        }
    }
    let fallbacks: [(&str, ManifestParser); 3] = [
        ("requirements.txt", parse_requirements),
        ("composer.json", parse_composer),
        ("Gemfile", parse_gemfile),
    ];
    for (file, parse) in fallbacks {
        if !manifests.is_empty() {
            break;
        }
        if repo_path.join(file).is_file()
            && let Some(manifest) = parse(repo_path)
        {
            manifests.push(manifest);
        }
    }
    let markers = marker_frameworks(repo_path);
    let add_markers = |mut frameworks: Vec<String>| {
        for marker in &markers {
            if frameworks.len() >= MAX_FRAMEWORKS {
                break;
            }
            if !frameworks.iter().any(|framework| framework == marker) {
                frameworks.push(marker.to_string());
            }
        }
        frameworks
    };
    if manifests.is_empty() {
        return ManifestAnalysis {
            info: None,
            frameworks: add_markers(Vec::new()),
        };
    }
    let mut merged = manifests[0].clone();
    for manifest in manifests.iter().skip(1) {
        if merged.name.is_none() {
            merged.name = manifest.name.clone();
        }
        if merged.version.is_none() {
            merged.version = manifest.version.clone();
        }
        if merged.description.is_none() {
            merged.description = manifest.description.clone();
        }
        if merged.license.is_none() {
            merged.license = manifest.license.clone();
        }
        merged.keywords.extend(manifest.keywords.clone());
        merged.dependencies.extend(manifest.dependencies.clone());
        merged.scripts.extend(manifest.scripts.clone());
    }
    let mut seen = HashSet::new();
    merged.keywords = merged
        .keywords
        .into_iter()
        .filter(|keyword| !keyword.trim().is_empty())
        .filter(|keyword| seen.insert(keyword.to_lowercase()))
        .take(24)
        .collect();
    let frameworks = add_markers(detect_frameworks(&merged.dependencies));
    ManifestAnalysis {
        info: Some(merged),
        frameworks,
    }
}

fn directory_mtime(path: &Path) -> i64 {
    fs::metadata(path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|modified| modified.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or(0)
}

pub fn discover_repositories(root: &Path) -> Vec<PathBuf> {
    let mut repositories = Vec::new();
    let mut walker = WalkDir::new(root)
        .follow_links(false)
        .max_depth(8)
        .into_iter();
    while let Some(entry) = walker.next() {
        let Ok(entry) = entry else {
            continue;
        };
        if !entry.file_type().is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if entry.depth() > 0 && skipped_directory(&name) {
            walker.skip_current_dir();
            continue;
        }
        if entry.path().join(".git").exists() {
            repositories.push(entry.path().to_path_buf());
            walker.skip_current_dir();
        }
    }
    repositories
}

/// Shared, read-only state applied to every analyzed repository.
#[derive(Debug, Clone, Default)]
pub struct ScanContext {
    pub tags: HashMap<String, Vec<String>>,
    pub starred: HashSet<String>,
    pub github: HashMap<String, GitHubRepo>,
    pub now: i64,
}

/// Everything learned about a repository in one pass over its files.
#[derive(Debug, Clone, Default)]
pub struct RepoAnalysis {
    pub summary: RepoSummary,
    pub readme_markdown: Option<String>,
    pub manifest_info: Option<ManifestInfo>,
    pub file_count: u32,
}

fn relative_path(path: &Path, root: &Path, name: &str) -> String {
    path.strip_prefix(root)
        .ok()
        .map(|relative| relative.to_string_lossy().to_string())
        .filter(|relative| !relative.is_empty())
        .unwrap_or_else(|| name.to_string())
}

pub fn analyze(path: &Path, root: &Path, context: &ScanContext) -> RepoAnalysis {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string());
    let id = path.to_string_lossy().to_string();
    let readme_path = find_readme(path);
    let readme_markdown = readme_path
        .as_ref()
        .and_then(|readme| read_text_lossy(readme, MAX_README_BYTES));
    let readme_summary = readme_markdown.as_deref().and_then(extract_summary);
    let manifest_analysis = analyze_manifests(path);
    let manifest_info = manifest_analysis.info;
    let (languages, file_count) = language_stats(path);
    let primary_language = languages
        .iter()
        .find(|language| is_code_language(&language.name))
        .or_else(|| languages.first())
        .map(|language| language.name.clone());
    let git = read_git_info(path, context.now);
    let full_name = git
        .remote
        .as_ref()
        .and_then(|remote| remote.full_name())
        .map(|full_name| full_name.to_lowercase());
    let github = full_name
        .as_ref()
        .and_then(|full_name| context.github.get(full_name).cloned());
    let is_starred = full_name
        .as_ref()
        .is_some_and(|full_name| context.starred.contains(full_name));
    let mut keywords = manifest_info
        .as_ref()
        .map(|manifest| manifest.keywords.clone())
        .unwrap_or_default();
    if let Some(github) = github.as_ref() {
        keywords.extend(github.topics.clone());
    }
    if let Some(markdown) = readme_markdown.as_deref() {
        keywords.extend(readme_keywords(markdown, &name));
    }
    let mut seen = HashSet::new();
    keywords = keywords
        .into_iter()
        .map(|keyword| keyword.trim().to_string())
        .filter(|keyword| !keyword.is_empty())
        .filter(|keyword| seen.insert(keyword.to_lowercase()))
        .take(20)
        .collect();
    let description = manifest_info
        .as_ref()
        .and_then(|manifest| manifest.description.clone())
        .or_else(|| github.as_ref().and_then(|repo| repo.description.clone()));
    let summary = readme_summary
        .or_else(|| github.as_ref().and_then(|repo| repo.description.clone()))
        .or_else(|| description.clone());
    let last_modified = git
        .commit
        .as_ref()
        .map(|commit| commit.timestamp)
        .filter(|timestamp| *timestamp > 0)
        .unwrap_or_else(|| directory_mtime(path));
    let summary = RepoSummary {
        relative_path: relative_path(path, root, &name),
        tags: context.tags.get(&id).cloned().unwrap_or_default(),
        id: id.clone(),
        path: id,
        name,
        description,
        summary,
        readme_path: readme_path.map(|readme| readme.to_string_lossy().to_string()),
        languages,
        primary_language,
        frameworks: manifest_analysis.frameworks,
        keywords,
        manifest: manifest_info.as_ref().map(|manifest| manifest.kind.clone()),
        remote: git.remote,
        branch: git.branch,
        git_status: git.status,
        last_commit: git.commit,
        last_modified,
        stars: github.as_ref().map(|repo| repo.stargazers_count),
        is_starred,
        github,
        activity: git.history.activity,
        activity_week: git.history.activity_week,
        activity_cutoff: git.history.cutoff,
        mine: git.history.mine,
        scanned_at: context.now,
    };
    RepoAnalysis {
        summary,
        readme_markdown,
        manifest_info,
        file_count,
    }
}

/// The full detail view of one repository, including its recent history.
pub fn repo_details(path: &Path, root: &Path, context: &ScanContext) -> RepoDetails {
    let analysis = analyze(path, root, context);
    let mut details = RepoDetails {
        summary: analysis.summary,
        readme_markdown: analysis.readme_markdown,
        manifest_info: analysis.manifest_info,
        file_count: analysis.file_count,
        ..RepoDetails::default()
    };
    if let Ok(repository) = git2::Repository::open(path) {
        let identity = Identity::for_repository(&repository);
        details.recent_commits = git_info::recent_commits(&repository, &identity, 50);
        details.changes = git_info::working_tree_changes(&repository);
        details.branches = git_info::local_branches(&repository);
        details.remotes = git_info::remotes(&repository);
    }
    details
}

/// Discovers repositories under every root and analyzes them in parallel.
/// A repository reachable from nested roots is reported once, relative to
/// the most specific root. `progress` receives (finished, total, path).
pub fn scan_roots<F>(roots: &[PathBuf], context: &ScanContext, progress: F) -> Vec<RepoAnalysis>
where
    F: Fn(usize, usize, &Path) + Sync,
{
    let mut owners: HashMap<PathBuf, PathBuf> = HashMap::new();
    for root in roots {
        for repository in discover_repositories(root) {
            let replace = owners
                .get(&repository)
                .is_none_or(|current| root.as_os_str().len() > current.as_os_str().len());
            if replace {
                owners.insert(repository, root.clone());
            }
        }
    }
    let mut repositories: Vec<(PathBuf, PathBuf)> = owners.into_iter().collect();
    repositories.sort();
    let total = repositories.len();
    progress(0, total, Path::new(""));
    let finished = AtomicUsize::new(0);
    let mut analyses: Vec<RepoAnalysis> = repositories
        .par_iter()
        .map(|(repository, root)| {
            let analysis = analyze(repository, root, context);
            let done = finished.fetch_add(1, Ordering::Relaxed) + 1;
            progress(done, total, repository);
            analysis
        })
        .collect();
    analyses.sort_by(|left, right| {
        left.summary
            .name
            .to_lowercase()
            .cmp(&right.summary.name.to_lowercase())
            .then_with(|| left.summary.path.cmp(&right.summary.path))
    });
    analyses
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let directory =
            std::env::temp_dir().join(format!("staring-test-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&directory);
        fs::create_dir_all(&directory).unwrap();
        directory
    }

    #[test]
    fn extracts_summary_after_badges_and_title() {
        let markdown = "# Example\n\n[![CI](https://example.com/badge.svg)](https://example.com)\n\nA local-first tool for exploring repositories without leaving your keyboard.\n\n## Install\n\n```sh\ncargo install example\n```\n";
        let summary = extract_summary(markdown).unwrap();
        assert!(summary.starts_with("A local-first tool"));
        assert!(!summary.contains("badge"));
    }

    #[test]
    fn parses_common_remote_urls() {
        let https = parse_remote("https://github.com/openai/codex.git");
        assert_eq!(https.host, "github.com");
        assert_eq!(https.owner.as_deref(), Some("openai"));
        assert_eq!(https.repo.as_deref(), Some("codex"));

        let ssh = parse_remote("git@github.com:openai/codex.git");
        assert_eq!(ssh.owner.as_deref(), Some("openai"));
        assert_eq!(ssh.repo.as_deref(), Some("codex"));

        let ssh_url = parse_remote("ssh://git@github.com/openai/codex.git");
        assert_eq!(ssh_url.owner.as_deref(), Some("openai"));
        assert_eq!(ssh_url.repo.as_deref(), Some("codex"));
    }

    #[test]
    fn reads_package_manifest_and_frameworks() {
        let directory = temp_dir("manifest");
        fs::write(
            directory.join("package.json"),
            r#"{
                "name": "demo",
                "version": "1.2.3",
                "description": "A demo app",
                "keywords": ["demo", "tauri"],
                "dependencies": { "react": "^19.0.0", "@tauri-apps/api": "^2" },
                "scripts": { "dev": "vite" }
            }"#,
        )
        .unwrap();
        let analysis = analyze_manifests(&directory);
        let info = analysis.info.unwrap();
        assert_eq!(info.name.as_deref(), Some("demo"));
        assert_eq!(info.version.as_deref(), Some("1.2.3"));
        assert!(analysis.frameworks.contains(&"React".to_string()));
        assert!(analysis.frameworks.contains(&"Tauri".to_string()));
        assert_eq!(info.scripts[0].name, "dev");
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn discovers_nested_repositories_and_skips_dependencies() {
        let directory = temp_dir("discover");
        for repo in ["alpha", "nested/beta", "node_modules/hidden"] {
            let path = directory.join(repo);
            fs::create_dir_all(path.join(".git")).unwrap();
        }
        fs::create_dir_all(directory.join("plain-folder")).unwrap();
        let repositories = discover_repositories(&directory);
        let names: Vec<String> = repositories
            .iter()
            .map(|path| {
                path.strip_prefix(&directory)
                    .unwrap()
                    .to_string_lossy()
                    .to_string()
            })
            .collect();
        assert!(names.contains(&"alpha".to_string()));
        assert!(names.contains(&"nested/beta".to_string()));
        assert!(!names.iter().any(|name| name.contains("node_modules")));
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn detects_language_stats() {
        let directory = temp_dir("languages");
        fs::write(directory.join("main.rs"), "fn main() {}\n").unwrap();
        fs::write(directory.join("README.md"), "# Test\n").unwrap();
        let (languages, count) = language_stats(&directory);
        assert_eq!(count, 2);
        assert_eq!(languages[0].name, "Rust");
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn reads_cargo_workspaces_and_member_dependencies() {
        let directory = temp_dir("workspace");
        fs::write(
            directory.join("Cargo.toml"),
            r#"
            [workspace]
            members = ["crates/*", "tools/cli"]
            [workspace.package]
            version = "0.4.0"
            license = "MIT"
            description = "A workspace"
            [workspace.dependencies]
            tokio = "1"
            "#,
        )
        .unwrap();
        for (member, dependency) in [("crates/server", "axum"), ("tools/cli", "clap")] {
            let path = directory.join(member);
            fs::create_dir_all(&path).unwrap();
            fs::write(
                path.join("Cargo.toml"),
                format!("[package]\nname = \"x\"\n[dependencies]\n{dependency} = \"1\"\n"),
            )
            .unwrap();
        }
        let analysis = analyze_manifests(&directory);
        let info = analysis.info.unwrap();
        assert_eq!(info.version.as_deref(), Some("0.4.0"));
        assert_eq!(info.license.as_deref(), Some("MIT"));
        assert_eq!(info.description.as_deref(), Some("A workspace"));
        for framework in ["Tokio", "Axum", "Clap"] {
            assert!(
                analysis.frameworks.contains(&framework.to_string()),
                "{framework} missing from {:?}",
                analysis.frameworks
            );
        }
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn reads_swift_packages_and_platform_markers() {
        let directory = temp_dir("swift");
        fs::write(
            directory.join("Package.swift"),
            r#"let package = Package(
                name: "Orbit",
                dependencies: [
                    .package(url: "https://github.com/apple/swift-argument-parser.git", from: "1.3.0"),
                    .package(url: "https://github.com/vapor/vapor", from: "4.0.0"),
                ]
            )"#,
        )
        .unwrap();
        fs::create_dir_all(directory.join("Orbit.xcodeproj")).unwrap();
        fs::write(directory.join("Dockerfile"), "FROM swift\n").unwrap();
        let analysis = analyze_manifests(&directory);
        let info = analysis.info.unwrap();
        assert_eq!(info.name.as_deref(), Some("Orbit"));
        assert_eq!(info.dependencies, vec!["swift-argument-parser", "vapor"]);
        assert_eq!(
            analysis.frameworks,
            vec!["ArgumentParser", "Vapor", "Xcode", "SwiftPM", "Docker"]
        );
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn scans_nested_roots_once_relative_to_the_closest_root() {
        let directory = temp_dir("scan");
        for repo in ["alpha", "group/beta"] {
            let path = directory.join(repo);
            fs::create_dir_all(&path).unwrap();
            git2::Repository::init(&path).unwrap();
            fs::write(
                path.join("README.md"),
                "# Repo\n\nA small repository used to test scanning.\n",
            )
            .unwrap();
        }
        let roots = vec![directory.clone(), directory.join("group")];
        let finished = AtomicUsize::new(0);
        let analyses = scan_roots(&roots, &ScanContext::default(), |done, total, _| {
            assert!(done <= total);
            finished.fetch_max(done, Ordering::Relaxed);
        });
        let found: Vec<(&str, &str)> = analyses
            .iter()
            .map(|analysis| {
                (
                    analysis.summary.name.as_str(),
                    analysis.summary.relative_path.as_str(),
                )
            })
            .collect();
        assert_eq!(found, vec![("alpha", "alpha"), ("beta", "beta")]);
        assert_eq!(finished.load(Ordering::Relaxed), 2);
        assert_eq!(
            analyses[0].summary.activity.len(),
            crate::models::ACTIVITY_WEEKS
        );
        assert!(analyses[0].readme_markdown.is_some());
        assert_eq!(
            analyses[0].summary.summary.as_deref(),
            Some("A small repository used to test scanning.")
        );
        let _ = fs::remove_dir_all(&directory);
    }

    #[test]
    fn scans_real_directory_when_requested() {
        let Ok(root) = std::env::var("STARING_TEST_SCAN_DIR") else {
            return;
        };
        let started = std::time::Instant::now();
        let context = ScanContext {
            now: crate::store::now_secs(),
            ..ScanContext::default()
        };
        let analyses = scan_roots(&[PathBuf::from(&root)], &context, |_, _, _| {});
        println!(
            "scanned {} repos in {:?}",
            analyses.len(),
            started.elapsed()
        );
        if let Ok(output) = std::env::var("STARING_TEST_SCAN_OUTPUT") {
            let summaries: Vec<&RepoSummary> =
                analyses.iter().map(|analysis| &analysis.summary).collect();
            fs::write(output, serde_json::to_vec(&summaries).unwrap()).unwrap();
        }
        for analysis in analyses.iter().take(12) {
            let repo = &analysis.summary;
            println!(
                "{} | {:?} | {:?} | mine={} | year={}",
                repo.name,
                repo.primary_language,
                repo.frameworks,
                repo.mine,
                repo.activity.iter().sum::<u32>()
            );
        }
    }
}
