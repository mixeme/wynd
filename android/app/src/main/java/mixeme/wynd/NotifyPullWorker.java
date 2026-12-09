package mixeme.wynd;

import android.content.Context;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.concurrent.TimeUnit;

/**
 * Периодический опрос журнала уведомлений (план 76, встроенный канал, режим
 * pull). WorkManager будит приложение раз в 15+ минут (в Doze дольше) и
 * забирает сигналы с каждого сервера, где есть вход; без доставщика и
 * push_server. Постоянного уведомления нет, батарея экономится — мгновенность
 * даёт режим FGS (NotifyStreamService).
 */
public final class NotifyPullWorker extends Worker {
    private static final String TAG = "WyndAndroid";
    private static final String UNIQUE = "wynd-builtin-notify-pull";
    private static final String CHANNEL = "journal";

    public NotifyPullWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        SecretsStore secrets;
        try {
            secrets = SecretsStore.open(context, BuildConfig.DEBUG);
        } catch (IOException | JSONException e) {
            Log.w(TAG, "notify pull: secrets unavailable");
            return Result.success();
        }
        BuiltinNotify.Transport transport = new HttpGet();
        BuiltinNotify.Store store = new NotifyCursorStore(context);
        BuiltinNotify.Notifier notifier = new NotifySystemNotifier(context);
        org.json.JSONArray sessions;
        try {
            sessions = secrets.list();
        } catch (JSONException e) {
            return Result.success();
        }
        for (int i = 0; i < sessions.length(); i++) {
            if (isStopped()) return Result.retry();
            JSONObject record = sessions.optJSONObject(i);
            if (record == null) continue;
            String origin = record.optString("origin", "");
            String token = record.optString("token", "");
            String account = record.optString("account_id", "");
            if (origin.isEmpty() || token.isEmpty() || account.isEmpty()) continue;
            // Адрес сервера — без завершающего слэша, как в SecretsStore.
            String base = origin.endsWith("/") ? origin.substring(0, origin.length() - 1) : origin;
            BuiltinNotify.Session session = new BuiltinNotify.Session(base, token, account);
            BuiltinNotify.pull(session, transport, store, notifier);
        }
        return Result.success();
    }

    /** HTTP GET журнала тем же приёмом, что у NativeQueueSender. */
    private static final class HttpGet implements BuiltinNotify.Transport {
        private static final int CONNECT_TIMEOUT_MS = 15_000;
        private static final int READ_TIMEOUT_MS = 30_000;
        private static final int MAX_REPLY = 256 * 1024;

        @Override
        public BuiltinNotify.Reply get(String url, String token) throws IOException {
            java.net.HttpURLConnection connection =
                    (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
            try {
                connection.setRequestMethod("GET");
                connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
                connection.setReadTimeout(READ_TIMEOUT_MS);
                connection.setInstanceFollowRedirects(false);
                connection.setRequestProperty("Authorization", "Bearer " + token);
                connection.setRequestProperty("Accept", "application/json");
                int status = connection.getResponseCode();
                java.io.InputStream stream = status >= 400
                        ? connection.getErrorStream() : connection.getInputStream();
                byte[] bytes = read(stream);
                return new BuiltinNotify.Reply(status, new String(bytes, java.nio.charset.StandardCharsets.UTF_8));
            } finally {
                connection.disconnect();
            }
        }

        private static byte[] read(java.io.InputStream stream) throws IOException {
            if (stream == null) return new byte[0];
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = stream.read(buffer)) != -1) {
                output.write(buffer, 0, read);
                if (output.size() > MAX_REPLY) break;
            }
            stream.close();
            return output.toByteArray();
        }
    }

    /** Включить периодический опрос (режим pull). Повторный вызов не дублирует. */
    static void schedule(Context context) {
        WorkManager manager = WorkManager.getInstance(context);
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
                NotifyPullWorker.class, 15, TimeUnit.MINUTES)
                .setConstraints(new Constraints.Builder()
                        .setRequiredNetworkType(NetworkType.CONNECTED)
                        .build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.MINUTES)
                .build();
        manager.enqueueUniquePeriodicWork(UNIQUE, ExistingPeriodicWorkPolicy.KEEP, request);
    }

    /** Выключить периодический опрос. */
    static void cancel(Context context) {
        WorkManager.getInstance(context).cancelUniqueWork(UNIQUE);
    }
}
