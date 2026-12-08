package mixeme.wynd;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Application;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;

/**
 * Установка Wynd Push из приложения Wynd (план 76, этап B).
 *
 * Жизнь загрузки не привязана к Activity. Адреса выпуска и файла задаёт
 * контроллер, а не страница: выпуски — GitHub `mixeme/wynd-push`
 * (тег `push-vX.Y.Z`, asset `wynd-push.apk`), проверка — SHA-256 из API
 * (поле digest) и подпись, закреплённая `res/raw/wynd_push_cert.pem`
 * (копия `android/wynd-push.cert.pem` форка). Установка — PackageInstaller
 * того же вида, что у самоапдейта (InstallResultReceiver, ожидание
 * подтверждения, возврат в состояние).
 *
 * Состояния: idle / checking / downloading / ready / permission / installing /
 * success / error. Страница опрашивает status(), пока prepare занят.
 */
final class PushInstallController {
    private static PushInstallController instance;

    private final Application context;
    private final ExecutorServiceHolder worker = new ExecutorServiceHolder();
    private final File apk;
    private volatile Release release;
    private volatile String state = "idle";
    private volatile String error = "";
    private volatile boolean installing;
    private boolean awaitingPermission;
    private volatile int activeSessionId = -1;
    /** Видимая Activity: через неё открывается диалог установщика (как в самообновлении). */
    private WeakReference<Activity> foreground = new WeakReference<>(null);
    /** Интент установщика, пришедший без Activity; откроем при следующем resume. */
    private Intent confirmation;
    /** Ход скачивания: записано байт и известный размер (0 — неизвестен). */
    private volatile long downloadDone;
    private volatile long downloadTotal;
    /**
     * Момент возврата в приложение при незавершённой установке; 0 — возврата
     * ещё не было. От него отсчитывается окно сверки: если системный статус
     * установки потерялся (ColorOS убила установщик), блок не должен висеть
     * в «Проверяем подпись и сумму…» до перезапуска приложения (§63).
     */
    private volatile long resumeAt;
    /** Сколько ждём появления пакета после возврата из установщика. */
    private static final long RECONCILE_MILLIS = 30_000;

    static final String PACKAGE = "mixeme.wynd.push";
    private static final String TAG_PREFIX = "push-v";
    private static final String ASSET_NAME = "wynd-push.apk";
    private static final String ASSET_SHA256 = ASSET_NAME + ".sha256";
    private static final String RELEASES_API = "https://api.github.com/repos/mixeme/wynd-push/releases";
    private static final String DOWNLOAD_BASE = "https://github.com/mixeme/wynd-push/releases/download/";

    static synchronized PushInstallController get(Context context) {
        if (instance == null) {
            instance = new PushInstallController((Application) context.getApplicationContext());
        }
        return instance;
    }

    private PushInstallController(Application context) {
        this.context = context;
        apk = new File(context.getCacheDir(), "wynd-push-install.apk");
    }

    synchronized JSONObject status() throws JSONException {
        // Колбэк установщика мог не прийти (его убили или он упал): сверяем
        // фактический пакет и закрываем состояние по возврату в приложение.
        reconcile();
        return new JSONObject().put("protocol", 1)
                .put("state", state).put("error", error)
                .put("version", release == null ? "" : release.version)
                .put("available", release != null)
                .put("installed", installedVersionCode() >= 0)
                .put("installedVersion", installedVersionName())
                .put("permission", awaitingPermission)
                .put("done", downloadDone).put("total", downloadTotal);
    }

    /** Попытка установить — без готового файла (установщик переиспользует его). */
    synchronized void apply(Activity activity) throws IOException {
        if (!"ready".equals(state) || release == null || installing) return;
        // canRequestPackageInstalls появился в API 26; на старых Android
        // отдельного разрешения нет — установка идёт сразу.
        if (Build.VERSION.SDK_INT >= 26
                && !context.getPackageManager().canRequestPackageInstalls()) {
            administering(activity);
            return;
        }
        awaitingPermission = false;
        installing = true;
        state = "installing";
        error = "";
        resumeAt = 0;
        final File file = apk;
        final Release current = release;
        worker.submit(() -> {
            try { commitSession(file, current); }
            catch (IOException | RuntimeException e) { synchronized (PushInstallController.this) { failure(e); } }
        });
    }

