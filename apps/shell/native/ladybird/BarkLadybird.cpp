/*
 * Bark's host for Ladybird pages, built inside a Ladybird checkout (see `apps/shell/scripts/ladybird.ts`).
 *
 * It takes the place of Ladybird's own UI: it starts the Hub, makes a Hub view for each Bark page, and passes Bark's
 * commands and the views' events as JSON lines on stdin and stdout, in the portable host's protocol
 * (`apps/shell/src/engine/portable/transport.ts`). It draws nothing. Ladybird's Compositor commits each view into a
 * CoreAnimation context, and Bark's WebKit addon shows that context in Bark's window by its ID (the `Layer` event).
 * Input comes back from that addon as `mouse` and `key` commands, already in Ladybird's terms.
 */

#include <AK/HashMap.h>
#include <AK/Hex.h>
#include <AK/JsonArray.h>
#include <AK/JsonObject.h>
#include <AK/JsonValue.h>
#include <AK/NonnullOwnPtr.h>
#include <AK/StringBuilder.h>
#include <AK/Utf8View.h>
#include <Hub/HubClientEndpoint.h>
#include <Hub/HubServerEndpoint.h>
#include <LibCore/EventLoop.h>
#include <LibCore/MachPort.h>
#include <LibCore/Notifier.h>
#include <LibCore/Process.h>
#include <LibCore/Resource.h>
#include <LibCore/System.h>
#include <LibCore/Timer.h>
#include <LibGfx/SystemTheme.h>
#include <LibIPC/ConnectionToServer.h>
#include <LibIPC/Encoder.h>
#include <LibIPC/Message.h>
#include <LibIPC/MachBootstrapListener.h>
#include <LibIPC/Transport.h>
#include <LibIPC/TransportBootstrapMach.h>
#include <LibMain/Main.h>
#include <LibURL/Parser.h>
#include <LibWebCommon/WebView/Utilities.h>

#include <errno.h>
#include <math.h>
#include <unistd.h>

namespace Bark {

static void emit(StringView tag, i64 id, JsonObject fields = {})
{
    fields.set("_tag"sv, JsonValue { tag });
    fields.set("id"sv, JsonValue { id });
    outln("{}", fields.serialized());
    fflush(stdout);
}

static void reply(i64 serial, JsonValue value, Optional<StringView> error = {})
{
    JsonObject fields;
    fields.set("value"sv, move(value));
    if (error.has_value())
        fields.set("error"sv, JsonValue { *error });
    emit("Result"sv, serial, move(fields));
}

struct Page {
    AK_ALLOC_WITH_KMALLOC;

