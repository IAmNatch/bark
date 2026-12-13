// The Hub's messages that Bark ignores, one empty override each, generated from UI/Qt/HubConnection.h at the
// pinned Ladybird tag. Included inside the Hub class of BarkLadybird.cpp, so it has no include guard.
    void crash_reports_changed() override { }
    void request_finished(u64, bool, Optional<u32>, Vector<HTTP::Header>, ByteString) override { }
    void app_open_new_tab(Vector<URL::URL>) override { }
    void app_open_new_window(Vector<URL::URL>) override { }
    void view_selected_text(u64, u64, Optional<ByteString>) override { }
    void view_close_preflight_finished(u64, u64, bool) override { }
    void view_page_dumps(u64, u64, Optional<String>) override { }
    void platform_features_description(u64, ByteString) override { }
    void pip_open(u64, u64, Gfx::IntSize) override { }
    void pip_hide(u64) override { }
    void pip_set_video_size(u64, Gfx::IntSize) override { }
    void pip_close(u64) override { }
    void notification_show(u64, u64, Optional<u64>, Web::NotificationsAPI::NotificationData, String, Optional<Gfx::ShareableBitmap>) override { }
    void notification_close(u64) override { }
    void geolocation_start() override { }
    void geolocation_request_position(u64) override { }
    void geolocation_cancel_position_request(u64) override { }
    void geolocation_start_watching(u64) override { }
    void geolocation_stop_watching(u64) override { }
    void translator_detect_language(u64, Web::TranslationLanguageSample) override { }
    void translator_target_languages(u64, String, Vector<String>) override { }
    void translator_create_session(u64, String, String, bool) override { }
    void translator_choose_session_model_again(u64, bool) override { }
    void translator_close_session(u64) override { }
    void translator_translate(u64, u64, Web::TranslationUnit) override { }
    void translator_open_language_download_settings() override { }
    void microphone_request_authorization() override { }
    void default_browser_make_default() override { }
    void gamepad_start(bool) override { }
    void gamepad_set_polling(bool) override { }
    void gamepad_rumble(u32, u16, u16, u32) override { }
    void gamepad_rumble_triggers(u32, u16, u16, u32) override { }
    void spell_checker_close_document(i64) override { }
    void spell_checker_check(u64, i64, Utf16String) override { }
    void spell_checker_guesses(u64, i64, Utf16String) override { }
    void spell_checker_ignore(i64, Utf16String) override { }
    void spell_checker_learn(i64, Utf16String) override { }
    void spell_checker_suggest(u64, i64, Utf16String, u32) override { }
    void app_focus_view_from_notification(u64) override { }
    void app_open_url_in_new_tab_from_notification(URL::URL, Optional<u64>, WebView::IsPrivate) override { }
    void external_url_resolve_handler(u64, URL::URL) override { }
    void external_url_launch(u64, u64, URL::URL) override { }
    void external_url_release_handler(u64) override { }
    void download_added(Hub::DownloadState) override { }
    void download_updated(Hub::DownloadState) override { }
    void download_removed(u64, WebView::IsPrivate) override { }
    void app_open_url_in_new_window(URL::URL, WebView::IsPrivate) override { }
    void app_open_navigation_in_new_window(Web::HTML::PreparedNavigationDescriptor, WebView::IsPrivate) override { }
    void app_insert_clipboard_item(Web::Clipboard::SystemClipboardItem) override { }
    void app_update_tabs_display() override { }
    void app_did_clear_history_since(UnixDateTime) override { }
    void app_quit_for_signal() override { }
    void app_did_enable_devtools(u16) override { }
    void app_did_disable_devtools() override { }
    void app_gpu_painting_changed(bool) override { }
    void app_open_urls_in_new_tabs(Vector<URL::URL>) override { }
    void app_activate_or_open_tab_with_url(URL::URL) override { }
    void app_open_view_in_new_tab(u64, Optional<u64>, WebView::IsPrivate, Web::HTML::ActivateTab) override { }
    void app_display_error_dialog(String) override { }
    void app_display_update_check_result(WebView::UpdateCheckResult::Kind, Optional<String>, WebView::InstallMethod, WebView::UpdateCheckTrigger) override { }
    void app_display_download_confirmation_dialog(String, ByteString) override { }
    void app_read_clipboard_item(u64) override { }
    void app_ask_user_for_download_path(u64, ByteString) override { }
    void settings_changed(ByteString, u64) override { }
    void web_ui_opened(u64, String, WebView::IsPrivate) override { }
    void web_ui_message(u64, String, JsonValue) override { }
    void web_ui_closed(u64) override { }
    void view_request_context_menu(u64, WebView::ContextMenuRequest) override { }
    void view_did_make_link_to_highlight(u64, Optional<URL::URL>) override { }
    void view_session_history_changed(u64, WebView::SessionHistorySnapshot, URL::URL) override { }
    void view_visited_page(u64, URL::URL, Optional<String>, WebView::HistoryVisitTransition) override { }
    void view_visited_page_title_change(u64, URL::URL, String) override { }
    void view_favicon_change(u64, Optional<Gfx::ShareableBitmap>) override { }
    void view_request_date_picker(u64, Utf16String, Utf16String, Utf16String, Utf16String) override { }
    void view_request_dictionary_lookup(u64, WebView::DictionaryLookup, Gfx::IntPoint) override { }
    void view_update_zoom(u64) override { }
    void view_navigation_load_finish(u64, URL::URL) override { }
    void view_install_backing_stores(u64, u64, Vector<i32>, Vector<Gfx::SharedImage>) override { }
    void view_add_backing_stores(u64, Vector<i32>, Vector<Gfx::SharedImage>) override { }
    void view_retire_backing_stores(u64, Vector<i32>) override { }
    void view_present_backing_store(u64, u64, i32, Gfx::IntSize, double) override { }
    void view_accept_presented_backing_store(u64, i32, Gfx::IntRect) override { }
    void view_keep_front_backing_store_as_backup(u64) override { }
    void view_clear_backup_backing_store(u64) override { }
    void view_clear_backing_stores(u64) override { }
    void view_did_present_frame_in_remote_layer(u64, Gfx::IntSize, double) override { }
    void view_did_take_frame_snapshot(u64, u64, Optional<Gfx::ShareableBitmap>) override { }
    void view_finish_handling_key_event(u64, u64, Web::KeyEvent) override { }
    void view_finish_handling_mouse_event(u64, u64, Web::MouseEvent, Web::EventResult) override { }
    void view_finish_handling_drag_event(u64, u64, Web::DragEvent) override { }
    void view_release_input(u64, u64) override { }
    void view_state_changed(u64, Hub::ViewState) override { }
    void view_activate_tab(u64) override { }
    void view_link_hover(u64, URL::URL) override { }
    void view_link_unhover(u64) override { }
    void view_browser_history_traversal_complete(u64) override { }
    void view_input_method_state_change(u64) override { }
    void view_enter_tooltip_area(u64, ByteString) override { }
    void view_leave_tooltip_area(u64) override { }
    void view_content_blocking_change(u64, WebView::ContentBlockingSnapshot) override { }
    void view_request_set_prompt_text(u64, Utf16String) override { }
    void view_before_browser_initiated_navigation(u64) override { }
    void view_request_accept_dialog(u64) override { }
    void view_request_dismiss_dialog(u64) override { }
    void view_request_website_issue_report(u64) override { }
    void view_request_screenshot(u64) override { }
    void view_accessibility_tree_received(u64, u64, Vector<WebView::AccessibilityNodeData>) override { }
    void view_accessibility_tree_changed(u64, u64, u64, WebView::AccessibilityTreeDelta) override { }
    void view_accessibility_focus_changed(u64, i64) override { }
    void view_restore_window(u64) override { }
    void view_reposition_window(u64, Gfx::IntPoint) override { }
    void view_resize_window(u64, Gfx::IntSize) override { }
    void view_maximize_window(u64) override { }
    void view_minimize_window(u64) override { }
    void view_fullscreen_window(u64) override { }
    void view_exit_fullscreen_window(u64) override { }
    void view_request_color_picker(u64, Color) override { }
    void view_cancel_permission_prompt(u64, WebView::PermissionPromptRequest) override { }
    void view_tab_indicator_change(u64, WebView::TabIndicator, bool) override { }
    void view_request_select_dropdown(u64, Gfx::IntPoint, i32, Vector<Web::HTML::SelectItem>) override { }
    void view_picture_in_picture_control_activated(u64, Compositing::PictureInPictureControl) override { }
    void view_page_background_color_change(u64, Gfx::Color) override { }
    void view_screen_wake_lock_state_changed(u64, Web::ScreenWakeLockState) override { }
    void view_crash_overlay_state_change(u64, bool) override { }
    void view_crash_report_saved(u64) override { }
    void view_performance_stats(u64, WebView::TabPerformanceStats) override { }
