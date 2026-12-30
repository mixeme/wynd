package mixeme.wynd;

import android.app.Activity;
import android.net.Uri;
import android.webkit.WebView;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Мост выбранного `.wynd` (план 50, 5.4 и C253): только главный фрейм выбранного
 * origin. Помимо чтения файла ставит нативную фоновую заливку архива через
 * WorkManager (`revive_enqueue`) и отдаёт её живой статус (`revive_status`).
 */
final class ArchiveBridge {
    // Список блобов большого архива в JSON моста: до 16 МБ текста сообщения.
    private static final int MAX_RAW = 16 * 1024 * 1024;
    private static final long EVENT_INTERVAL_MS = 400;

    private final Activity activity;
    private final WebView web;
    private final ServerOrigin origin;
    private final ReviveArchiveQueue reviveQueue;
    private final ReviveArchiveQueue.Listener uploadListener = this::uploadChanged;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Runnable dispatchUploadEvent = this::emitUploadEvent;
    private long lastEventAt;
    private boolean trailingScheduled;
    private boolean destroyed;

    static ArchiveBridge attach(Activity activity, WebView web, ServerOrigin origin) {
        ArchiveBridge bridge = new ArchiveBridge(activity, web, origin);
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return bridge;
        WebViewCompat.addWebMessageListener(web, "__wyndArchive",
                Collections.singleton(origin.url().substring(0, origin.url().length() - 1)),
                bridge::onMessage);
        return bridge;
    }

    private ArchiveBridge(Activity activity, WebView web, ServerOrigin origin) {
        this.activity = activity;
        this.web = web;
        this.origin = origin;
        this.reviveQueue = ReviveArchiveQueue.get(activity);
        reviveQueue.setListener(uploadListener);
    }

    private void onMessage(WebView view, WebMessageCompat message, Uri source, boolean mainFrame,
                           JavaScriptReplyProxy reply) {
        if (destroyed || !mainFrame || !origin.contains(source.toString())
                || !origin.contains(web.getUrl())
                || message.getType() != WebMessageCompat.TYPE_STRING) return;
        String raw = message.getData();
        if (raw == null || raw.length() > MAX_RAW) return;
        worker.execute(() -> handle(raw, reply));
    }

    private void handle(String raw, JavaScriptReplyProxy reply) {
        int id = 0;
        try {
            JSONObject request = new JSONObject(raw);
            id = request.getInt("id");
            if (id <= 0) return;
            String operation = request.getString("op");
            JSONObject response = new JSONObject().put("id", id);
            switch (operation) {
                case "status":
                    response.put("archive", ArchiveStore.status(activity, origin));
                    break;
                case "open":
                    response.put("archive", ArchiveStore.open(activity, origin));
                    break;
                case "forget":
                    ArchiveStore.forget(activity);
                    response.put("ok", true);
                    break;
                case "revive_caps":
                    response.put("backgroundUpload", true);
                    break;
                case "revive_enqueue":
                    enqueueRevive(request);
                    response.put("ok", true);
                    break;
                case "revive_status":
                    response.put("tasks", reviveQueue.statusJson(bareOrigin()));
                    break;
                default:
                    throw new Reject("unknown");
            }
            final String answer = response.toString();
            final int replyId = id;
            activity.runOnUiThread(() -> post(reply, answer, replyId));
        } catch (Exception error) {
            final int replyId = id;
            final String code = error instanceof Reject ? ((Reject) error).code : "invalid";
            try {
                final String answer = new JSONObject().put("id", replyId)
                        .put("error", code).toString();
                activity.runOnUiThread(() -> post(reply, answer, replyId));
            } catch (Exception ignored) {
                // Страница получит тайм-аут.
            }
        }
    }

    private void enqueueRevive(JSONObject request) throws Exception {
        String token = request.optString("token", "");
        if (token.isEmpty()) throw new Reject("token");
        String archiveUri = ArchiveStore.uriString(activity, origin);
        if (archiveUri.isEmpty()) throw new Reject("archive_unavailable");
        // Origin записи и HTTP-запросов воркера — всегда доверенный origin моста
        // (на своём сервере страница держит origin пустой строкой) без хвостового /.
        request.put("origin", bareOrigin());
        reviveQueue.enqueue(request, archiveUri);
        ReviveArchiveWorker.schedule(activity);
    }

    private String bareOrigin() {
        String s = origin.url();
        return s.endsWith("/") ? s.substring(0, s.length() - 1) : s;
    }

    private void uploadChanged() {
        if (destroyed) return;
        web.post(() -> {
            if (destroyed) return;
            long now = System.currentTimeMillis();
            long wait = EVENT_INTERVAL_MS - (now - lastEventAt);
            if (wait <= 0) {
                lastEventAt = now;
                emitUploadEvent();
            } else if (!trailingScheduled) {
                trailingScheduled = true;
                web.postDelayed(dispatchUploadEvent, wait);
            }
        });
    }

    private void emitUploadEvent() {
        trailingScheduled = false;
        if (destroyed || activity.isFinishing() || activity.isDestroyed()) return;
        if (!origin.contains(web.getUrl())) return;
        web.evaluateJavascript("window.dispatchEvent(new Event('wynd:revive-upload'))", null);
    }

    private static final class Reject extends Exception {
        final String code;

        Reject(String code) {
            this.code = code;
        }
    }

    private void post(JavaScriptReplyProxy reply, String answer, int id) {
        if (destroyed || id <= 0 || activity.isFinishing() || activity.isDestroyed()) return;
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        try {
            reply.postMessage(answer);
        } catch (RuntimeException ignored) {
            // Страница могла уйти.
        }
    }

    void destroy() {
        destroyed = true;
        reviveQueue.clearListener(uploadListener);
        web.removeCallbacks(dispatchUploadEvent);
        worker.shutdownNow();
    }
}
