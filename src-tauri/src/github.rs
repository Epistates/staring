use crate::models::{GitHubRepo, GitHubSyncIssue, GitHubSyncReport, GitHubUser};
use crate::store::{Store, now_secs};
use futures_util::stream::{self, StreamExt};
use reqwest::header::{
    ACCEPT, AUTHORIZATION, ETAG, HeaderMap, HeaderValue, IF_NONE_MATCH, USER_AGENT,
};
use reqwest::{Client, StatusCode};
use serde::Deserialize;
use std::time::{Duration, UNIX_EPOCH};

const REPO_TTL_SECS: i64 = 12 * 60 * 60;
const STARRED_TTL_SECS: i64 = 30 * 60;
const README_TTL_SECS: i64 = 24 * 60 * 60;
/// Concurrent repository lookups during a metadata sync.
const SYNC_CONCURRENCY: usize = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum GitHubErrorKind {
    RateLimit,
    Authentication,
    Access,
    NotFound,
    Network,
    Other,
}

#[derive(Debug, Clone)]
pub(crate) struct GitHubError {
    pub(crate) kind: GitHubErrorKind,
    pub(crate) message: String,
}

impl GitHubError {
    fn new(kind: GitHubErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }

    pub(crate) fn is_sync_fatal(&self) -> bool {
        matches!(
            self.kind,
            GitHubErrorKind::RateLimit | GitHubErrorKind::Authentication | GitHubErrorKind::Network
        )
    }
}

#[derive(Debug, Deserialize)]
struct ApiOwner {
    login: String,
    avatar_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ApiLicense {
    name: Option<String>,
    spdx_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ApiRepo {
    id: u64,
    name: String,
    full_name: String,
    owner: ApiOwner,
    description: Option<String>,
    html_url: String,
    clone_url: String,
    language: Option<String>,
    #[serde(default)]
    topics: Vec<String>,
    #[serde(default)]
    stargazers_count: u32,
    #[serde(default)]
    forks_count: u32,
    #[serde(default)]
    open_issues_count: u32,
    #[serde(default)]
    default_branch: String,
    homepage: Option<String>,
    #[serde(default)]
    archived: bool,
    #[serde(default)]
    fork: bool,
    #[serde(default)]
    private: bool,
    pushed_at: Option<String>,
    updated_at: Option<String>,
    license: Option<ApiLicense>,
}

impl From<ApiRepo> for GitHubRepo {
    fn from(repo: ApiRepo) -> Self {
        let license = repo.license.and_then(|license| {
            license
                .spdx_id
                .filter(|spdx| !spdx.is_empty() && spdx != "NOASSERTION")
                .or(license.name)
        });
        Self {
            id: repo.id,
            full_name: repo.full_name,
            name: repo.name,
            owner: repo.owner.login,
            owner_avatar_url: repo.owner.avatar_url,
            description: repo.description,
            html_url: repo.html_url,
            clone_url: repo.clone_url,
            language: repo.language,
            topics: repo.topics,
            stargazers_count: repo.stargazers_count,
            forks_count: repo.forks_count,
            open_issues_count: repo.open_issues_count,
            default_branch: if repo.default_branch.is_empty() {
                "main".to_string()
            } else {
                repo.default_branch
            },
            homepage: repo.homepage.filter(|homepage| !homepage.is_empty()),
            archived: repo.archived,
            fork: repo.fork,
            private: repo.private,
            pushed_at: repo.pushed_at,
            updated_at: repo.updated_at,
            license,
        }
    }
}

#[derive(Debug, Deserialize)]
struct ApiUser {
    login: String,
    avatar_url: Option<String>,
    name: Option<String>,
}

fn request_with_accept(
    client: &Client,
    url: &str,
    token: Option<&str>,
    accept: &'static str,
) -> reqwest::RequestBuilder {
    let mut builder = client
        .get(url)
        .header(USER_AGENT, "staring/0.1")
        .header(ACCEPT, accept)
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(token) = token.filter(|token| !token.trim().is_empty()) {
        builder = builder.header(AUTHORIZATION, format!("Bearer {}", token.trim()));
    }
    builder
}

fn request(client: &Client, url: &str, token: Option<&str>) -> reqwest::RequestBuilder {
    request_with_accept(client, url, token, "application/vnd.github+json")
}

fn rate_limit_headers(headers: &HeaderMap) -> bool {
    headers.contains_key("retry-after")
        || headers
            .get("x-ratelimit-remaining")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<u64>().ok())
            == Some(0)
}

fn is_rate_limited(status: StatusCode, headers: &HeaderMap) -> bool {
    status == StatusCode::TOO_MANY_REQUESTS
        || (status == StatusCode::FORBIDDEN && rate_limit_headers(headers))
}

fn rate_limit_message(response: &reqwest::Response) -> String {
    let wait = response
        .headers()
        .get("x-ratelimit-reset")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<i64>().ok())
        .map(|timestamp| (timestamp - now_secs()).max(60))
        .or_else(|| {
            response
                .headers()
                .get("retry-after")
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse::<i64>().ok())
                .map(|seconds| seconds.max(1))
        })
        .map(|seconds| {
            let minutes = (seconds + 59) / 60;
            format!(" Try again in about {minutes} minute(s).")
        })
        .unwrap_or_default();
    format!("GitHub rate limit reached.{wait} Add a token in Settings for a higher limit.")
}