    /**
     * Вернулись из системного разрешения или из установщика: если ждали
     * разрешение и оно выдано — продолжаем установку.
     */
    synchronized void resume(Activity activity) {
        foreground = new WeakReference<>(activity);
        boolean started = false;
        if (awaitingPermission && Build.VERSION.SDK_INT >= 26
                && context.getPackageManager().canRequestPackageInstalls()) {
            awaitingPermission = false;
            // Разрешение выдали: файл уже скачан и проверен — возвращаем
            // состояние «готов» и продолжаем установку сами (живой прогон 07.12:
            // состояние permission без этого оставалось до ручного нажатия).
            if (apk.exists() && release != null && !installing) {
                state = "ready";
                error = "";
            }
            if ("ready".equals(state)) {
                try {
                    apply(activity);
                    started = true;
                } catch (IOException ignored) { /* сбой покажет failure */ }
            }
        }
        if (!started) {
            if (installing) {
                // Вернулись из установщика: пакет мог уже появиться, а колбэк
                // потеряться. Проверяем сразу; если установка ещё идёт, даём
                // системе короткое окно и только потом показываем «не завершилась».
                if (PushInstallPolicy.installedMatches(installedVersionCode(), expectedVersion())) {
                    completeSuccess();
                } else if (resumeAt == 0) {
                    resumeAt = SystemClock.elapsedRealtime();
                }
            } else if ("incomplete".equals(error)) {
                // Пакет мог установиться уже после показа ошибки.
                reconcile();
            }
        }
        // Диалог установщика мог прийти, пока Activity не было на экране.
        Intent pending = confirmation;
        if (pending != null) {
            confirmation = null;
            activity.startActivity(pending.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
    }

    synchronized void pause(Activity activity) {
        if (foreground.get() == activity) foreground.clear();
    }

    /** Версия ожидаемого выпуска; null, если выпуск ещё не прочитан. */
    private String expectedVersion() {
        Release current = release;
        return current == null ? null : current.version;
    }

    /**
     * Закрывает зависшую установку по фактическому состоянию.
     *
     * Успех — пакет ожидаемой версии уже стоит. Неудача «incomplete» — вернулись
     * из установщика, окно сверки истекло, пакет так и не появился. Вызывается
     * из каждого status(): страница опрашивает контроллер, пока блок открыт.
     * Пока возврата не было (resumeAt = 0), не сдаёмся: человек может долго
     * держать системный диалог открытым.
     */
    private void reconcile() {
        if (!installing && !"incomplete".equals(error)) return;
        if (PushInstallPolicy.installedMatches(installedVersionCode(), expectedVersion())) {
            completeSuccess();
            return;
        }
        if (installing && PushInstallPolicy.reconcileExpired(
                resumeAt, SystemClock.elapsedRealtime(), RECONCILE_MILLIS)) {
            installing = false;
            resumeAt = 0;
            state = "error";
            error = "incomplete";
            downloadDone = 0;
            downloadTotal = 0;
            // activeSessionId не сбрасываем: поздний STATUS_SUCCESS от системы
            // ещё должен превратить ошибку в успех (пакет мог установиться
            // после проверки). Новая попытка всё равно создаст свою сессию.
        }
    }

    /** Пакет ожидаемого выпуска на месте: закрываем установку успехом. */
    private void completeSuccess() {
        installing = false;
        activeSessionId = -1;
        resumeAt = 0;
        state = "success";
        error = "";
        if (apk.exists()) apk.delete();
        release = null;
    }

    /** Проверка выпуска и подготовка файла — в рабочем потоке; страница опрашивает status(). */
    void start() {
        synchronized (this) {
            if (installing) return;
            state = "checking";
            error = "";
            resumeAt = 0;
            downloadDone = 0;
            downloadTotal = 0;
        }
        worker.submit(() -> {
            try {
                String json = text(RELEASES_API, 4 << 20);
                Release best = select(json);
                synchronized (PushInstallController.this) {
                    release = best;
                    if (best == null) {
                        state = "latest";
                        return;
                    }
                    state = "downloading";
                }
                prepare(best);
            } catch (Exception e) {
                synchronized (PushInstallController.this) { failure(e); }
            }
        });
    }

    private void prepare(Release best) throws IOException {
        try {
            streamDownload(DOWNLOAD_BASE + best.tag + "/" + ASSET_NAME, apk, 200L << 20, (done, total) -> {
                downloadDone = done;
                downloadTotal = total;
            });
            synchronized (this) { state = "verifying"; }
            String expected = best.sha256;
            if (expected == null) {
                if (best.sha256Url == null) throw new ApkRejected("checksum");
                expected = text(best.sha256Url, 256).trim().toLowerCase(java.util.Locale.ROOT);
            }
            if (!expected.matches("[a-f0-9]{64}") || !sha256(apk).equals(expected)) {
                throw new ApkRejected("checksum");
            }
            verifyApk(apk, best);
            synchronized (this) {
                state = "ready";
                error = "";
            }
        } catch (IOException | RuntimeException e) {
            if (apk.exists()) apk.delete();
            throw e;
        }
    }

    private void commitSession(File file, Release current) throws IOException {
        if (current == null) throw new IOException("No release");
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams parameters =
                new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        parameters.setSize(file.length());
        int sessionId = installer.createSession(parameters);
        activeSessionId = sessionId;
        boolean committed = false;
        try (PackageInstaller.Session session = installer.openSession(sessionId)) {
            try (InputStream input = new FileInputStream(file);
                 OutputStream output = session.openWrite("base.apk", 0, file.length())) {
                byte[] buffer = new byte[32768];
                int read;
                while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
                session.fsync(output);
            }
            Intent result = new Intent(context, InstallResultReceiver.class)
                    .setAction(context.getPackageName() + ".PUSH_INSTALL_RESULT")
                    .putExtra("wyndSessionId", sessionId);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 31) flags |= PendingIntent.FLAG_MUTABLE;
            PendingIntent callback = PendingIntent.getBroadcast(context, sessionId, result, flags);
            session.commit(callback.getIntentSender());
            committed = true;
        } finally {
            if (!committed) {
                installer.abandonSession(sessionId);
                activeSessionId = -1;
            }
        }
    }

    synchronized void installationResult(int sessionId, int status, Intent next) {
        if (sessionId >= 0 ? sessionId != activeSessionId : activeSessionId >= 0) return;
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // Система диалог установки сама не открывает: приложение обязано
            // запустить activity из EXTRA_INTENT. STATUS_PENDING_USER_ACTION
            // равен -1, поэтому раньше это принималось за ошибку и диалог
            // не появлялся (живой прогон 07.12).
            //
            // Окно сверки не отсчитываем, пока диалог не показан и не закрыт:
            // человек может думать над подтверждением сколько захочет.
            resumeAt = 0;
            if (next != null) {
                Activity activity = foreground.get();
                if (activity != null) {
                    activity.startActivity(next.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                } else {
                    confirmation = next;
                }
            }
        } else if (status == PackageInstaller.STATUS_SUCCESS) {
            completeSuccess();
        } else {
            // Отмена, отказ или сбой установщика: блок покажет «Установка
            // отменена. Можно повторить.» (утверждённый текст 06.12).
            installing = false;
            activeSessionId = -1;
            resumeAt = 0;
            state = "error";
            error = "install";
        }
    }

    synchronized void failure(Exception exception) {
        installing = false;
        activeSessionId = -1;
        resumeAt = 0;
        error = exception instanceof ApkRejected ? ((ApkRejected) exception).code : "network";
        state = "error";
        downloadDone = 0;
        downloadTotal = 0;
    }

    /**
     * Экран разрешения «Установка неизвестных приложений». Константа появилась
     * в API 26 и вшивается в код при компиляции; проверка ниже не даёт открыть
     * её на старых Android, где такого экрана нет.
     */
    @SuppressLint("InlinedApi")
    private void administering(Activity activity) {
        if (Build.VERSION.SDK_INT < 26) return;
        awaitingPermission = true;
        state = "permission";
        Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                android.net.Uri.parse("package:" + context.getPackageName()));
        activity.startActivity(intent);
    }

