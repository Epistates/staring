use crate::git_sync::GitInspection;
use crate::models::{
    CommitInfo, GitHubRepo, GitRemote, GitRepoStatus, LanguageStat, ManifestInfo, RepoSummary,
    ScriptEntry,
};
use ignore::WalkBuilder;
use regex::Regex;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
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
}

fn read_git_info(path: &Path) -> GitInfo {
    let Ok(repository) = git2::Repository::open(path) else {
        return GitInfo::default();
    };
    let inspection = GitInspection::from_repository(&repository);
    let mut remote_url = repository
        .find_remote("origin")
        .ok()
        .and_then(|remote| remote.url().map(|url| url.to_string()));
    if remote_url.is_none() {
        if let Ok(names) = repository.remotes() {
            for name in names.iter().flatten() {
                if let Ok(remote) = repository.find_remote(name) {
                    if let Some(url) = remote.url() {
                        remote_url = Some(url.to_string());
                        break;
                    }
                }
            }
        }
    }
    GitInfo {
        branch: inspection.branch,
        commit: inspection.commit,
        remote: remote_url.map(|url| parse_remote(&url)),
        status: GitRepoStatus {
            dirty: inspection.dirty,
            conflicted: inspection.conflicted,
            detached: inspection.detached,
            has_upstream: inspection.has_upstream,
            upstream: inspection.upstream,
            ahead: inspection.ahead,
            behind: inspection.behind,
        },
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

fn parse_cargo_toml(path: &Path) -> Option<ManifestInfo> {
    let contents = fs::read_to_string(path.join("Cargo.toml")).ok()?;
    let value: toml::Value = toml::from_str(&contents).ok()?;
    let package = value.get("package")?;
    let mut dependencies = Vec::new();
    for key in ["dependencies", "dev-dependencies", "build-dependencies"] {
        if let Some(table) = value.get(key).and_then(|field| field.as_table()) {
            dependencies.extend(table.keys().cloned());
        }
    }
    let keywords = package
        .get("keywords")
        .and_then(|field| field.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str())
                .map(|item| item.to_string())
                .collect()
        })
        .unwrap_or_default();
    Some(ManifestInfo {
        kind: "Cargo.toml".to_string(),
        name: package
            .get("name")
            .and_then(|field| field.as_str())
            .map(|field| field.to_string()),
        version: package
            .get("version")
            .and_then(|field| field.as_str())
            .map(|field| field.to_string()),
        description: package
            .get("description")
            .and_then(|field| field.as_str())
            .map(|field| field.to_string()),
        license: package
            .get("license")
            .and_then(|field| field.as_str())
            .map(|field| field.to_string()),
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
        dependencies.extend(table.keys().cloned());
    }
    let keywords = project
        .get("keywords")
        .and_then(|field| field.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str())
                .map(|item| item.to_string())
                .collect()
        })
        .unwrap_or_default();
    Some(ManifestInfo {
        kind: "pyproject.toml".to_string(),
        name: project
            .get("name")
            .and_then(|field| field.as_str())
            .map(|field| field.to_string()),
        version: project
            .get("version")
            .and_then(|field| field.as_str())
            .map(|field| field.to_string()),
        description: project
            .get("description")
            .and_then(|field| field.as_str())
            .map(|field| field.to_string()),
        license: project
            .get("license")
            .and_then(|field| field.as_str())
            .map(|field| field.to_string()),
        keywords,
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
        } else if in_require_block && !trimmed.is_empty() && !trimmed.starts_with("//") {
            if let Some(module) = trimmed.split_whitespace().next() {
                dependencies.push(module.to_string());
            }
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
            _ => None,
        };
        if let Some(framework) = framework {
            if seen.insert(framework) {
                frameworks.push(framework.to_string());
            }
        }
        if frameworks.len() >= 8 {
            break;
        }
    }
    frameworks
}

#[derive(Debug, Default)]
pub struct ManifestAnalysis {
    pub info: Option<ManifestInfo>,
    pub frameworks: Vec<String>,
}

