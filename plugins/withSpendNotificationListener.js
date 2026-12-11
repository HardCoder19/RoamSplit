/**
 * Expo Config Plugin: withSpendNotificationListener
 *
 * Generates the native Android NotificationListenerService + React Native bridge
 * during `eas build` or `npx expo prebuild`:
 *   - RoamSplitSpendNotificationService.kt (listens for bank/card/UPI/GPay notifications)
 *   - RoamSplitNotificationModule.kt       (JS bridge: permission check, settings, queue drain)
 *   - RoamSplitNotificationPackage.kt      (registers native module in MainApplication.kt)
 *   - AndroidManifest.xml                  (service declaration + permissions)
 */
const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = require('expo/config-plugins');

const SERVICE_NAME = '.RoamSplitSpendNotificationService';

function buildServiceKotlin(pkg) {
  return `package ${pkg}

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject

class RoamSplitSpendNotificationService : NotificationListenerService() {

  companion object {
    private const val PREFS_NAME = "roamsplit_spend_queue"
    private const val KEY_QUEUE = "pending_spends"
    private const val CHANNEL_ID = "roamsplit_spend_prompts"
    private val AMOUNT_REGEX = Regex("""(A\\$|C\\$|S\\$|\\$|€|£|¥|₹|USD|EUR|GBP|INR|JPY|Rs\\.?)\\s*[0-9]{1,3}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?|[0-9]+\\.[0-9]{2}""", RegexOption.IGNORE_CASE)
    private val SPEND_REGEX = Regex("""\\b(spent|paid|charged|purchase|transaction|debited|debit|authorized|payment|google pay|gpay|upi|venmo|cash app|card ending)\\b""", RegexOption.IGNORE_CASE)
    private val IGNORE_REGEX = Regex("""\\b(otp|verification code|one-time|credited|refunded|cashback|declined|failed)\\b""", RegexOption.IGNORE_CASE)

    fun drainQueue(context: Context): List<JSONObject> {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val raw = prefs.getString(KEY_QUEUE, "[]") ?: "[]"
      prefs.edit().putString(KEY_QUEUE, "[]").apply()
      val arr = try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
      val result = mutableListOf<JSONObject>()
      for (i in 0 until arr.length()) {
        arr.optJSONObject(i)?.let { result.add(it) }
      }
      return result
    }
  }

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    if (sbn == null) return
    if (sbn.packageName == packageName) return
    if (sbn.isOngoing) return

    val extras = sbn.notification?.extras ?: return
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim() ?: ""
    val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim()
    val text = (if (!bigText.isNullOrEmpty()) bigText else extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim()) ?: ""

    val combined = "$title $text".trim()
    if (combined.isEmpty()) return
    if (IGNORE_REGEX.containsMatchIn(combined)) return
    if (!AMOUNT_REGEX.containsMatchIn(combined)) return
    if (!SPEND_REGEX.containsMatchIn(combined)) return

    val appName = try {
      val appInfo = packageManager.getApplicationInfo(sbn.packageName, 0)
      packageManager.getApplicationLabel(appInfo).toString()
    } catch (_: Exception) {
      sbn.packageName
    }

    val deliveredLive = RoamSplitNotificationModule.emitSpendIfActive(title, text, appName)
    if (!deliveredLive) {
      enqueuePending(title, text, appName)
      postTapToSplitPrompt(title, text, appName)
    }
  }

  private fun enqueuePending(title: String, text: String, appName: String) {
    val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val raw = prefs.getString(KEY_QUEUE, "[]") ?: "[]"
    val arr = try { JSONArray(raw) } catch (_: Exception) { JSONArray() }
    val item = JSONObject().apply {
      put("title", title)
      put("text", text)
      put("appName", appName)
    }
    arr.put(item)
    // Keep at most the 15 most recent pending spends
    val trimmed = JSONArray()
    val start = maxOf(0, arr.length() - 15)
    for (i in start until arr.length()) {
      trimmed.put(arr.get(i))
    }
    prefs.edit().putString(KEY_QUEUE, trimmed.toString()).apply()
  }

  private fun postTapToSplitPrompt(title: String, text: String, appName: String) {
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        "Spend Split Prompts",
        NotificationManager.IMPORTANCE_DEFAULT
      )
      manager.createNotificationChannel(channel)
    }

    val deepLink = Uri.Builder()
      .scheme("roamsplit")
      .authority("spend")
      .appendQueryParameter("text", "$title $text".trim())
      .appendQueryParameter("source", appName)
      .build()

    val intent = Intent(Intent.ACTION_VIEW, deepLink).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }

    val pendingIntent = PendingIntent.getActivity(
      this,
      (System.currentTimeMillis() % Int.MAX_VALUE).toInt(),
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val notification = NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle("Split this spend in RoamSplit?")
      .setContentText(if (text.isNotEmpty()) text else title)
      .setAutoCancel(true)
      .setContentIntent(pendingIntent)
      .build()

    try {
      manager.notify((System.currentTimeMillis() % 100000).toInt(), notification)
    } catch (_: SecurityException) {
      // POST_NOTIFICATIONS not granted; spend is still saved in the queue for next app open
    }
  }
}
`;
}

