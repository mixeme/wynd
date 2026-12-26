package mixeme.wynd;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.webkit.WebView;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.unifiedpush.android.connector.UnifiedPush;

import java.io.IOException;
import java.lang.ref.WeakReference;
import java.util.Collections;

/** Exposes a registration only to the selected, top-level Wynd interface. */
final class PushBridge {
    static final int PERMISSION_REQUEST = 4106;
    static final int SERVER_CONFIRM_REQUEST = 4107;
    /** Сколько ждём ответа доставщика при включении, прежде чем сбросить залипший флаг. */
    static final long ENABLE_BUSY_TIMEOUT_MS = 90_000L;
    static final int BATTERY_REQUEST = 4108;
    private static final String ACTION_ENSURE_SERVER = "mixeme.wynd.push.action.ENSURE_SERVER";
    private static final String ACTION_ACTIVATE_SERVER = "mixeme.wynd.push.action.ACTIVATE_SERVER";
    private static final String EXTRA_SERVER_ADDRESS = "mixeme.wynd.push.extra.ADDRESS";
    private static final String SERVER_ACTIVITY = "io.heckel.ntfy.servers.ServerConfirmActivity";
    /** Release first: a debug Wynd may talk to the release deliverer and vice versa. */
    private static final String[] SERVER_PACKAGES = {"mixeme.wynd.push", "mixeme.wynd.push.debug"};
    private static volatile WeakReference<PushBridge> current = new WeakReference<>(null);

    private final Activity activity;
    private final WebView web;
    private final ServerOrigin origin;
    private final PushRegistry registry;
    private Runnable afterPermission;
    private boolean enabling;
    private long enablingAt;
    private boolean destroyed;
    private boolean batterySettingsOpen;

    PushBridge(Activity activity, WebView web, ServerOrigin origin) {
        this.activity = activity;
        this.web = web;
        this.origin = origin;
        registry = new PushRegistry(activity);
        registry.selectInterface(origin.url());
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        current = new WeakReference<>(this);
        WebViewCompat.addWebMessageListener(web, "__wyndPush",
                Collections.singleton(origin.url().substring(0, origin.url().length() - 1)),
                (view, message, source, main, reply) -> {
                    if (!main || !trusted() || !origin.contains(source.toString())
                            || message.getType() != WebMessageCompat.TYPE_STRING) return;
                    String raw = message.getData();
                    if (raw == null || raw.length() > 2048) return;
                    int id = -1;
                    try {
                        JSONObject request = new JSONObject(raw);
                        id = request.getInt("id");
                        if (id < 1) return;
                        String operation = request.getString("op");
                        if (operation.equals("enable")) {
                            enable(id, reply);
                            return;
                        }
                        JSONObject result = switch (operation) {
                            case "status" -> status("");
                            case "disable" -> {
                                registry.setEnabled(false);
                                yield status("");
                            }
                            case "ensure", "published", "remove", "registration" -> registration(operation, request);
                            case "servers" -> servers();
                            case "ensureServer" -> startServerConfirmation(ACTION_ENSURE_SERVER, request);
                            case "activateServer" -> startServerConfirmation(ACTION_ACTIVATE_SERVER, request);
	                        case "openSettings" -> {
	                            openNotificationSettings();
	                            yield new JSONObject().put("started", true);
	                        }
	                        case "installState" -> PushInstallController.get(activity).status();
	                        case "installStart" -> {
	                            PushInstallController.get(activity).start();
	                            yield PushInstallController.get(activity).status();
	                        }
	                        case "installApply" -> {
	                            try {
	                                PushInstallController.get(activity).apply(activity);
	                            } catch (IOException ignored) {
	                                // Состояние контроллера покажет причину.
	                            }
	                            yield PushInstallController.get(activity).status();
	                        }
	                        case "installResume" -> {
	                            PushInstallController.get(activity).resume(activity);
	                            yield PushInstallController.get(activity).status();
	                        }
	                        // Встроенный канал уведомлений (план 76): журнал сервера
	                        // без доставщика. Режимы: off / pull / fgs.
	                        case "builtinStatus" -> builtinStatus();
	                        case "builtinSetMode" -> setBuiltinMode(request.optString("mode", "off"));
	                        case "builtinBatterySettings" -> openBatterySettings();
	                        default -> throw new IllegalArgumentException("Unknown push operation");
                        };
                        respond(id, reply, result);
                    } catch (JSONException | RuntimeException error) {
                        android.util.Log.w("WyndPushBridge", "push request failed", error);
                        if (id > 0) respond(id, reply, null);
                    }
                });
    }