pub fn analyze_manifests(repo_path: &Path) -> ManifestAnalysis {
    let mut manifests = Vec::new();
    if repo_path.join("package.json").is_file() {
        if let Some(manifest) = parse_package_json(repo_path) {
            manifests.push(manifest);
        }
    }
    if repo_path.join("Cargo.toml").is_file() {
        if let Some(manifest) = parse_cargo_toml(repo_path) {
            manifests.push(manifest);
        }
    }
    if repo_path.join("pyproject.toml").is_file() {
        if let Some(manifest) = parse_pyproject(repo_path) {
            manifests.push(manifest);
        }
    }
    if repo_path.join("go.mod").is_file() {
        if let Some(manifest) = parse_go_mod(repo_path) {
            manifests.push(manifest);
        }
    }
    if manifests.is_empty() && repo_path.join("requirements.txt").is_file() {
        if let Some(manifest) = parse_requirements(repo_path) {
            manifests.push(manifest);
        }
    }
    if manifests.is_empty() && repo_path.join("composer.json").is_file() {
        if let Some(manifest) = parse_composer(repo_path) {
            manifests.push(manifest);
        }
    }
    if manifests.is_empty() && repo_path.join("Gemfile").is_file() {
        if let Some(manifest) = parse_gemfile(repo_path) {
            manifests.push(manifest);
        }
    }
    if manifests.is_empty() {
        return ManifestAnalysis::default();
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
    let frameworks = detect_frameworks(&merged.dependencies);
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

pub fn analyze_repo(
    path: &Path,
    root: &Path,
    tags: &HashMap<String, Vec<String>>,
    starred: &HashSet<String>,
    github_cache: &HashMap<String, GitHubRepo>,
) -> RepoSummary {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string_lossy().to_string());
    let relative_path = path
        .strip_prefix(root)
        .ok()
        .map(|relative| relative.to_string_lossy().to_string())
        .filter(|relative| !relative.is_empty())
        .unwrap_or_else(|| name.clone());
    let readme_path = find_readme(path);
    let readme_markdown = readme_path
        .as_ref()
        .and_then(|readme| read_text_lossy(readme, MAX_README_BYTES));
    let readme_summary = readme_markdown.as_deref().and_then(extract_summary);
    let manifest_analysis = analyze_manifests(path);
    let manifest_info = manifest_analysis.info;
    let (languages, _file_count) = language_stats(path);
    let primary_language = languages
        .iter()
        .find(|language| is_code_language(&language.name))
        .or_else(|| languages.first())
        .map(|language| language.name.clone());
    let git = read_git_info(path);
    let github = git
        .remote
        .as_ref()
        .and_then(|remote| remote.full_name())
        .and_then(|full_name| github_cache.get(&full_name.to_lowercase()).cloned());
    let is_starred = git
        .remote
        .as_ref()
        .and_then(|remote| remote.full_name())
        .map(|full_name| starred.contains(&full_name.to_lowercase()))
        .unwrap_or(false);
    let mut keywords = manifest_info
        .as_ref()
        .map(|manifest| manifest.keywords.clone())
        .unwrap_or_default();
    if let Some(markdown) = readme_markdown.as_deref() {
        keywords.extend(readme_keywords(markdown, &name));
    }
    if let Some(github) = github.as_ref() {
        keywords.extend(github.topics.clone());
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
        .clone()
        .or_else(|| github.as_ref().and_then(|repo| repo.description.clone()))
        .or_else(|| description.clone());
    let last_modified = git
        .commit
        .as_ref()
        .map(|commit| commit.timestamp)
        .filter(|timestamp| *timestamp > 0)
        .unwrap_or_else(|| directory_mtime(path));
    RepoSummary {
        id: path.to_string_lossy().to_string(),
        name,
        path: path.to_string_lossy().to_string(),
        relative_path,
        description,
        summary,
        readme_path: readme_path.map(|readme| readme.to_string_lossy().to_string()),
        languages,
        primary_language,
        frameworks: manifest_analysis.frameworks,
        keywords,
        tags: tags
            .get(&path.to_string_lossy().to_string())
            .cloned()
            .unwrap_or_default(),
        manifest: manifest_info.as_ref().map(|manifest| manifest.kind.clone()),
        remote: git.remote,
        branch: git.branch,
        git_status: git.status,
        last_commit: git.commit,
        last_modified,
        stars: github.as_ref().map(|repo| repo.stargazers_count),
        is_starred,
        github,
    }
}

pub fn scan_directory<F>(
    root: &str,
    tags: &HashMap<String, Vec<String>>,
    starred: &HashSet<String>,
    github_cache: &HashMap<String, GitHubRepo>,
    mut progress: F,
) -> Vec<RepoSummary>
where
    F: FnMut(usize, usize, String),
{
    let root_path = PathBuf::from(root);
    let repositories = discover_repositories(&root_path);
    let total = repositories.len();
    let mut summaries = Vec::with_capacity(total);
    for (index, repository) in repositories.iter().enumerate() {
        progress(index, total, repository.to_string_lossy().to_string());
        summaries.push(analyze_repo(
            repository,
            &root_path,
            tags,
            starred,
            github_cache,
        ));
    }
    progress(total, total, String::new());
    summaries.sort_by(|left, right| {
        left.name
            .to_lowercase()
            .cmp(&right.name.to_lowercase())
            .then_with(|| left.relative_path.cmp(&right.relative_path))
    });
    summaries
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
    fn scans_real_directory_when_requested() {
        let Ok(root) = std::env::var("STARING_TEST_SCAN_DIR") else {
            return;
        };
        let started = std::time::Instant::now();
        let repos = scan_directory(
            &root,
            &HashMap::new(),
            &HashSet::new(),
            &HashMap::new(),
            |_, _, _| {},
        );
        println!("scanned {} repos in {:?}", repos.len(), started.elapsed());
        for repo in repos.iter().take(12) {
            println!(
                "{} | {:?} | {:?} | {:?}",
                repo.name,
                repo.primary_language,
                repo.frameworks,
                repo.summary
                    .as_deref()
                    .map(|summary| summary.chars().take(90).collect::<String>())
            );
        }
    }
}
