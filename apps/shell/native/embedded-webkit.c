// The Electron main thread owns AppKit. Queue WebKit callbacks on the Node event loop so
// native delegate calls (including synchronous KVO) never re-enter JavaScript.
#include <node_api.h>
#include <stdlib.h>
#include <string.h>

extern int32_t bark_apply(const char *json, void *parent);
static napi_threadsafe_function events;

static void deliver(napi_env env, napi_value callback, void *context, void *data) {
	if (env) {
		napi_value message, receiver;
		napi_create_string_utf8(env, data, NAPI_AUTO_LENGTH, &message);
		napi_get_undefined(env, &receiver);
		napi_call_function(env, receiver, callback, 1, &message, NULL);
	}
	free(data);
}

void bark_emit(const char *json) {
	if (!events) return;
	char *copy = strdup(json);
	if (napi_call_threadsafe_function(events, copy, napi_tsfn_nonblocking) != napi_ok) free(copy);
}

static void cleanup(void *unused) {
	if (events) napi_release_threadsafe_function(events, napi_tsfn_abort);
	events = NULL;
}

static napi_value send_command(napi_env env, napi_callback_info info) {
	size_t count = 2, length;
	napi_value args[2];
	napi_get_cb_info(env, info, &count, args, NULL, NULL);
	void *parent = NULL;
	if (count == 2) {
		void *bytes;
		if (napi_get_buffer_info(env, args[1], &bytes, &length) != napi_ok || length != sizeof(parent)) {
			napi_throw_type_error(env, NULL, "Expected a native window handle");
			return NULL;
		}
		memcpy(&parent, bytes, sizeof(parent));
	}
	if (!count || napi_get_value_string_utf8(env, args[0], NULL, 0, &length) != napi_ok) {
		napi_throw_type_error(env, NULL, "Expected a WebKit command");
		return NULL;
	}
	char *json = malloc(length + 1);
	napi_get_value_string_utf8(env, args[0], json, length + 1, &length);
	int32_t target = bark_apply(json, parent);
	free(json);
	napi_value result;
	napi_create_int32(env, target, &result);
	return result;
}

static napi_value connect_host(napi_env env, napi_callback_info info) {
	size_t count = 1;
	napi_value callback, name, send;
	napi_get_cb_info(env, info, &count, &callback, NULL, NULL);
	napi_create_string_utf8(env, "Bark WebKit", NAPI_AUTO_LENGTH, &name);
	if (events || !count || napi_create_threadsafe_function(env, callback, NULL, name, 0, 1, NULL,
			NULL, NULL, deliver, &events) != napi_ok) {
		napi_throw_error(env, NULL, "Cannot connect WebKit");
		return NULL;
	}
	napi_unref_threadsafe_function(env, events);
	napi_add_env_cleanup_hook(env, cleanup, NULL);
	napi_create_function(env, "send", NAPI_AUTO_LENGTH, send_command, NULL, &send);
	return send;
}

NAPI_MODULE_INIT() {
	napi_value connect;
	napi_create_function(env, "connect", NAPI_AUTO_LENGTH, connect_host, NULL, &connect);
	return connect;
}
