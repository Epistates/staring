mod commands;
mod git_sync;
mod github;
mod models;
mod scanner;
mod store;

use reqwest::Client;
use std::sync::{Arc, Mutex};
use store::Store;
use tauri::Manager;

pub struct AppState {
    pub store: Store,
    pub http: Client,
    pub git_operation: Arc<Mutex<()>>,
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
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::scan_directory,
            commands::scan_directories,
            commands::get_repo_details,
            commands::search_readmes,
            commands::list_directory,
            commands::read_text_file,
            commands::get_settings,
            commands::save_settings,
            commands::set_repo_tags,
            commands::get_all_tags,
            commands::clear_github_cache,
            commands::detect_github_token,
            commands::open_path,
            commands::reveal_path,
            commands::open_in_editor,
            commands::github_validate_token,
            commands::github_starred,
            commands::github_repo,
            commands::github_readme,
            commands::github_sync_local,
            commands::pull_repository,
            commands::pull_repositories,
            commands::clone_repositories,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