async fn ensure_success(response: reqwest::Response) -> Result<reqwest::Response, GitHubError> {
    if response.status().is_success() {
        return Ok(response);
    }
    let status = response.status();
    let error = match status {
        StatusCode::UNAUTHORIZED => GitHubError::new(
            GitHubErrorKind::Authentication,
            "GitHub authentication failed. Check your token in Settings.",
        ),
        StatusCode::FORBIDDEN if is_rate_limited(status, response.headers()) => {
            GitHubError::new(GitHubErrorKind::RateLimit, rate_limit_message(&response))
        }
        StatusCode::TOO_MANY_REQUESTS => {
            GitHubError::new(GitHubErrorKind::RateLimit, rate_limit_message(&response))
        }
        StatusCode::FORBIDDEN => GitHubError::new(
            GitHubErrorKind::Access,
            "GitHub access forbidden. The repository may be private, or your token may not have permission to read it.",
        ),
        StatusCode::NOT_FOUND => GitHubError::new(
            GitHubErrorKind::NotFound,
            "Not found on GitHub. It may be private, deleted, or inaccessible to your token.",
        ),
        _ => {
            let body = response.text().await.unwrap_or_default();
            let detail: String = body.chars().take(240).collect();
            GitHubError::new(
                GitHubErrorKind::Other,
                format!("GitHub request failed ({status}). {detail}"),
            )
        }
    };
    Err(error)
}

fn etag_of(response: &reqwest::Response) -> Option<String> {
    response
        .headers()
        .get(ETAG)
        .and_then(|value: &HeaderValue| value.to_str().ok())
        .map(|value| value.to_string())
}

pub async fn validate_token(client: &Client, token: &str) -> Result<GitHubUser, String> {
    let response = request(client, "https://api.github.com/user", Some(token))
        .send()
        .await
        .map_err(|error| format!("Could not reach GitHub: {error}"))?;
    let response = ensure_success(response)
        .await
        .map_err(|error| error.message)?;
    let user: ApiUser = response
        .json()
        .await
        .map_err(|error| format!("Could not parse GitHub response: {error}"))?;
    Ok(GitHubUser {
        login: user.login,
        avatar_url: user.avatar_url,
        name: user.name,
    })
}

