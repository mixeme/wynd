package mixeme.wynd;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Мгновенный режим встроенного канала (план 76): foreground service держит
 * SSE-поток /api/v1/notify/stream по каждому серверу с входом и показывает
 * сигналы сразу. Постоянное уведомление обязательно; батарея дороже pull —
 * режим выбирается в настройках, по умолчанию pull.
 *
 * <p>Тип remoteMessaging: мгновенные уведомления журнала. Для Google Play тип
 * подтверждается при подаче (план 76, открытый вопрос); F-Droid-сборке тип
 * не мешает.
 */
public final class NotifyStreamService extends Service {
    private static final String TAG = "WyndAndroid";
    private static final String CHANNEL = "journal";
    private static final String CHANNEL_STATUS = "wynd_status";
    private static final int STATUS_ID = 400;
    private static final String EXTRA_ORIGIN = "origin";
    private static final String EXTRA_ACCOUNT = "account";
    private static final String EXTRA_TOKEN = "token";
    private static final AtomicBoolean running = new AtomicBoolean(false);
    private final List<Thread> threads = new ArrayList<>();

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startStatus();
        if (running.getAndSet(true)) return START_STICKY;
        streams();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running.set(false);
        for (Thread thread : threads) thread.interrupt();
        threads.clear();
        super.onDestroy();
    }

    /** Постоянное уведомление foreground-сервиса: тихое, без канала журнала. */
    private void startStatus() {
        NotificationManager manager = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager == null) {
            stopSelf();
            return;
        }
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL_STATUS,
                    "Фоновая работа Wynd", NotificationManager.IMPORTANCE_MIN));
        }
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL_STATUS)
                : new Notification.Builder(this);
        Intent open = new Intent(this, MainActivity.class);
        PendingIntent click = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification status = builder
                .setSmallIcon(R.drawable.wynd_notification)
                .setContentTitle("Wynd следит за уведомлениями")
                .setContentText("Мгновенный режим уведомлений")
                .setContentIntent(click)
                .setOngoing(true)
                .build();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(STATUS_ID, status, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
        } else {
            startForeground(STATUS_ID, status);
        }
    }

    /** Один поток на сервер с входом; сессии перечитываются при каждом старте. */
    private void streams() {
        Context context = getApplicationContext();
        new Thread(() -> {
            List<String[]> entries = new ArrayList<>();
            try {
                org.json.JSONArray sessions = SecretsStore.open(context, BuildConfig.DEBUG).list();
                for (int i = 0; i < sessions.length(); i++) {
                    JSONObject record = sessions.optJSONObject(i);
                    if (record == null) continue;
                    String origin = record.optString("origin", "");
                    String token = record.optString("token", "");
                    String account = record.optString("account_id", "");
                    if (origin.isEmpty() || token.isEmpty() || account.isEmpty()) continue;
                    String base = origin.endsWith("/") ? origin.substring(0, origin.length() - 1) : origin;
                    entries.add(new String[]{base, token, account});
                }
            } catch (IOException | JSONException e) {
                Log.w(TAG, "notify stream: secrets unavailable");
            }
            for (String[] entry : entries) {
                Thread thread = new Thread(() -> stream(context, entry[0], entry[1], entry[2]));
                threads.add(thread);
                thread.start();
            }
        }, "wynd-notify-streams").start();
    }

    /** SSE-поток одного сервера: пачка после курсора, затем живые кадры. */
    private void stream(Context context, String origin, String token, String account) {
        BuiltinNotify.Store store = new NotifyCursorStore(context);
        BuiltinNotify.Notifier notifier = new NotifySystemNotifier(context);
        while (running.get() && !Thread.currentThread().isInterrupted()) {
            long since = store.cursor(origin, account);
            try {
                HttpURLConnection connection = (HttpURLConnection) new URL(
                        origin + BuiltinNotify.streamPath(since)).openConnection();
                connection.setRequestProperty("Authorization", "Bearer " + token);
                connection.setRequestProperty("Accept", "text/event-stream");
                connection.setConnectTimeout(15_000);
                connection.setReadTimeout(60_000);
                connection.setInstanceFollowRedirects(false);
                int status = connection.getResponseCode();
                if (status != 200) {
                    connection.disconnect();
                    if (status == 401 || status == 403) return; // вход отозван
                    sleep(30_000);
                    continue;
                }
                BufferedReader reader = new BufferedReader(
                        new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8));
                String event = "";
                String line;
                long last = since;
                while (running.get() && (line = reader.readLine()) != null) {
                    if (line.startsWith("event:")) {
                        event = line.substring(6).trim();
                    } else if (line.startsWith("data:")) {
                        String data = line.substring(5).trim();
                        if (event.equals("notify")) {
                            last = frame(context, origin, account, store, notifier, data, last);
                        } else if (event.equals("hello")) {
                            last = hello(data, origin, account, store, last);
                        }
                    } else if (line.isEmpty()) {
                        event = "";
                    }
                }
                reader.close();
                connection.disconnect();
                // Поток оборвался (прокси, сеть): курсор уже на месте, перед
                // переподключением — пауза, чтобы не молотить сервер.
                sleep(5_000);
            } catch (IOException e) {
                if (!running.get()) return;
                sleep(30_000);
            }
        }
    }

    /** Кадр notify: показать сигнал, курсор — на его id, если он больше. */
    private static long frame(Context context, String origin, String account,
                              BuiltinNotify.Store store, BuiltinNotify.Notifier notifier,
                              String data, long last) {
        try {
            JSONObject root = new JSONObject(data);
            long id = root.optLong("id", 0);
            JSONObject raw = root.optJSONObject("signal");
            if (raw == null) {
                raw = root; // живой кадр без id — сигнал целиком
            } else if (id > 0) {
                BuiltinNotify.Signal signal = new BuiltinNotify.Signal(id, raw);
                notifier.show(origin, account, signal);
                if (id > last) last = id;
                store.putCursor(origin, account, last);
                return last;
            }
            BuiltinNotify.Signal signal = new BuiltinNotify.Signal(0, raw);
            notifier.show(origin, account, signal);
        } catch (JSONException ignored) {
            /* битый кадр не рвёт поток */
        }
        return last;
    }

    /** Кадр hello: максимум журнала — курсор первой установки (план 76). */
    private static long hello(String data, String origin, String account,
                              BuiltinNotify.Store store, long last) {
        try {
            JSONObject root = new JSONObject(data);
            long latest = root.optLong("latest", -1);
            if (latest >= 0 && last == 0) {
                store.putCursor(origin, account, latest);
                return latest;
            }
        } catch (JSONException ignored) {
        }
        return last;
    }

    private static void sleep(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** Запуск и остановка режима FGS. */
    static void start(Context context) {
        ContextCompat.startForegroundService(context,
                new Intent(context, NotifyStreamService.class));
    }

    static void stop(Context context) {
        context.stopService(new Intent(context, NotifyStreamService.class));
    }
}
