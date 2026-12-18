"""One private request from the shell. Never evaluate text supplied by a page."""
import base64
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys

import gi
from gi.repository import Gio, GLib


def vault(op, value):
    gi.require_version("Secret", "1")
    from gi.repository import Secret
    schema = Secret.Schema.new("org.barkbrowser.Sync", Secret.SchemaFlags.NONE,
                               {"id": Secret.SchemaAttributeType.STRING})
    # The profile only stores an opaque reference. Never fall back to plaintext.
    if op == "syncProtect":
        ref = secrets.token_bytes(32)
        if not Secret.password_store_sync(schema, {"id": ref.hex()}, Secret.COLLECTION_DEFAULT,
                                          "Bark Sync", value, None):
            raise RuntimeError("Secret Service refused storage")
        return base64.b64encode(ref).decode()
    ref = base64.b64decode(value, validate=True)
    if len(ref) != 32:
        raise ValueError("Invalid Sync reference")
    return Secret.password_lookup_sync(schema, {"id": ref.hex()}, None)


def memory():
    fields = Path("/proc/meminfo").read_text().splitlines()
    info = {line.split(":")[0]: int(line.split()[1]) * 1024 for line in fields}
    processes = {}
    for stat in Path("/proc").glob("[0-9]*/statm"):
        try:
            processes[stat.parent.name] = int(stat.read_text().split()[1]) * os.sysconf("SC_PAGE_SIZE")
        except (OSError, IndexError, ValueError):
            continue  # The process exited or belongs to another user.
    return dict(total=info["MemTotal"], available=info["MemAvailable"], processes=processes)


def dialog(cmd, op):
    gi.require_version("Gtk", "3.0")
    from gi.repository import Gtk
    if op == "ask":
        box = Gtk.MessageDialog(text=cmd["message"], message_type={
            "Info": Gtk.MessageType.INFO, "Question": Gtk.MessageType.QUESTION,
            "Warning": Gtk.MessageType.WARNING}[cmd["kind"]])
        box.format_secondary_text(cmd["detail"])
        for i, button in reversed(list(enumerate(cmd["buttons"]))):
            box.add_button(button, i)
        box.set_default_response(cmd["defaultButton"])
        check = Gtk.CheckButton.new_with_label(cmd["checkbox"] or "")
        if cmd["checkbox"]:
            box.get_message_area().pack_start(check, False, False, 0)
            check.show()
        result = box.run()
        return dict(button=result if result >= 0 else cmd["cancelButton"] or 0,
                    checked=check.get_active())
    if op == "choose":
        box = Gtk.Dialog(title="Bark")
        choices = Gtk.ComboBoxText()
        for section in cmd["sections"]:
            for item in section["choices"]:
                choices.append(item["id"], (section["title"] + "  " + item["label"]).strip())
        choices.set_active(0)
        box.get_content_area().add(choices)
        box.add_buttons("Cancel", Gtk.ResponseType.CANCEL, "Choose", Gtk.ResponseType.OK)
        box.show_all()
        return choices.get_active_id() if box.run() == Gtk.ResponseType.OK else None
    if op in ("pickFile", "chooseFolder"):
        action = Gtk.FileChooserAction.OPEN if op == "pickFile" else Gtk.FileChooserAction.SELECT_FOLDER
        picker = Gtk.FileChooserNative.new(cmd["title"], None, action, cmd["button"], "Cancel")
        if cmd.get("extensions"):
            files = Gtk.FileFilter()
            for ext in cmd["extensions"]:
                files.add_pattern("*." + ext)
                files.add_pattern("*." + ext.upper())
            picker.add_filter(files)
        return picker.get_filename() if picker.run() == Gtk.ResponseType.ACCEPT else None
    if op == "share":
        app = Gtk.AppChooserDialog.new_for_content_type(None, 0, "x-scheme-handler/https")
        if app.run() == Gtk.ResponseType.OK:
            app.get_app_info().launch_uris([cmd["value"]], None)
        return
    raise ValueError("Unknown desktop operation")


def run(cmd):
    op = cmd.get("op", "ask")
    value = cmd.get("value")
    if op in ("syncProtect", "syncUnlock"):
        return vault(op, value)
    if op == "memory":
        return memory()
    if op == "readClipboard":
        gi.require_version("Gtk", "3.0")
        from gi.repository import Gdk, Gtk
        return Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD).wait_for_text()
    if op == "isDefaultBrowser":
        return all(subprocess.check_output(["xdg-mime", "query", "default", "x-scheme-handler/" + scheme],
                                           text=True).strip() == "bark.desktop" for scheme in ("http", "https"))
    if op == "makeDefaultBrowser":
        subprocess.run(["xdg-settings", "set", "default-web-browser", "bark.desktop"], check=True)
        return
    if op == "downloadFinished":
        subprocess.run(["notify-send", "--app-name=Bark", "Download finished", "--", Path(value).name], check=True)
        return
    if op in ("openPath", "reveal", "trash"):
        file = Gio.File.new_for_path(value)
        if op == "trash":
            if not file.trash(None):
                raise OSError("Trash unavailable")
            return
        if op == "reveal":
            try:
                bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
                bus.call_sync("org.freedesktop.FileManager1", "/org/freedesktop/FileManager1",
                              "org.freedesktop.FileManager1", "ShowItems",
                              GLib.Variant("(ass)", ([file.get_uri()], "")), None,
                              Gio.DBusCallFlags.NONE, 3000, None)
                return
            except GLib.Error:
                file = file.get_parent()
        Gio.AppInfo.launch_default_for_uri(file.get_uri(), None)
        return
    return dialog(cmd, op)


if __name__ == "__main__":
    json.dump(run(json.load(sys.stdin)), sys.stdout)
