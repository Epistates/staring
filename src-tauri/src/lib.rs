mod commands;
mod git_info;
mod git_sync;
mod github;
mod launch;
mod models;
mod process;
mod readme_index;
mod scanner;
mod store;

use readme_index::ReadmeIndex;
use reqwest::Client;
use std::sync::{Arc, Mutex};
use store::Store;
use tauri::Manager;

pub struct AppState {
    pub store: Store,
    pub http: Client,
    pub git_operation: Arc<Mutex<()>>,
    pub readmes: ReadmeIndex,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let store = Store::load(data_dir);
            let http = github::http_client()?;
            app.manage(AppState {
                store,
                http,
                git_operation: Arc::new(Mutex::new(())),
                readmes: ReadmeIndex::default(),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::update_settings,
            commands::set_active_roots,
            commands::forget_roots,
            commands::cached_library,
            commands::scan_roots,
            commands::refresh_repos,
            commands::get_repo_details,
            commands::search_readmes,
            commands::list_directory,
            commands::read_text_file,
            commands::set_repo_tags,
            commands::clear_github_cache,
            commands::detect_github_token,
            commands::detect_apps,
            commands::open_path,
            commands::reveal_path,
            commands::open_in_editor,
            commands::open_in_terminal,
            commands::github_validate_token,
            commands::github_starred,
            commands::github_repo,
            commands::github_readme,
            commands::github_sync,
            commands::pull_repository,
            commands::pull_repositories,
            commands::fetch_repositories,
            commands::clone_repositories,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