    /**
     * Состояние встроенного канала (план 76): режим off/pull/fgs, разрешение
     * на уведомления и оптимизация батареи. Разрешение нужно обоим режимам —
     * без него показ молчит; без исключения из оптимизации система может
     * убить опрос или службу, и уведомления перестанут приходить.
     */
    private JSONObject builtinStatus() throws JSONException {
        android.content.Context context = activity.getApplicationContext();
        String mode = context.getSharedPreferences("builtin-notify", android.content.Context.MODE_PRIVATE)
                .getString("mode", "off");
        boolean allowed = true;
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            allowed = activity.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                    == android.content.pm.PackageManager.PERMISSION_GRANTED;
        }
        return new JSONObject().put("mode", mode).put("allowed", allowed)
                .put("batteryUnrestricted", batteryUnrestricted(context));
    }

    /**
     * Работает ли Wynd без ограничений батареи. До Android 6 (API 23)
     * ограничений нет — считаем разрешённым, чтобы не показывать подсказку.
     */
    private static boolean batteryUnrestricted(android.content.Context context) {
        if (android.os.Build.VERSION.SDK_INT < 23) return true;
        android.os.PowerManager power =
                (android.os.PowerManager) context.getSystemService(android.content.Context.POWER_SERVICE);
        return power != null && power.isIgnoringBatteryOptimizations(context.getPackageName());
    }

    /**
     * Системный запрос «Разрешить Wynd работать без ограничений батареи».
     * Сначала показываем системный диалог с кнопкой «Разрешить»
     * (ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS): он сразу возвращает
     * результат и понятен пользователю. Если прошивка не умеет этот диалог
     * или отклоняет запрос (SecurityException без разрешения), откатываемся
     * к списку настроек батареи — там человек снимает ограничение вручную.
     * Разрешение REQUEST_IGNORE_BATTERY_OPTIMIZATIONS попадает под политику
     * Google Play (lint BatteryLife); для сборок вне Play оно безопасно, а
     * для Play выберем редакцию без него.
     */
    @SuppressLint({"InlinedApi", "BatteryLife"})
    private JSONObject openBatterySettings() throws JSONException {
        android.content.Context context = activity.getApplicationContext();
        if (!supportsBatteryDialog(android.os.Build.VERSION.SDK_INT)) {
            return new JSONObject().put("started", false).put("requested", "none");
        }
        if (batteryUnrestricted(context)) {
            // Уже без ограничений — диалог не нужен, состояние свежее.
            return new JSONObject().put("started", false).put("requested", "already");
        }
        // 1. Системный диалог «Разрешить».
        try {
            android.content.Intent intent = new android.content.Intent(
                    android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                    .setData(android.net.Uri.parse("package:" + context.getPackageName()));
            activity.startActivityForResult(intent, BATTERY_REQUEST);
            batterySettingsOpen = true;
            return new JSONObject().put("started", true).put("requested", "dialog");
        } catch (android.content.ActivityNotFoundException | SecurityException ignored) {
            /* прошивка не знает диалог или отклонила запрос — пробуем список */
        } catch (RuntimeException ignored) {
            /* прочие сбои прошивки — пробуем список */
        }
        // 2. Запасной путь: список «не ограничивать батарею».
        try {
            activity.startActivity(new android.content.Intent(
                    android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            batterySettingsOpen = true;
            return new JSONObject().put("started", true).put("requested", "list");
        } catch (RuntimeException ignored) {
            /* прошивка не знает это действие — остаётся подсказка в тексте */
        }
        return new JSONObject().put("started", false).put("requested", "none");
    }

    /**
     * Сменить режим встроенного канала: off — выключить всё; pull —
     * периодический опрос (WorkManager); fgs — мгновенный поток (foreground
     * service). Разрешение на уведомления запрашивает страница до вызова.
     */
    private JSONObject setBuiltinMode(String mode) throws JSONException {
        if (!mode.equals("off") && !mode.equals("pull") && !mode.equals("fgs")) {
            throw new IllegalArgumentException("Invalid builtin mode");
        }
        android.content.Context context = activity.getApplicationContext();
        context.getSharedPreferences("builtin-notify", android.content.Context.MODE_PRIVATE)
                .edit().putString("mode", mode).apply();
        NotifyPullWorker.cancel(context);
        NotifyStreamService.stop(context);
        if (mode.equals("pull")) NotifyPullWorker.schedule(context);
        else if (mode.equals("fgs")) NotifyStreamService.start(context);
        return builtinStatus();
    }

    private JSONObject registration(String op, JSONObject request) throws JSONException {        String account = request.getString("account");
        if (!account.matches("[A-Za-z0-9_-]{1,128}")) throw new IllegalArgumentException("Invalid account");
        String accountOrigin = ServerOrigin.parse(request.getString("origin"), BuildConfig.DEBUG).url();
        String instance = registry.instance(accountOrigin, account);
        JSONObject result;
        if (op.equals("ensure")) {
            String key = request.getString("vapid");
            if (!key.matches("[A-Za-z0-9_-]{87}=?")) throw new IllegalArgumentException("Invalid VAPID key");
            // Сервер входа приходит от его /instance. Доставщик привяжет его
            // к instance до регистрации, чтобы у каждого входа был свой
            // push-сервер (многосерверность, 05.12.2026). Переезд нужен
            // только при настоящей смене адреса: повтор той же привязки не
            // снимает подписку (06.12.2026).
            String server = request.optString("server", "");
            ServerBinding binding = bindServer(instance, server);
            result = registry.ensure(instance, accountOrigin, account, key,
                    binding.changed ? server : null, binding.needsRegistration);
        } else {
            result = registry.get(instance);
            if (op.equals("remove")) registry.remove(instance);
            else if (op.equals("published")) {
                String endpoint = request.getString("endpoint");
                if (!endpoint.startsWith("https://") || endpoint.length() > 1000) {
                    throw new IllegalArgumentException("Invalid push endpoint");
                }
                registry.published(instance, endpoint);
            }
            // "registration" — только чтение: экран проверяет, есть ли подписка,
            // не создавая и не меняя её.
        }
        JSONObject reply = new JSONObject();
        if (result != null) {
            reply.put("subscription", result.optJSONObject("subscription"));
            reply.put("published", result.optString("published", ""));
        }
        return reply;
    }

    /**
     * Stores the per-instance push server in the selected deliverer before
     * registration. The provider call binds only the caller's own token; the
     * deliverer validates the address and does not change its global default.
     * Returns whether the address changed and whether the deliverer still needs
     * the logical instance mapped to the connector UUID. Older deliverers do not
     * report the mapping status and keep their existing registration behaviour.
     */
    private static final class ServerBinding {
        final boolean changed;
        final boolean needsRegistration;
        ServerBinding(boolean changed, boolean needsRegistration) {
            this.changed = changed;
            this.needsRegistration = needsRegistration;
        }
    }

    private ServerBinding bindServer(String instance, String server) {
        if (!server.isEmpty() && (!server.startsWith("https://") || server.length() > 2048)) {
            return new ServerBinding(false, false);
        }
        String saved = UnifiedPush.getSavedDistributor(activity);
        // Разовый выбор доставщика (без «Больше не спрашивать») не попадает
        // в saved: без ack bind пропускался, первая REGISTER уходила без
        // сервера, и подписка появлялась только со второй попытки — уже после
        // таймаута ожидания (живой прогон 08.12).
        if (saved == null) saved = UnifiedPush.getAckDistributor(activity);
        // Последний источник — реестр: setEnabled(true) уже сохранил выбранного
        // доставщика, даже если UnifiedPush ещё не отдаёт его ни как saved,
        // ни как ack (живой прогон 08.12, первый ensure).
        if (saved == null) saved = registry.distributor();
        for (String pkg : SERVER_PACKAGES) {
            if (!pkg.equals(saved) || !installedPackage(pkg)) continue;
            android.os.Bundle extras = new android.os.Bundle();
            extras.putString("mixeme.wynd.push.extra.INSTANCE", instance);
            extras.putString("mixeme.wynd.push.extra.ADDRESS", server);
            try {
                android.os.Bundle bound = activity.getContentResolver().call(
                        Uri.parse("content://" + pkg + ".servers/servers"), "bind", null, extras);
                if (bound != null && bound.getBoolean("bound")) {
                    return new ServerBinding(bound.getBoolean("changed"),
                            bound.containsKey("mapped") && !bound.getBoolean("mapped"));
                }
            } catch (RuntimeException ignored) {
                // Older deliverer: the default server is used, as before.
            }
        }
        return new ServerBinding(false, false);
    }

    /**
     * Known servers of the Wynd Push deliverer (read-only ContentProvider).
     * The provider is public: Wynd may read the list, changes still need the
     * confirmation screen.
     */
    private JSONObject servers() throws JSONException {
        // Читаем провайдер только выбранного доставщика: при установленных
        // release и debug первый найденный пакет — не обязательно тот, что
        // доставляет уведомления (C203).
        String saved = UnifiedPush.getSavedDistributor(activity);
        String chosen = null;
        for (String pkg : SERVER_PACKAGES) {
            if (pkg.equals(saved)) chosen = pkg;
        }
        boolean installed = false;
        for (String pkg : SERVER_PACKAGES) {
            if (installedPackage(pkg)) installed = true;
        }
        boolean selected = chosen != null && installedPackage(chosen);
        JSONArray list = new JSONArray();
        String active = null;
        String foundPackage = null;
        if (selected) {
            Cursor cursor = null;
            try {
                cursor = activity.getContentResolver().query(
                        Uri.parse("content://" + chosen + ".servers/servers"),
                        new String[]{"address", "active"}, null, null, null);
                if (cursor != null) {
                    int addressIndex = cursor.getColumnIndex("address");
                    int activeIndex = cursor.getColumnIndex("active");
                    if (addressIndex >= 0 && activeIndex >= 0) {
                        while (cursor.moveToNext()) {
                            String address = cursor.getString(addressIndex);
                            if (address == null || address.isEmpty()) continue;
                            boolean isActive = cursor.getInt(activeIndex) == 1;
                            list.put(new JSONObject().put("address", address).put("active", isActive));
                            if (isActive) active = address;
                        }
                        foundPackage = chosen;
                    }
                }
            } catch (RuntimeException ignored) {
                // A broken provider must not break the settings screen.
            } finally {
                if (cursor != null) cursor.close();
            }
        }
        JSONObject result = new JSONObject().put("installed", installed)
                // Release-пакет отдельно от debug: «Wynd Push не установлен»
                // на экране относится к боевому приложению, а отладочный
                // доставщик живых прогонов установку не отменяет (план 76, этап B).
                .put("installedRelease", installedPackage(SERVER_PACKAGES[0]))
                // Установлен хоть один доставщик UnifiedPush (не только Wynd Push):
                // тогда встроенный канал не нужен (план 76, выбор канала).
                .put("distributorInstalled", !UnifiedPush.getDistributors(activity).isEmpty())
                .put("servers", list).put("selected", selected);
        if (foundPackage != null) {
            result.put("package", foundPackage);
            // Имя выбранного доставщика для подсказок экрана: доставщик может
            // быть не Wynd Push, называть его нужно его собственным именем.
            String label = appLabel(foundPackage);
            if (label != null) result.put("label", label);
        }
        if (active != null) result.put("active", active);
        return result;
    }

    /** Человекочитаемое имя пакета доставщика; null, если система его не дала. */
    private String appLabel(String pkg) {
        try {
            PackageManager manager = activity.getPackageManager();
            return manager.getApplicationLabel(manager.getPackageInfo(pkg, 0).applicationInfo).toString();
        } catch (PackageManager.NameNotFoundException | RuntimeException ignored) {
            return null;
        }
    }

    /** Opens the deliverer's confirmation screen; the address is checked there. */
    private JSONObject startServerConfirmation(String action, JSONObject request) throws JSONException {
        String address = request.getString("address");
        if (address.isEmpty() || address.length() > 2048) throw new IllegalArgumentException("Invalid address");
        // Per-instance move (C229): если вызывающий передаёт вход
        // (account + origin), двигаем только его подписку, а не все Wynd.
        String instance = "";
        String account = request.optString("account", "");
        String origin = request.optString("origin", "");
        if (!account.isEmpty() && !origin.isEmpty()) {
            try {
                if (!account.matches("[A-Za-z0-9_-]{1,128}")) throw new IllegalArgumentException("Invalid account");
                instance = registry.instance(ServerOrigin.parse(origin, BuildConfig.DEBUG).url(), account);
            } catch (IllegalArgumentException ignored) {
                return new JSONObject().put("started", false);
            }
        }
        // Подтверждение открывает только выбранный доставщик: иначе при
        // установленных release и debug адрес уходил бы чужому пакету (C203).
        String saved = UnifiedPush.getSavedDistributor(activity);
        for (String pkg : SERVER_PACKAGES) {
            if (!pkg.equals(saved) || !installedPackage(pkg)) continue;
            try {
                activity.startActivityForResult(new Intent(action)
                        .setClassName(pkg, SERVER_ACTIVITY)
                        .putExtra(EXTRA_SERVER_ADDRESS, address)
                        .putExtra("mixeme.wynd.push.extra.INSTANCE", instance)
                        // Свой реферер — явно: без него getReferrer() на стороне
                        // доставщика строит android-app://<свой пакет> или пакет
                        // чужого вызывающего по фолбэку, и ветка «неизвестный
                        // вызывающий» там становилась недостижимой (C222).
                        .putExtra(Intent.EXTRA_REFERRER,
                                Uri.parse("android-app://" + activity.getPackageName())),
                        SERVER_CONFIRM_REQUEST);
                return new JSONObject().put("started", true);
            } catch (ActivityNotFoundException | SecurityException ignored) {
                // Address is checked by the deliverer; report it as unavailable.
            }
        }
        return new JSONObject().put("started", false);
    }

    private boolean installedPackage(String pkg) {
        try {
            activity.getPackageManager().getPackageInfo(pkg, 0);
            return true;
        } catch (android.content.pm.PackageManager.NameNotFoundException | RuntimeException error) {
            return false;
        }
    }

    void serverResult() {
        // Доставщик сменил активный сервер: повторяем регистрацию сразу,
        // не дожидаясь паузы между запросами.
        PushRegistry.retryRequested();
        changed();
    }

    private JSONObject status(String reason) throws JSONException {
        return new JSONObject().put("enabled", registry.enabled() && registry.hasDistributor())
                .put("allowed", registry.allowed()).put("reason", reason);
    }

    private void enable(int id, JavaScriptReplyProxy reply) {
        long now = System.currentTimeMillis();
        // Залипший флаг (закрытый диалог выбора доставщика или сбой колбэка)
        // не должен убивать кнопку навсегда: сбрасываем его, когда срок истёк.
        if (enabling && enableBusyExpired(now, enablingAt, ENABLE_BUSY_TIMEOUT_MS)) {
            enabling = false;
        }
        // Окно не в фокусе — системный запрос разрешения не покажется;
        // честно возвращаем статус, чтобы веб перечитал состояние, а не
        // молчал (иначе кнопка «Включить» выглядит мёртвой).
        if (!activity.hasWindowFocus()) {
            try { respond(id, reply, status("")); } catch (JSONException ignored) { respond(id, reply, null); }
            return;
        }
        if (enabling) { respond(id, reply, null); return; }
        enabling = true;
        enablingAt = now;
        final int watchdogId = id;
        final JavaScriptReplyProxy watchdogReply = reply;
        // Сторож: если колбэк доставщика так и не пришёл, освобождаем кнопку.
        activity.getWindow().getDecorView().postDelayed(() -> {
            if (enabling && enableBusyExpired(System.currentTimeMillis(), enablingAt, ENABLE_BUSY_TIMEOUT_MS)) {
                completeEnable(watchdogId, watchdogReply, "distributor");
            }
        }, ENABLE_BUSY_TIMEOUT_MS + 1000);
        Runnable chooseDistributor = () -> {
            if (!trusted() || !enabling) { enabling = false; return; }
            if (!registry.allowed()) {
                completeEnable(id, reply, "permission");
                return;
            }
            try {
                UnifiedPush.tryUseCurrentOrDefaultDistributor(activity, success -> {
                    if (!trusted() || !enabling) return kotlin.Unit.INSTANCE;
                    if (success) registry.setEnabled(true);
                    completeEnable(id, reply, success ? "" : "distributor");
                    return kotlin.Unit.INSTANCE;
                });
            } catch (RuntimeException error) { completeEnable(id, reply, "distributor"); }
        };
        if (!registry.allowed() && Build.VERSION.SDK_INT >= 33) {
            afterPermission = chooseDistributor;
            try { activity.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, PERMISSION_REQUEST); }
            catch (RuntimeException error) {
                afterPermission = null;
                completeEnable(id, reply, "permission");
            }
        } else chooseDistributor.run();
    }

    void permissionResult() {
        Runnable resume = afterPermission;
        afterPermission = null;
        if (resume != null) resume.run();
    }

    private void completeEnable(int id, JavaScriptReplyProxy reply, String reason) {
        enabling = false;
        try { respond(id, reply, status(reason)); }
        catch (JSONException error) { respond(id, reply, null); }
    }

    private void respond(int id, JavaScriptReplyProxy reply, JSONObject result) {
        if (!trusted() || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        try {
            JSONObject response = new JSONObject().put("id", id);
            if (result == null) response.put("error", "push_unavailable");
            else response.put("result", result);
            reply.postMessage(response.toString());
        } catch (JSONException | RuntimeException ignored) { /* The document may have been replaced. */ }
    }

    private boolean trusted() {
        return !destroyed && !activity.isFinishing() && !activity.isDestroyed()
                && origin.contains(web.getUrl()) && origin.url().equals(registry.source());
    }

    void destroy() {
        destroyed = true;
        afterPermission = null;
        enabling = false;
        if (current.get() == this) current.clear();
    }

    // Константы поля вшиваются в код при компиляции и безопасны на любом API;
    // на прошивках без настроек уведомлений startActivity ловит RuntimeException ниже.
    @SuppressLint("InlinedApi")
    private void openNotificationSettings() {
        try {
            Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, activity.getPackageName());
            activity.startActivity(intent);
        } catch (RuntimeException ignored) {
            /* На некоторых прошивках/версиях Android Activity может не найтись. */
        }
    }

    void batteryResult() {
        if (!batterySettingsOpen) return;
        batterySettingsOpen = false;
        changed();
    }

    void resumed() {
        batteryResult();
        if (trusted()) {
            web.evaluateJavascript("window.dispatchEvent(new Event('wynd:android-resume'))", null);
        }
    }

    /**
     * Истёк ли срок ожидания ответа доставщика: кнопка включения не должна
     * оставаться залипшей, если колбэк UnifiedPush не пришёл (например,
     * человек закрыл диалог выбора доставщика).
     */
    static boolean enableBusyExpired(long now, long startedAt, long timeoutMs) {
        return now - startedAt >= timeoutMs;
    }

    /**
     * Граница: системный диалог «Разрешить» доступен с Android 6 (API 23).
     * Вынесено отдельным методом ради тестируемой границы.
     */
    static boolean supportsBatteryDialog(int sdk) {
        return sdk >= 23;
    }

    /**
     * URI, который передаётся в ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
     * чтобы диалог открывался сразу для Wynd, а не для произвольного пакета.
     */
    static String batteryRequestUri(String packageName) {
        return "package:" + packageName;
    }

    static void changed() {
        PushBridge bridge = current.get();
        if (bridge == null) return;
        bridge.activity.runOnUiThread(() -> {
            if (bridge.trusted()) bridge.web.evaluateJavascript(
                    "window.dispatchEvent(new Event('wynd:android-push'))", null);
        });
    }
}