pub async fn starred(
    store: &Store,
    client: &Client,
    refresh: bool,
) -> Result<Vec<GitHubRepo>, String> {
    if !refresh
        && let Some(cached) = store.cached_starred()
        && now_secs() - cached.fetched_at < STARRED_TTL_SECS
    {
        return Ok(cached.repos);
    }
    let settings = store.settings();
    let Some(token) = settings.github_token else {
        if let Some(cached) = store.cached_starred() {
            return Ok(cached.repos);
        }
        return Err(
            "Add a GitHub token in Settings to load your starred repositories.".to_string(),
        );
    };
    let mut repos = Vec::new();
    for page in 1..=10 {
        let url = format!(
            "https://api.github.com/user/starred?per_page=100&page={page}&sort=created&direction=desc"
        );
        let response = request(client, &url, Some(&token)).send().await;
        let response = match response {
            Ok(response) => response,
            Err(error) => {
                if let Some(cached) = store.cached_starred() {
                    return Ok(cached.repos);
                }
                return Err(format!("Could not reach GitHub: {error}"));
            }
        };
        let response = match ensure_success(response).await {
            Ok(response) => response,
            Err(error) => {
                if let Some(cached) = store.cached_starred() {
                    return Ok(cached.repos);
                }
                return Err(error.message);
            }
        };
        let page_repos: Vec<ApiRepo> = response
            .json()
            .await
            .map_err(|error| format!("Could not parse GitHub response: {error}"))?;
        let count = page_repos.len();
        repos.extend(page_repos.into_iter().map(GitHubRepo::from));
        if count < 100 {
            break;
        }
    }
    let _ = store.put_cached_starred(repos.clone());
    Ok(repos)
}

async fn fetch_repo(
    store: &Store,
    client: &Client,
    owner: &str,
    repo_name: &str,
    refresh: bool,
    persist: bool,
) -> Result<GitHubRepo, GitHubError> {
    let full_name = format!("{owner}/{repo_name}");
    let cached = store.cached_repo(&full_name);
    if !refresh
        && let Some(cached) = cached.as_ref()
        && now_secs() - cached.fetched_at < REPO_TTL_SECS
    {
        return Ok(cached.repo.clone());
    }
    let token = store.settings().github_token;
    let mut builder = request(
        client,
        &format!("https://api.github.com/repos/{owner}/{repo_name}"),
        token.as_deref(),
    );
    if let Some(etag) = cached.as_ref().and_then(|cached| cached.etag.clone()) {
        builder = builder.header(IF_NONE_MATCH, etag);
    }
    let response = builder.send().await.map_err(|error| {
        GitHubError::new(
            GitHubErrorKind::Network,
            format!("Could not reach GitHub: {error}"),
        )
    })?;
    if response.status() == StatusCode::NOT_MODIFIED {
        if let Some(cached) = cached {
            let _ = store.put_cached_repo(cached.repo.clone(), cached.etag.clone(), persist);
            return Ok(cached.repo);
        }
        return Err(GitHubError::new(
            GitHubErrorKind::Other,
            "GitHub returned an empty cache validation response.",
        ));
    }
    let etag = etag_of(&response);
    let response = ensure_success(response).await?;
    let api_repo: ApiRepo = response.json().await.map_err(|error| {
        GitHubError::new(
            GitHubErrorKind::Other,
            format!("Could not parse GitHub response: {error}"),
        )
    })?;
    let repo = GitHubRepo::from(api_repo);
    let _ = store.put_cached_repo(repo.clone(), etag, persist);
    Ok(repo)
}

pub async fn repo(
    store: &Store,
    client: &Client,
    owner: &str,
    repo_name: &str,
    refresh: bool,
) -> Result<GitHubRepo, String> {
    let full_name = format!("{owner}/{repo_name}");
    match fetch_repo(store, client, owner, repo_name, refresh, true).await {
        Ok(repo) => Ok(repo),
        Err(error) => {
            if let Some(cached) = store.cached_repo(&full_name) {
                return Ok(cached.repo);
            }
            if error.kind == GitHubErrorKind::NotFound {
                return Err(format!("{full_name} was not found on GitHub."));
            }
            Err(error.message)
        }
    }
}

