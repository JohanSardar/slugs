// Electron's Notification.isSupported() reports platform support, not permission.
// Ask UserNotifications in Rinkie's signed process so the system uses its bundle ID.
#import <UserNotifications/UserNotifications.h>
#include <node_api.h>

static void finish(napi_env env, napi_value callback, void *context, void *data) {
  if (!env) return;
  napi_value result;
  napi_create_string_utf8(env, data, NAPI_AUTO_LENGTH, &result);
  napi_resolve_deferred(env, context, result);
}

static napi_value authorization(napi_env env, napi_callback_info info) {
  napi_value argument, promise, name;
  size_t count = 1;
  bool request = false;
  napi_get_cb_info(env, info, &count, &argument, NULL, NULL);
  if (count) napi_get_value_bool(env, argument, &request);

  napi_deferred deferred;
  napi_threadsafe_function done;
  napi_create_promise(env, &deferred, &promise);
  napi_create_string_utf8(env, "notificationSettings", NAPI_AUTO_LENGTH, &name);
  if (napi_create_threadsafe_function(env, NULL, NULL, name, 0, 1, NULL, NULL,
                                      deferred, finish, &done) != napi_ok) {
    napi_throw_error(env, NULL, "Could not read notification settings.");
    return NULL;
  }

  UNUserNotificationCenter *center = UNUserNotificationCenter.currentNotificationCenter;
  void (^read)(void) = ^{
    [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
      char *value = "unavailable";
      if (settings.authorizationStatus == UNAuthorizationStatusNotDetermined) value = "ask";
      else if (settings.authorizationStatus == UNAuthorizationStatusDenied) value = "denied";
      else if (settings.authorizationStatus == UNAuthorizationStatusAuthorized ||
               settings.authorizationStatus == UNAuthorizationStatusProvisional) {
        bool banners = settings.alertSetting == UNNotificationSettingEnabled &&
                       settings.alertStyle != UNAlertStyleNone;
        bool history = settings.notificationCenterSetting == UNNotificationSettingEnabled;
        if (banners) value = history ? "allowed" : "banners";
        else if (history) value = "center";
        else if (settings.lockScreenSetting == UNNotificationSettingEnabled) value = "lock";
        else value = "muted";
      }
      napi_call_threadsafe_function(done, value, napi_tsfn_nonblocking);
      napi_release_threadsafe_function(done, napi_tsfn_release);
    }];
  };
  if (request) {
    [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert
                       completionHandler:^(BOOL granted, NSError *error) { read(); }];
  } else {
    read();
  }
  return promise;
}

NAPI_MODULE_INIT() {
  napi_value check;
  napi_create_function(env, "authorization", NAPI_AUTO_LENGTH, authorization, NULL, &check);
  return check;
}