function buildModuleKotlin(pkg) {
  return `package ${pkg}

import android.content.Intent
import android.provider.Settings
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule

class RoamSplitNotificationModule(
  private val reactCtx: ReactApplicationContext
) : ReactContextBaseJavaModule(reactCtx) {

  companion object {
    @Volatile
    private var activeContext: ReactApplicationContext? = null

    fun emitSpendIfActive(title: String, text: String, appName: String): Boolean {
      val ctx = activeContext ?: return false
      if (!ctx.hasActiveReactInstance()) return false
      return try {
        val map = Arguments.createMap().apply {
          putString("title", title)
          putString("text", text)
          putString("appName", appName)
        }
        ctx
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit("onSpendNotification", map)
        true
      } catch (_: Exception) {
        false
      }
    }
  }

  init {
    activeContext = reactCtx
  }

  override fun getName(): String = "RoamSplitNotificationListener"

  override fun invalidate() {
    super.invalidate()
    if (activeContext == reactCtx) {
      activeContext = null
    }
  }

  @ReactMethod
  fun isPermissionGranted(promise: Promise) {
    try {
      val enabled = Settings.Secure.getString(
        reactCtx.contentResolver,
        "enabled_notification_listeners"
      ) ?: ""
      promise.resolve(enabled.contains(reactCtx.packageName))
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun openNotificationAccessSettings(promise: Promise) {
    try {
      val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      reactCtx.startActivity(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("SETTINGS_ERROR", e)
    }
  }

  @ReactMethod
  fun drainPendingNotifications(promise: Promise) {
    try {
      val items = RoamSplitSpendNotificationService.drainQueue(reactCtx)
      val arr = Arguments.createArray()
      for (obj in items) {
        val map = Arguments.createMap().apply {
          putString("title", obj.optString("title", ""))
          putString("text", obj.optString("text", ""))
          putString("appName", obj.optString("appName", "Payment Alert"))
        }
        arr.pushMap(map)
      }
      promise.resolve(arr)
    } catch (e: Exception) {
      promise.resolve(Arguments.createArray())
    }
  }

  @ReactMethod
  fun addListener(eventName: String) {
    // Required for RN NativeEventEmitter
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Required for RN NativeEventEmitter
  }
}
`;
}

function buildPackageKotlin(pkg) {
  return `package ${pkg}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class RoamSplitNotificationPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(RoamSplitNotificationModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;
}

function withSpendNotificationListener(config) {
  const androidPackage = config.android?.package || 'com.roamsplit.app';

  // 1. Register service & permissions in AndroidManifest.xml
  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest['uses-permission'] = manifest['uses-permission'] || [];

    const requiredPerms = [
      'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE',
      'android.permission.POST_NOTIFICATIONS',
    ];
    for (const perm of requiredPerms) {
      const exists = manifest['uses-permission'].some(
        (p) => p.$?.['android:name'] === perm
      );
      if (!exists) {
        manifest['uses-permission'].push({ $: { 'android:name': perm } });
      }
    }

    const app = manifest.application?.[0];
    if (app) {
      app.service = app.service || [];
      const exists = app.service.some((s) => s.$?.['android:name'] === SERVICE_NAME);
      if (!exists) {
        app.service.push({
          $: {
            'android:name': SERVICE_NAME,
            'android:label': 'RoamSplit Spend Reader',
            'android:permission': 'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE',
            'android:exported': 'true',
          },
          'intent-filter': [
            {
              action: [
                {
                  $: {
                    'android:name':
                      'android.service.notification.NotificationListenerService',
                  },
                },
              ],
            },
          ],
        });
      }
    }
    return cfg;
  });

  // 2. Write Kotlin native service + bridge files into android/app/src/main/java/<pkg>/
  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const pkgPath = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        ...androidPackage.split('.')
      );
      fs.mkdirSync(pkgPath, { recursive: true });
      fs.writeFileSync(
        path.join(pkgPath, 'RoamSplitSpendNotificationService.kt'),
        buildServiceKotlin(androidPackage)
      );
      fs.writeFileSync(
        path.join(pkgPath, 'RoamSplitNotificationModule.kt'),
        buildModuleKotlin(androidPackage)
      );
      fs.writeFileSync(
        path.join(pkgPath, 'RoamSplitNotificationPackage.kt'),
        buildPackageKotlin(androidPackage)
      );
      return cfg;
    },
  ]);

  // 3. Register RoamSplitNotificationPackage() in MainApplication.kt
  config = withMainApplication(config, (cfg) => {
    let contents = cfg.modResults.contents;
    if (!contents.includes('RoamSplitNotificationPackage')) {
      contents = contents.replace(
        /PackageList\(this\)\.packages\.apply\s*\{/,
        'PackageList(this).packages.apply {\n              add(RoamSplitNotificationPackage())'
      );
    }
    cfg.modResults.contents = contents;
    return cfg;
  });

  return config;
}

module.exports = withSpendNotificationListener;