    // --- Выпуск ---

    private static final class Release {
        final String version;
        final String tag;
        final String sha256;
        final String sha256Url;

        Release(String version, String tag, String sha256, String sha256Url) {
            this.version = version;
            this.tag = tag;
            this.sha256 = sha256;
            this.sha256Url = sha256Url;
        }
    }

    /** Выбор лучшего опубликованного выпуска wynd-push с работающей парой asset-ов. */
    private Release select(String json) throws JSONException {
        JSONArray rows = new JSONArray(json);
        Release best = null;
        int bestCode = 0;
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row == null || row.optBoolean("draft", true) || row.optBoolean("prerelease", true)) continue;
            String tag = row.optString("tag_name");
            if (!tag.startsWith(TAG_PREFIX)) continue;
            String version = tag.substring(TAG_PREFIX.length());
            int code = PushInstallPolicy.versionCode(version);
            if (code <= 0 || code <= bestCode) continue;
            JSONArray assets = row.optJSONArray("assets");
            if (assets == null) continue;
            String apkUrl = null;
            String digest = null;
            String sha256Url = null;
            for (int j = 0; j < assets.length(); j++) {
                JSONObject asset = assets.optJSONObject(j);
                if (asset == null) continue;
                String name = asset.optString("name");
                if (ASSET_NAME.equals(name)) {
                    apkUrl = asset.optString("browser_download_url");
                    String raw = asset.optString("digest", "");
                    if (raw.startsWith("sha256:")) digest = raw.substring("sha256:".length()).toLowerCase(java.util.Locale.ROOT);
                } else if (ASSET_SHA256.equals(name)) {
                    sha256Url = asset.optString("browser_download_url");
                }
            }
            if (apkUrl == null || (digest == null && sha256Url == null)) continue;
            if (!(DOWNLOAD_BASE + tag + "/" + ASSET_NAME).equals(apkUrl)) continue;
            best = new Release(version, tag, digest, sha256Url);
            bestCode = code;
        }
        return best;
    }

    // --- Проверка APK ---

    private static final class ApkRejected extends IOException {
        final String code;
        ApkRejected(String code) { super(code); this.code = code; }
    }

    private void verifyApk(File file, Release expected) throws IOException {
        PackageManager manager = context.getPackageManager();
        int flags = PackageManager.GET_SIGNATURES;
        if (Build.VERSION.SDK_INT >= 28) flags |= PackageManager.GET_SIGNING_CERTIFICATES;
        PackageInfo candidate;
        try {
            candidate = manager.getPackageArchiveInfo(file.getAbsolutePath(), flags);
        } catch (RuntimeException e) {
            throw new ApkRejected("signature");
        }
        if (candidate == null || candidate.signatures == null || candidate.signatures.length == 0) {
            throw new ApkRejected("signature");
        }
        if (!PACKAGE.equals(candidate.packageName)) throw new ApkRejected("package");
        long code = Build.VERSION.SDK_INT >= 28 ? candidate.getLongVersionCode() : candidate.versionCode;
        if (code != PushInstallPolicy.versionCode(expected.version)) throw new ApkRejected("version");
        X509Certificate pinned;
        try (InputStream stream = context.getResources()
                .openRawResource(R.raw.wynd_push_cert)) {
            pinned = (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(stream);
        } catch (Exception e) {
            throw new ApkRejected("signature");
        }
        byte[] expectedCert;
        try {
            expectedCert = pinned.getEncoded();
        } catch (java.security.cert.CertificateEncodingException e) {
            throw new ApkRejected("signature");
        }
        boolean signed = false;
        for (Signature signature : candidate.signatures) {
            if (java.util.Arrays.equals(expectedCert, signature.toByteArray())) {
                signed = true;
                break;
            }
        }
        if (!signed) throw new ApkRejected("signature");
        if (Build.VERSION.SDK_INT >= 24 && candidate.applicationInfo != null
                && candidate.applicationInfo.minSdkVersion > Build.VERSION.SDK_INT) {
            throw new ApkRejected("android");
        }
    }

    private int installedVersionCode() {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(PACKAGE, 0);
            return Build.VERSION.SDK_INT >= 28 ? (int) info.getLongVersionCode() : info.versionCode;
        } catch (PackageManager.NameNotFoundException e) {
            return -1;
        }
    }

    private String installedVersionName() {
        try {
            return context.getPackageManager().getPackageInfo(PACKAGE, 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "";
        }
    }

    // --- Сеть и файлы ---

    private interface Progress {
        void update(long done, long total);
    }

    private String text(String url, int limit) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        transfer(url, out, limit, null);
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private void streamDownload(String url, File file, long limit, Progress progress) throws IOException {
        try (OutputStream out = new FileOutputStream(file)) {
            transfer(url, out, limit, progress);
        } catch (IOException e) {
            if (file.exists() && !file.delete()) file.deleteOnExit();
            throw e;
        }
    }

    private void transfer(String address, OutputStream out, long limit, Progress progress) throws IOException {
        URL url = new URL(address);
        for (int redirects = 0; redirects <= 5; redirects++) {
            if (!"https".equals(url.getProtocol())) throw new IOException("HTTPS required");
            String host = url.getHost();
            if (!"api.github.com".equals(host) && !"github.com".equals(host)
                    && !"objects.githubusercontent.com".equals(host)
                    && !"release-assets.githubusercontent.com".equals(host)) {
                throw new IOException("Untrusted host");
            }
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(30000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept", "application/vnd.github+json");
            connection.setRequestProperty("User-Agent", "Wynd-Android");
            try {
                int status = connection.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String location = connection.getHeaderField("Location");
                    if (location == null) throw new IOException("Missing redirect target");
                    url = new URL(url, location);
                    connection.disconnect();
                    continue;
                }
                if (status != 200) throw new IOException("HTTP " + status);
                // getContentLength() есть на всех API; files >2 ГБ сюда не
                // попадают (лимит 200 МБ), поэтому int достаточно.
                long length = connection.getContentLength();
                if (length > limit) throw new IOException("Response too large");
                try (InputStream input = connection.getInputStream()) {
                    byte[] buffer = new byte[32768];
                    long count = 0;
                    int read;
                    while ((read = input.read(buffer)) != -1) {
                        count += read;
                        if (count > limit) throw new IOException("Response too large");
                        out.write(buffer, 0, read);
                        if (progress != null) progress.update(count, length);
                    }
                }
                return;
            } finally {
                connection.disconnect();
            }
        }
        throw new IOException("Too many redirects");
    }

    private static String sha256(File file) throws IOException {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream input = new FileInputStream(file)) {
                byte[] buffer = new byte[32768];
                int read;
                while ((read = input.read(buffer)) != -1) digest.update(buffer, 0, read);
            }
            StringBuilder out = new StringBuilder();
            for (byte b : digest.digest()) {
                out.append(Character.forDigit((b >>> 4) & 15, 16));
                out.append(Character.forDigit(b & 15, 16));
            }
            return out.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new AssertionError(e);
        }
    }

    /** Один рабочий поток без зависимости от java.util.concurrent в свободных методах. */
    private static final class ExecutorServiceHolder {
        private final java.util.concurrent.ExecutorService executor =
                java.util.concurrent.Executors.newSingleThreadExecutor();

        void submit(Runnable task) {
            executor.submit(task);
        }
    }
}