    i64 id { 0 };
    u64 view_id { 0 };
    double scale { 2 };
    Gfx::IntSize size { 900, 700 };
    // Bark hears of loads only from its first navigation on, not of the blank page a view starts with, and hears
    // that one started before it hears where it went.
    bool navigated { false };
    bool loading { false };
    // The address the view shows. While a load is under way it is the provisional one, and Bark hears of it only
    // when the new document commits.
    Optional<URL::URL> url;
    bool muted { false };
    // The find Bark asked for last, which Ladybird's answer is for.
    i64 find_request { 0 };
    Utf16String find_text;
};

// A view the Hub made for a page's `window.open` or a link with a target. Bark opens it as a tab of its own, so the
// host waits for the view's first web address, hands that on with an `Open` event, and closes the view. A popup
// that never gets one is closed after a while, and with its opener.
struct Popup {
    i64 opener { 0 };
    RefPtr<Core::Timer> deadline;
};

static HashMap<i64, NonnullOwnPtr<Page>> s_pages;
static HashMap<u64, Page*> s_views;
static HashMap<u64, Popup> s_popups;

static Page* page_of_view(u64 view_id) { return s_views.get(view_id).value_or(nullptr); }

// The page, when Bark has navigated it and so wants to hear of its loads.
static Page* navigated_page_of_view(u64 view_id)
{
    auto* page = page_of_view(view_id);
    return page && page->navigated ? page : nullptr;
}

static void start_loading(Page& page)
{
    if (exchange(page.loading, true))
        return;
    emit("Start"sv, page.id);
}

class HubClient;
static RefPtr<HubClient> s_hub;

static Core::AnonymousBuffer system_theme()
{
    static Optional<Core::AnonymousBuffer> theme;
    if (!theme.has_value()) {
        auto ini = MUST(Core::Resource::load_from_uri("resource://themes/Default.ini"sv));
        theme = MUST(Gfx::load_system_theme(ini->filesystem_path().to_byte_string()));
    }
    return *theme;
}

// The UI's end of the connection to the Hub, as Ladybird's own UI has it (`UI/Qt/HubConnection.h`).
class HubClient final
    : public IPC::ConnectionToServer<HubClientEndpoint, HubServerEndpoint>
    , public HubClientEndpoint {
    C_OBJECT_ABSTRACT(HubClient)

public:
    explicit HubClient(NonnullOwnPtr<IPC::Transport> transport)
        : IPC::ConnectionToServer<HubClientEndpoint, HubServerEndpoint>(*this, move(transport))
    {
    }

    bool initialized { false };

private:
    // Without the Hub there is nothing left to show. Bark sees this process end and fails its pages.
    void die() override
    {
        if (initialized)
            Core::Process::terminate_immediately(1);
    }

    static void open_from(Optional<u64> source_view_id, URL::URL const& url)
    {
        if (!source_view_id.has_value())
            return;
        if (auto* page = page_of_view(*source_view_id)) {
            JsonObject fields;
            fields.set("url"sv, JsonValue { url.serialize() });
            emit("Open"sv, page->id, move(fields));
        }
    }

public:
    void close_popup(u64 view_id)
    {
        auto popup = s_popups.take(view_id);
        if (!popup.has_value())
            return;
        if (popup->deadline)
            popup->deadline->stop();
        async_destroy_view(view_id);
    }

    void close_popups_of(i64 opener)
    {
        Vector<u64> views;
        for (auto const& [view_id, popup] : s_popups) {
            if (popup.opener == opener)
                views.append(view_id);
        }
        for (auto view_id : views)
            close_popup(view_id);
    }

private:
    // A view made for a page to open shows nothing in Bark: its first web address opens a Bark tab instead.
    bool forward_popup(u64 view_id, URL::URL const& url)
    {
        auto popup = s_popups.get(view_id);
        if (!popup.has_value())
            return false;
        if (url.scheme() != "http"sv && url.scheme() != "https"sv)
            return true;
        // A copy: closing the popup takes its entry away.
        i64 opener = popup->opener;
        close_popup(view_id);
        if (s_pages.contains(opener)) {
            JsonObject fields;
            fields.set("url"sv, JsonValue { url.serialize() });
            emit("Open"sv, opener, move(fields));
        }
        return true;
    }

    void view_set_remote_layer(u64 view_id, Compositing::RemoteLayerHostHandle host_handle) override
    {
        auto* page = page_of_view(view_id);
        if (!page)
            return;
        auto context = host_handle.kind == Compositing::RemoteLayerHostKind::CoreAnimationContext ? host_handle.id : 0;
        JsonObject fields;
        fields.set("context"sv, JsonValue { static_cast<u64>(context) });
        emit("Layer"sv, page->id, move(fields));
    }

    void view_load_start(u64 view_id) override
    {
        if (auto* page = navigated_page_of_view(view_id))
            start_loading(*page);
    }

    void view_navigation_load_start(u64, URL::URL) override { }

    void view_url_change(u64 view_id, URL::URL url) override
    {
        if (forward_popup(view_id, url))
            return;
        auto* page = navigated_page_of_view(view_id);
        if (!page)
            return;
        page->url = url;
        // While a load is under way the address is provisional: Bark hears of it when the document commits. A change
        // while nothing loads is the same document's, as `pushState` and fragments make.
        if (page->loading)
            return;
        JsonObject fields;
        fields.set("url"sv, JsonValue { url.serialize() });
        emit("InPage"sv, page->id, move(fields));
    }

    // The new document is active. The view has shown its address already (`view_url_change`).
    void view_top_level_navigation_commit(u64 view_id) override
    {
        auto* page = navigated_page_of_view(view_id);
        if (!page || !page->url.has_value())
            return;
        start_loading(*page);
        JsonObject fields;
        fields.set("url"sv, JsonValue { page->url->serialize() });
        emit("Commit"sv, page->id, move(fields));
    }

    void view_load_finish(u64 view_id, URL::URL url) override
    {
        if (forward_popup(view_id, url))
            return;
        if (auto* page = navigated_page_of_view(view_id); page && exchange(page->loading, false))
            emit("Finish"sv, page->id);
    }

    void view_loading_state_change(u64, bool) override { }

    void view_title_change(u64 view_id, Utf16String title) override
    {
        if (auto* page = navigated_page_of_view(view_id)) {
            JsonObject fields;
            fields.set("title"sv, JsonValue { title.to_utf8() });
            emit("Title"sv, page->id, move(fields));
        }
    }

    void view_web_content_crashed(u64 view_id, WebView::ViewImplementation::WebContentCrashReason) override
    {
        if (auto* page = page_of_view(view_id))
            emit("Crash"sv, page->id);
    }

    void view_cursor_change(u64 view_id, Gfx::Cursor cursor) override
    {
        auto* page = page_of_view(view_id);
        if (!page)
            return;
        auto name = cursor.visit(
            [](Gfx::StandardCursor standard) -> StringView {
                switch (standard) {
                case Gfx::StandardCursor::IBeam:
                    return "text"sv;
                case Gfx::StandardCursor::Hand:
                    return "pointer"sv;
                case Gfx::StandardCursor::Crosshair:
                    return "crosshair"sv;
                case Gfx::StandardCursor::ResizeHorizontal:
                case Gfx::StandardCursor::ResizeColumn:
                    return "ew-resize"sv;
                case Gfx::StandardCursor::ResizeVertical:
                case Gfx::StandardCursor::ResizeRow:
                    return "ns-resize"sv;
                case Gfx::StandardCursor::OpenHand:
                case Gfx::StandardCursor::Move:
                    return "grab"sv;
                case Gfx::StandardCursor::Drag:
                    return "grabbing"sv;
                case Gfx::StandardCursor::Disallowed:
                    return "not-allowed"sv;
                case Gfx::StandardCursor::Hidden:
                    return "none"sv;
                default:
                    return "default"sv;
                }
            },
            [](Gfx::ImageCursor const&) -> StringView { return "default"sv; });
        JsonObject fields;
        fields.set("cursor"sv, JsonValue { name });
        emit("Cursor"sv, page->id, move(fields));
    }

    void view_close(u64 view_id) override
    {
        if (s_popups.contains(view_id)) {
            close_popup(view_id);
            return;
        }
        if (auto* page = page_of_view(view_id))
            emit("Close"sv, page->id);
    }

    void view_open_new_view(u64 view_id, u64 new_view_id, ::Hub::ViewState state, Web::HTML::ActivateTab, Web::HTML::WebViewHints) override
    {
        auto* page = page_of_view(view_id);
        if (!page) {
            async_destroy_view(new_view_id);
            return;
        }
        auto deadline = Core::Timer::create_single_shot(AK::Duration::from_seconds(15), [this, new_view_id] { close_popup(new_view_id); });
        deadline->start();
        s_popups.set(new_view_id, Popup { .opener = page->id, .deadline = move(deadline) });
        forward_popup(new_view_id, state.url);
    }

    void app_open_url_in_new_tab(URL::URL url, Web::HTML::ActivateTab, Optional<u64> source_view_id, WebView::IsPrivate) override
    {
        open_from(source_view_id, url);
    }

    void app_open_navigation_in_new_tab(Web::HTML::PreparedNavigationDescriptor navigation, Web::HTML::ActivateTab, Optional<u64> source_view_id, WebView::IsPrivate) override
    {
        open_from(source_view_id, navigation.url);
    }

    void view_find_in_page(u64 view_id, size_t, Optional<size_t> total_match_count) override
    {
        auto* page = page_of_view(view_id);
        if (!page || page->find_request == 0)
            return;
        JsonObject fields;
        fields.set("found"sv, JsonValue { total_match_count.value_or(0) > 0 });
        fields.set("request"sv, JsonValue { page->find_request });
        emit("Found"sv, page->id, move(fields));
    }

    // Bark has no file picker for Ladybird pages yet. The page hears the person chose nothing.
    void view_request_file_picker(u64 view_id, Web::HTML::FileFilter, Web::HTML::AllowMultipleFiles) override
    {
        async_view_file_picker_closed(view_id, {});
    }

    // Bark has no dialogs for Ladybird pages yet. Pages go on as if the person declined.
    void view_request_alert(u64 view_id, Utf16String) override { async_view_alert_closed(view_id); }
    void view_request_confirm(u64 view_id, Utf16String) override { async_view_confirm_closed(view_id, false); }
    void view_request_prompt(u64 view_id, Utf16String, Utf16String) override { async_view_prompt_closed(view_id, Optional<Utf16String> {}); }
    void view_request_before_unload(u64 view_id, u64 answer_id, String) override { async_view_answer(view_id, answer_id, true); }
    void view_request_external_url_confirmation(u64 view_id, u64 answer_id, URL::URL, URL::Origin, String) override { async_view_answer(view_id, answer_id, false); }
    void view_request_permission(u64 view_id, u64 answer_id, WebView::PermissionPromptRequest) override { async_view_answer_permission_request(view_id, answer_id, Web::Permissions::PromptOutcome::Dismissed); }
    void app_read_clipboard_text(u64 request_id, WebView::Application::ClipboardType) override { async_answer_clipboard_text(request_id, Utf16String {}); }
    void app_set_clipboard_text(String, WebView::Application::ClipboardType) override { }

    void view_did_hold_synchronized_resize_frame(u64, u64) override { }
    void view_did_commit_synchronized_resize(u64, u64) override { }

    // What Bark does not use of Ladybird's UI.
#include "HubStubs.h"
};

static void create_page(i64 id, bool is_private, double scale)
{
    // A view made again after its host ended keeps its Bark ID.
    if (s_pages.contains(id))
        return;
    auto page = make<Page>();
    page->id = id;
    page->scale = scale;
    auto response = s_hub->try_create_view({
        .is_private = is_private ? WebView::IsPrivate::Yes : WebView::IsPrivate::No,
        .device_pixel_ratio = scale,
        .maximum_frames_per_second = 60,
        .display_id = {},
        .screen_shows_high_dynamic_range = false,
        .system_theme = system_theme(),
        .screen_rects = {},
        .owner_view_id = {},
        .websites_prefer_dark = false,
        .is_tab = true,
    });
    if (response.is_error()) {
        JsonObject fields;
        fields.set("message"sv, JsonValue { "Ladybird could not make a view"sv });
        emit("Failed"sv, id, move(fields));
        return;
    }
    page->view_id = response.value().view_id();
    auto view_id = page->view_id;
    s_views.set(view_id, page.ptr());
    s_pages.set(id, move(page));
    s_hub->async_view_set_hosts_remote_layer(view_id, true);
    s_hub->async_view_set_wants_frame_notifications(view_id, false);
    s_hub->async_view_set_system_visibility_state(view_id, Web::HTML::VisibilityState::Visible);
    s_hub->async_view_set_viewport(view_id, Web::DevicePixelSize { 900 * scale, 700 * scale }, scale);
    emit("Ready"sv, id);
}

static void resize(Page& page)
{
    auto width = max(1, static_cast<int>(page.size.width() * page.scale));
    auto height = max(1, static_cast<int>(page.size.height() * page.scale));
    s_hub->async_view_set_viewport(page.view_id, Web::DevicePixelSize { width, height }, page.scale);
}

// Bark's zoom is a factor; the Hub's are steps of its own. The view steps toward the factor until the next step
// would go past it.
static void set_zoom(Page& page, double factor)
{
    if (factor == 1) {
        s_hub->async_view_reset_zoom(page.view_id);
        return;
    }
    auto zoom = [&]() -> Optional<double> {
        auto description = s_hub->try_view_page_description(page.view_id);
        if (description.is_error())
            return {};
        return description.value().zoom_level();
    };
    for (int steps = 0; steps < 16; ++steps) {
        auto current = zoom();
        if (!current.has_value() || fabs(*current - factor) < 0.01)
            return;
        if (*current < factor)
            s_hub->async_view_zoom_in(page.view_id);
        else
            s_hub->async_view_zoom_out(page.view_id);
        auto next = zoom();
        if (!next.has_value() || *next == *current)
            return;
        // Past the factor: the nearer of the two steps stays.
        if ((*current < factor) != (*next < factor)) {
            if (fabs(*next - factor) > fabs(*current - factor)) {
                if (*next > factor)
                    s_hub->async_view_zoom_out(page.view_id);
                else
                    s_hub->async_view_zoom_in(page.view_id);
            }
            return;
        }
    }
}

static Web::UIEvents::MouseButton button_of(JsonObject const& command, StringView key)
{
    return static_cast<Web::UIEvents::MouseButton>(command.get_integer<u32>(key).value_or(0));
}

static Web::UIEvents::KeyModifier modifiers_of(JsonObject const& command)
{
    return static_cast<Web::UIEvents::KeyModifier>(command.get_integer<u32>("modifiers"sv).value_or(0));
}

// The key a macOS virtual key code names, for the keys whose characters do not say which key they are.
static Web::UIEvents::KeyCode key_of_virtual_key(u32 code)
{
    using enum Web::UIEvents::KeyCode;
    switch (code) {
    case 0x24:
    case 0x4C:
        return Key_Return;
    case 0x30:
        return Key_Tab;
    case 0x31:
        return Key_Space;
    case 0x33:
        return Key_Backspace;
    case 0x35:
        return Key_Escape;
    case 0x75:
        return Key_Delete;
    case 0x73:
        return Key_Home;
    case 0x77:
        return Key_End;
    case 0x74:
        return Key_PageUp;
    case 0x79:
        return Key_PageDown;
    case 0x7B:
        return Key_Left;
    case 0x7C:
        return Key_Right;
    case 0x7D:
        return Key_Down;
    case 0x7E:
        return Key_Up;
    case 0x38:
        return Key_LeftShift;
    case 0x3C:
        return Key_RightShift;
    case 0x3B:
        return Key_LeftControl;
    case 0x3E:
        return Key_RightControl;
    case 0x3A:
        return Key_LeftAlt;
    case 0x3D:
        return Key_RightAlt;
    case 0x37:
        return Key_LeftSuper;
    case 0x36:
        return Key_RightSuper;
    case 0x39:
        return Key_CapsLock;
    case 0x7A:
        return Key_F1;
    case 0x78:
        return Key_F2;
    case 0x63:
        return Key_F3;
    case 0x76:
        return Key_F4;
    case 0x60:
        return Key_F5;
    case 0x61:
        return Key_F6;
    case 0x62:
        return Key_F7;
    case 0x64:
        return Key_F8;
    case 0x65:
        return Key_F9;
    case 0x6D:
        return Key_F10;
    case 0x67:
        return Key_F11;
    case 0x6F:
        return Key_F12;
    default:
        return Key_Invalid;
    }
}

static Web::UIEvents::KeyCode key_of_character(u32 code_point)
{
    using enum Web::UIEvents::KeyCode;
    if (code_point >= 'a' && code_point <= 'z')
        code_point -= 'a' - 'A';
    if ((code_point >= 'A' && code_point <= 'Z') || (code_point >= '0' && code_point <= '9'))
        return static_cast<Web::UIEvents::KeyCode>(code_point);
    switch (code_point) {
    case '-':
        return Key_Minus;
    case '=':
        return Key_Equal;
    case '[':
        return Key_LeftBracket;
    case ']':
        return Key_RightBracket;
    case '\\':
        return Key_Backslash;
    case ';':
        return Key_Semicolon;
    case '\'':
        return Key_Apostrophe;
    case ',':
        return Key_Comma;
    case '.':
        return Key_Period;
    case '/':
        return Key_Slash;
    case '`':
        return Key_Backtick;
    default:
        return Key_Invalid;
    }
}

static void send_mouse(Page& page, JsonObject const& command)
{
    auto kind = command.get_string("kind"sv).value_or({});
    Web::MouseEvent::Type type;
    if (kind == "down"sv)
        type = Web::MouseEvent::Type::MouseDown;
    else if (kind == "up"sv)
        type = Web::MouseEvent::Type::MouseUp;
    else if (kind == "move"sv)
        type = Web::MouseEvent::Type::MouseMove;
    else if (kind == "leave"sv)
        type = Web::MouseEvent::Type::MouseLeave;
    else if (kind == "wheel"sv)
        type = Web::MouseEvent::Type::MouseWheel;
    else
        return;

    auto scale = page.scale;
    auto x = command.get_double_with_precision_loss("x"sv).value_or(0) * scale;
    auto y = command.get_double_with_precision_loss("y"sv).value_or(0) * scale;
    auto screen_x = command.get_double_with_precision_loss("screenX"sv).value_or(0) * scale;
    auto screen_y = command.get_double_with_precision_loss("screenY"sv).value_or(0) * scale;
    auto precise = command.get_bool("precise"sv).value_or(false);
    auto precision = precise ? Web::WheelDeltaPrecision::Precise : Web::WheelDeltaPrecision::Discrete;
    // AppKit's deltas are points, up and left positive. The page scrolls down for positive deltas.
    auto delta_x = -command.get_double_with_precision_loss("dx"sv).value_or(0) * scale;
    auto delta_y = -command.get_double_with_precision_loss("dy"sv).value_or(0) * scale;
    if (!precise) {
        delta_x *= 40;
        delta_y *= 40;
    }

    Web::MouseEvent event {
        type,
        Web::DevicePixelPoint { x, y },
        Web::DevicePixelPoint { screen_x, screen_y },
        button_of(command, "button"sv),
        button_of(command, "buttons"sv),
        modifiers_of(command),
        delta_x,
        delta_y,
        Web::wheel_tick_120ths_from_pixel_delta(delta_x, precision),
        Web::wheel_tick_120ths_from_pixel_delta(delta_y, precision),
        precision,
        Web::ScrollGesturePhase::None,
        static_cast<int>(command.get_integer<i32>("clicks"sv).value_or(0)),
        nullptr,
    };
    static u64 s_input_id = 0;
    s_hub->async_view_enqueue_mouse_event(page.view_id, ++s_input_id, move(event));
}

static void send_key(Page& page, JsonObject const& command)
{
    auto down = command.get_string("kind"sv).value_or({}) == "down"sv;
    auto modifiers = modifiers_of(command);
    auto virtual_key = command.get_integer<u32>("keyCode"sv).value_or(0xFFFF);
    auto characters = command.get_string("chars"sv).value_or({});
    auto unmodified = command.get_string("charsIgnoringModifiers"sv).value_or({});

    auto first_code_point = [](String const& text) -> u32 {
        for (auto code_point : text.code_points())
            return code_point;
        return 0;
    };
    auto code_point = first_code_point(characters);
    auto key = key_of_virtual_key(virtual_key);
    if (key == Web::UIEvents::KeyCode::Key_Invalid)
        key = key_of_character(first_code_point(unmodified));

    // AppKit gives control characters and private-use code points (arrows, function keys) as characters too.
    auto inserts_text = code_point >= 0x20 && code_point != 0x7F && !(code_point >= 0xF700 && code_point <= 0xF8FF)
        && !(modifiers & (Web::UIEvents::Mod_Ctrl | Web::UIEvents::Mod_Super));
    if (!inserts_text && key != Web::UIEvents::KeyCode::Key_Return && key != Web::UIEvents::KeyCode::Key_Tab)
        code_point = key == Web::UIEvents::KeyCode::Key_Backspace ? 8 : 0;
    if (key == Web::UIEvents::KeyCode::Key_Return)
        code_point = '\n';

    Web::KeyEvent event {
        down ? Web::KeyEvent::Type::KeyDown : Web::KeyEvent::Type::KeyUp,
        key,
        modifiers,
        code_point,
        command.get_bool("repeat"sv).value_or(false),
        down && inserts_text,
        nullptr,
    };
    static u64 s_input_id = 0;
    s_hub->async_view_enqueue_key_event(page.view_id, ++s_input_id, move(event));
}

static void apply(JsonObject const& command)
{
    auto op = command.get_string("op"sv).value_or({});
    auto id = command.get_integer<i64>("id"sv).value_or(0);
    auto serial = command.get_integer<i64>("serial"sv);

    // Requests Ladybird's Hub has no way to answer for Bark yet fail, rather than seem done.
    if (serial.has_value()) {
        auto message = ByteString::formatted("Ladybird cannot do {} yet", op);
        reply(*serial, JsonValue {}, message.view());
        return;
    }

    if (op == "create"sv) {
        create_page(id, command.get_bool("private"sv).value_or(false), command.get_double_with_precision_loss("scale"sv).value_or(2));
        return;
    }

    auto entry = s_pages.get(id);
    if (!entry.has_value())
        return;
    auto& page = **entry;

    if (op == "dispose"sv) {
        s_hub->close_popups_of(id);
        s_hub->async_destroy_view(page.view_id);
        s_views.remove(page.view_id);
        s_pages.remove(id);
    } else if (op == "bounds"sv) {
        auto rect = command.get_object("rect"sv);
        if (!rect.has_value())
            return;
        page.size = {
            static_cast<int>(rect->get_double_with_precision_loss("width"sv).value_or(0)),
            static_cast<int>(rect->get_double_with_precision_loss("height"sv).value_or(0)),
        };
        resize(page);
    } else if (op == "scale"sv) {
        page.scale = command.get_double_with_precision_loss("value"sv).value_or(page.scale);
        resize(page);
    } else if (op == "visible"sv) {
        auto visible = command.get_bool("value"sv).value_or(true);
        s_hub->async_view_set_system_visibility_state(page.view_id, visible ? Web::HTML::VisibilityState::Visible : Web::HTML::VisibilityState::Hidden);
    } else if (op == "focus"sv) {
        s_hub->async_view_set_has_system_focus(page.view_id, true);
    } else if (op == "blur"sv) {
        s_hub->async_view_set_has_system_focus(page.view_id, false);
    } else if (op == "navigate"sv) {
        page.navigated = true;
        start_loading(page);
        // A view made after Bark's history began (a tab switched to Ladybird, or woken) has fewer entries than Bark
        // remembers. Where Ladybird has no entry at the offset, the address Bark gives is loaded instead.
        auto offset = command.get_integer<i32>("offset"sv).value_or(0);
        if (offset != 0) {
            auto step = s_hub->try_view_history_step_at_delta(page.view_id, offset);
            if (!step.is_error() && step.value().has_value()) {
                s_hub->async_view_traverse_the_history_to_step(page.view_id, *step.value());
                return;
            }
        }
        auto url = URL::Parser::basic_parse(command.get_string("url"sv).value_or({}));
        if (!url.has_value()) {
            JsonObject fields;
            fields.set("message"sv, JsonValue { "Invalid navigation"sv });
            emit("Failed"sv, id, move(fields));
            return;
        }
        s_hub->async_view_load(page.view_id, *url, Web::Bindings::NavigationHistoryBehavior::Auto);
    } else if (op == "reload"sv) {
        start_loading(page);
        s_hub->async_view_reload(page.view_id, WebView::BypassCache::No);
    } else if (op == "zoom"sv) {
        set_zoom(page, command.get_double_with_precision_loss("value"sv).value_or(1));
    } else if (op == "mute"sv) {
        auto muted = command.get_bool("value"sv).value_or(false);
        if (exchange(page.muted, muted) != muted)
            s_hub->async_view_toggle_page_mute_state(page.view_id);
    } else if (op == "find"sv) {
        auto text = Utf16String::from_utf8(command.get_string("text"sv).value_or({}));
        page.find_request = command.get_integer<i64>("request"sv).value_or(0);
        if (text.is_empty()) {
            page.find_text = {};
            s_hub->async_view_find_in_page_end(page.view_id);
            JsonObject fields;
            fields.set("found"sv, JsonValue { false });
            fields.set("request"sv, JsonValue { page.find_request });
            emit("Found"sv, id, move(fields));
        } else if (text == page.find_text) {
            if (command.get_bool("backwards"sv).value_or(false))
                s_hub->async_view_find_in_page_previous_match(page.view_id);
            else
                s_hub->async_view_find_in_page_next_match(page.view_id);
        } else {
            page.find_text = text;
            s_hub->async_view_find_in_page(page.view_id, move(text), CaseSensitivity::CaseInsensitive, true);
        }
    } else if (op == "mouse"sv) {
        send_mouse(page, command);
    } else if (op == "key"sv) {
        send_key(page, command);
    }
}

static ErrorOr<NonnullRefPtr<HubClient>> start_hub(Vector<ByteString> hub_arguments)
{
    ByteString hub_path;
    for (auto const& path : TRY(WebView::get_paths_for_helper_process("Hub"sv))) {
        if (!Core::System::access(path, X_OK).is_error()) {
            hub_path = path;
            break;
        }
    }
    if (hub_path.is_empty())
        return Error::from_string_literal("Unable to find the Hub");

    ::Hub::UIInfo info {};
    info.interface_color_scheme = Web::CSS::PreferredColorScheme::Light;
    info.supports_vertical_tabs = true;
    info.reports_scroll_momentum = true;
    info.scrolls_elastically = true;
    info.preferred_languages = { "en-US"_string };
    IPC::MessageBuffer ui_info_buffer;
    IPC::Encoder encoder { ui_info_buffer };
    TRY(encoder.encode(info));
    hub_arguments.append(ByteString::formatted("--ui-info={}", encode_hex(ui_info_buffer.data().span())));
    hub_arguments.append(ByteString::formatted("--ui-pid={}", Core::System::getpid()));

    // The Hub asks this process for its end of the connection while the main thread waits on initialize().
    static IPC::TransportBootstrapMachServer bootstrap_server;
    static IPC::MachBootstrapListener bootstrap_listener { WebView::mach_server_name_for_process("Bark-Ladybird"sv, Core::System::getpid()) };
    if (!bootstrap_listener.is_initialized())
        return Error::from_string_literal("Unable to start the Mach server for the Hub");
    bootstrap_listener.on_bootstrap_request = [](IPC::MachBootstrapListener::BootstrapRequest request) {
        if (auto result = bootstrap_server.handle_bootstrap_request(request.pid, move(request.reply_port)); result.is_error())
            warnln("Unable to bootstrap the Hub: {}", result.error());
    };
    hub_arguments.append(ByteString::formatted("--ui-mach-server={}", bootstrap_listener.server_port_name()));

    auto port_a_recv = TRY(Core::MachPort::create_with_right(Core::MachPort::PortRight::Receive));
    auto port_a_send = TRY(port_a_recv.insert_right(Core::MachPort::MessageRight::MakeSend));
    auto port_b_recv = TRY(Core::MachPort::create_with_right(Core::MachPort::PortRight::Receive));
    auto port_b_send = TRY(port_b_recv.insert_right(Core::MachPort::MessageRight::MakeSend));
    IPC::TransportMachPort::raise_receive_queue_limit(port_b_recv);

    {
        MutexLocker locker(bootstrap_server.child_registration_lock());
        auto process = TRY(Core::Process::spawn({ .name = "Hub"sv, .executable = hub_path, .arguments = hub_arguments }));
        // Bark ends this process, and the Hub follows its UI (`--ui-pid`).
        bootstrap_server.register_child_transport(process.pid(), IPC::TransportBootstrapMachPorts { move(port_b_recv), move(port_a_send) });
    }

    auto hub = adopt_ref(*new HubClient(make<IPC::Transport>(move(port_a_recv), move(port_b_send))));
    auto state = hub->try_initialize();
    if (state.is_error())
        return Error::from_string_literal("The Hub ended before it started");
    hub->initialized = true;
    hub->set_peer_owns_this_process(true);
    return hub;
}

}

