// The Electron main thread owns AppKit. Queue WebKit callbacks on the Node event loop so
// native delegate calls (including synchronous KVO) never re-enter JavaScript.
#include <node_api.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>

// Two channels share the addon's views: WebKit's, and Ladybird's (`ladybird.swift`, experimental). Each has
// its own commands and events, so neither engine's messages or request serials mix with the other's.
enum { WEBKIT, LADYBIRD, CHANNELS };
extern int32_t bark_apply(const char *json, void *parent);
extern int32_t bark_apply_ladybird(const char *json, void *parent);
static napi_threadsafe_function events[CHANNELS];

static void deliver(napi_env env, napi_value callback, void *context, void *data) {
	if (env) {
		napi_value message, receiver;
		napi_create_string_utf8(env, data, NAPI_AUTO_LENGTH, &message);
		napi_get_undefined(env, &receiver);
		napi_call_function(env, receiver, callback, 1, &message, NULL);
	}
	free(data);
}

static void emit_on(int channel, const char *json) {
	if (!events[channel]) return;
	char *copy = strdup(json);
	if (napi_call_threadsafe_function(events[channel], copy, napi_tsfn_nonblocking) != napi_ok) free(copy);
}

void bark_emit(const char *json) { emit_on(WEBKIT, json); }
void bark_emit_ladybird(const char *json) { emit_on(LADYBIRD, json); }

static void cleanup(void *data) {
	int channel = (int)(intptr_t)data;
	if (events[channel]) napi_release_threadsafe_function(events[channel], napi_tsfn_abort);
	events[channel] = NULL;
}

static napi_value send_command(napi_env env, napi_callback_info info) {
	size_t count = 2, length;
	napi_value args[2];
	void *data;
	napi_get_cb_info(env, info, &count, args, NULL, &data);
	int channel = (int)(intptr_t)data;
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
	int32_t target = channel == LADYBIRD ? bark_apply_ladybird(json, parent) : bark_apply(json, parent);
	free(json);
	napi_value result;
	napi_create_int32(env, target, &result);
	return result;
}

// `connect(receive)` connects WebKit's channel; `connect(receive, "ladybird")` connects Ladybird's.
static napi_value connect_host(napi_env env, napi_callback_info info) {
	size_t count = 2, length = 0;
	napi_value args[2], name, send;
	napi_get_cb_info(env, info, &count, args, NULL, NULL);
	int channel = WEBKIT;
	if (count == 2) {
		char which[16] = {0};
		if (napi_get_value_string_utf8(env, args[1], which, sizeof(which), &length) != napi_ok ||
				strcmp(which, "ladybird") != 0) {
			napi_throw_type_error(env, NULL, "Expected the \"ladybird\" channel");
			return NULL;
		}
		channel = LADYBIRD;
	}
	napi_create_string_utf8(env, channel == LADYBIRD ? "Bark Ladybird" : "Bark WebKit", NAPI_AUTO_LENGTH, &name);
	if (events[channel] || !count || napi_create_threadsafe_function(env, args[0], NULL, name, 0, 1, NULL,
			NULL, NULL, deliver, &events[channel]) != napi_ok) {
		napi_throw_error(env, NULL, channel == LADYBIRD ? "Cannot connect Ladybird" : "Cannot connect WebKit");
		return NULL;
	}
	napi_unref_threadsafe_function(env, events[channel]);
	napi_add_env_cleanup_hook(env, cleanup, (void *)(intptr_t)channel);
	napi_create_function(env, "send", NAPI_AUTO_LENGTH, send_command, (void *)(intptr_t)channel, &send);
	return send;
}

NAPI_MODULE_INIT() {
	napi_value connect;
	napi_create_function(env, "connect", NAPI_AUTO_LENGTH, connect_host, NULL, &connect);
	return connect;
}