/// Fetches metadata for many repositories with bounded concurrency and a
/// single cache write. Rate limit, authentication, and network failures stop
/// the sync; repositories already fetched are still returned and cached.
pub async fn sync_repos<F>(
    store: &Store,
    client: &Client,
    full_names: &[String],
    progress: F,
) -> GitHubSyncReport
where
    F: Fn(usize, usize, &str),
{
    let mut unique = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for full_name in full_names {
        if let Some((owner, repo)) = full_name.split_once('/')
            && !owner.is_empty()
            && !repo.is_empty()
            && seen.insert(full_name.to_lowercase())
        {
            unique.push((owner.to_string(), repo.to_string(), full_name.clone()));
        }
    }
    let total = unique.len();
    let mut report = GitHubSyncReport::default();
    let mut done = 0usize;
    let mut lookups = stream::iter(unique)
        .map(|(owner, repo, full_name)| async move {
            let outcome = fetch_repo(store, client, &owner, &repo, false, false).await;
            (full_name, outcome)
        })
        .buffer_unordered(SYNC_CONCURRENCY);
    while let Some((full_name, outcome)) = lookups.next().await {
        done += 1;
        progress(done, total, &full_name);
        match outcome {
            Ok(repo) => report.repos.push(repo),
            Err(error) if error.is_sync_fatal() => {
                report.stopped = Some(error.message);
                break;
            }
            Err(error) => report.issues.push(GitHubSyncIssue {
                repo: full_name,
                message: error.message,
            }),
        }
    }
    drop(lookups);
    let _ = store.flush_github_cache();
    report
}

pub async fn readme(
    store: &Store,
    client: &Client,
    owner: &str,
    repo_name: &str,
    refresh: bool,
) -> Result<String, String> {
    let path = store.readme_path(owner, repo_name);
    let cached = std::fs::read_to_string(&path).ok();
    if !refresh && let (Some(contents), Ok(metadata)) = (cached.as_ref(), std::fs::metadata(&path))
    {
        let modified = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs() as i64)
            .unwrap_or(0);
        if now_secs() - modified < README_TTL_SECS {
            return Ok(contents.clone());
        }
    }
    let token = store.settings().github_token;
    let response = request_with_accept(
        client,
        &format!("https://api.github.com/repos/{owner}/{repo_name}/readme"),
        token.as_deref(),
        "application/vnd.github.raw+json",
    )
    .send()
    .await;
    let response = match response {
        Ok(response) => response,
        Err(error) => {
            if let Some(cached) = cached {
                return Ok(cached);
            }
            return Err(format!("Could not reach GitHub: {error}"));
        }
    };
    if response.status() == StatusCode::NOT_FOUND {
        if let Some(cached) = cached {
            return Ok(cached);
        }
        return Err("This repository does not have a README.".to_string());
    }
    let response = match ensure_success(response).await {
        Ok(response) => response,
        Err(error) => {
            if let Some(cached) = cached {
                return Ok(cached);
            }
            return Err(error.message);
        }
    };
    let contents = response
        .text()
        .await
        .map_err(|error| format!("Could not read README: {error}"))?;
    let _ = std::fs::write(&path, &contents);
    Ok(contents)
}

pub fn http_client() -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(25))
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forbidden_is_only_a_rate_limit_when_headers_say_so() {
        let mut headers = HeaderMap::new();
        assert!(!is_rate_limited(StatusCode::FORBIDDEN, &headers));

        headers.insert("x-ratelimit-remaining", HeaderValue::from_static("25"));
        assert!(!is_rate_limited(StatusCode::FORBIDDEN, &headers));

        headers.insert("x-ratelimit-remaining", HeaderValue::from_static("0"));
        assert!(is_rate_limited(StatusCode::FORBIDDEN, &headers));

        headers.clear();
        headers.insert("retry-after", HeaderValue::from_static("60"));
        assert!(is_rate_limited(StatusCode::FORBIDDEN, &headers));

        assert!(!is_rate_limited(StatusCode::UNAUTHORIZED, &headers));
        assert!(is_rate_limited(
            StatusCode::TOO_MANY_REQUESTS,
            &HeaderMap::new()
        ));
    }

    #[test]
    fn sync_stops_only_for_global_request_failures() {
        for kind in [
            GitHubErrorKind::RateLimit,
            GitHubErrorKind::Authentication,
            GitHubErrorKind::Network,
        ] {
            assert!(GitHubError::new(kind, "failed").is_sync_fatal());
        }
        for kind in [
            GitHubErrorKind::Access,
            GitHubErrorKind::NotFound,
            GitHubErrorKind::Other,
        ] {
            assert!(!GitHubError::new(kind, "failed").is_sync_fatal());
        }
    }
}