ErrorOr<int> ladybird_main(Main::Arguments arguments)
{
    // Bark passes the profile's folder. Everything after it goes to the Hub as it is.
    if (arguments.strings.size() < 2) {
        warnln("Usage: BarkLadybird <profile-folder> [hub options]");
        return 2;
    }

    WebView::platform_init();
    auto& event_loop = Core::EventLoop::initialize_for_current_thread();

    Vector<ByteString> hub_arguments;
    hub_arguments.append(ByteString::formatted("--profile-path={}", arguments.strings[1]));
    for (auto argument : arguments.strings.slice(2))
        hub_arguments.append(argument);
    Bark::s_hub = TRY(Bark::start_hub(move(hub_arguments)));
    Bark::s_hub->async_ui_did_start();
    // Bark sends pages only once the Hub is up.
    Bark::emit("Started"sv, 0);

    // Bark writes one command a line. Its end of the pipe closing ends this process, and the Hub with it. A read can
    // end anywhere, even inside a character, so only whole lines are decoded and the rest waits for the next read.
    static constexpr size_t maximum_line = 16 * MiB;
    auto input = Core::Notifier::construct(STDIN_FILENO, Core::NotificationType::Read);
    ByteBuffer pending;
    input->on_activation = [&] {
        u8 buffer[65536];
        auto count = read(STDIN_FILENO, buffer, sizeof(buffer));
        if (count < 0 && (errno == EINTR || errno == EAGAIN))
            return;
        if (count <= 0) {
            event_loop.quit(0);
            return;
        }
        pending.append(buffer, static_cast<size_t>(count));
        size_t start = 0;
        while (true) {
            auto rest = pending.bytes().slice(start);
            auto end = StringView { rest }.find('\n');
            if (!end.has_value())
                break;
            auto line = StringView { rest.slice(0, *end) };
            start += *end + 1;
            if (!Utf8View { line }.validate()) {
                warnln("BarkLadybird: a command is not UTF-8");
                continue;
            }
            auto parsed = JsonValue::from_string(line);
            if (parsed.is_error() || !parsed.value().is_object()) {
                warnln("BarkLadybird: a command is not a JSON object");
                continue;
            }
            Bark::apply(parsed.value().as_object());
        }
        if (start > 0) {
            auto remaining = MUST(ByteBuffer::copy(pending.bytes().slice(start)));
            pending = move(remaining);
        }
        if (pending.size() > maximum_line) {
            warnln("BarkLadybird: a command is longer than {} bytes", maximum_line);
            event_loop.quit(1);
        }
    };

    return event_loop.exec();
}
