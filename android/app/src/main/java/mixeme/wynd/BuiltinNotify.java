package mixeme.wynd;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/**
 * Встроенный канал уведомлений (план 76): клиент забирает сигналы из журнала
 * сервера сам, без доставщика и push_server. Режимы:
 *
 * <ul>
 *   <li>pull — периодический опрос (WorkManager), {@link #pull};</li>
 *   <li>FGS — поток /notify/stream, {@link #streamPath}.</li>
 * </ul>
 *
 * <p>Ядро — обычный Java без Android: адрес, токен, курсор и показ приходят
 * снаружи (Transport, Store, Notifier), поэтому правило «по одному сигналу на
 * уведомление, курсор на последний прочитанный» проверяется обычным тестом.
 * Сигнал — тот же push.Signal, что у Web Push; настройки уведомлений сервер
 * проверяет при рассылке, клиент только показывает.
 */
final class BuiltinNotify {
    /** Максимум пачки за один заход — остальное заберёт следующий опрос. */
    static final int BATCH_LIMIT = 100;
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{1,128}");

    private BuiltinNotify() {}

    /** HTTP GET одного адреса: статус и тело. */
    interface Transport {
        Reply get(String url, String token) throws IOException;
    }

    static final class Reply {
        final int status;
        final String body;

        Reply(int status, String body) {
            this.status = status;
            this.body = body;
        }
    }

    /** Курсор по паре «сервер + учётная запись» (как подписка UP, C126). */
    interface Store {
        long cursor(String origin, String account);

        void putCursor(String origin, String account, long cursor);
    }

    /** Показ одного уведомления. Реализация — системный NotificationManager. */
    interface Notifier {
        void show(String origin, String account, Signal signal);
    }

    /** Разобранный сигнал журнала с его курсором. */
    static final class Signal {
        final long id;
        final String circle;
        final String post;
        final String type;
        final String title;
        final String body;

        Signal(long id, JSONObject raw) {
            this.id = id;
            this.circle = id(raw.optString("circle_id"));
            this.post = id(raw.optString("post_id"));
            this.type = id(raw.optString("type"));
            this.title = raw.optString("title", "");
            this.body = raw.optString("body", "");
        }

        /** Путь ленты: запись с фокусом (?post=), пустой post — просто лента (C221). */
        String route() {
            if (circle.isEmpty()) return "";
            return post.isEmpty() ? "circles/" + circle : "circles/" + circle + "?post=" + post;
        }

        /** Текст уведомления: от сервера или по типу, как в веб-пуше. */
        String text() {
            if (!body.isEmpty()) return body;
            return bodyFor(type);
        }
    }

    /** Одна сессия: сервер, токен, учётная запись. */
    static final class Session {
        final String origin;
        final String token;
        final String account;

        Session(String origin, String token, String account) {
            this.origin = origin;
            this.token = token;
            this.account = account;
        }
    }

    /**
     * Опрос журнала одного сервера: пачка сигналов после курсора, по одному
     * уведомлению на сигнал, курсор — на последний прочитанный. Возвращает
     * число показанных уведомлений. Сбой сети или 401/403 — не ошибка опроса:
     * сервер мог быть недоступен или вход отозван, следующий заход повторит.
     */
    static int pull(Session session, Transport transport, Store store, Notifier notifier) {
        if (session == null || session.origin.isEmpty() || session.token.isEmpty()) return 0;
        long since = store.cursor(session.origin, session.account);
        String url = session.origin + "/api/v1/notify/pending?since=" + since;
        Reply reply;
        try {
            reply = transport.get(url, session.token);
        } catch (IOException e) {
            return 0;
        }
        if (reply.status == 401 || reply.status == 403) return 0;
        if (reply.status != 200) return 0;
        return deliver(session, reply.body, store, notifier);
    }

    /**
     * Разбирает ответ журнала и показывает сигналы. Отдельно от HTTP, чтобы
     * правило «курсор на последний показанный» проверялось без сети.
     */
    static int deliver(Session session, String body, Store store, Notifier notifier) {
        int shown = 0;
        long last = store.cursor(session.origin, session.account);
        try {
            JSONObject root = new JSONObject(body);
            JSONArray signals = root.optJSONArray("signals");
            if (signals == null) return 0;
            for (int i = 0; i < signals.length() && i < BATCH_LIMIT; i++) {
                JSONObject item = signals.optJSONObject(i);
                if (item == null) continue;
                long id = item.optLong("id", 0);
                if (id <= 0) continue;
                JSONObject raw = item.optJSONObject("signal");
                if (raw == null) continue;
                Signal signal = new Signal(id, raw);
                if (signal.type.isEmpty() && signal.circle.isEmpty()) continue;
                notifier.show(session.origin, session.account, signal);
                if (id > last) last = id;
                shown++;
            }
        } catch (JSONException e) {
            return shown;
        }
        if (last > store.cursor(session.origin, session.account)) {
            store.putCursor(session.origin, session.account, last);
        }
        return shown;
    }

    /** Путь потока FGS-режима: журнал с момента курсора, затем живые кадры. */
    static String streamPath(long since) {
        return "/api/v1/notify/stream?since=" + since;
    }

    private static String id(String value) {
        return value != null && ID.matcher(value).matches() ? value : "";
    }

    // Same wording as web/static/push-sw.js and WyndPushService.
    private static String bodyFor(String type) {
        return switch (type) {
            case "post" -> "Новая запись в круге";
            case "comment" -> "Новый комментарий";
            case "reaction" -> "Новая реакция";
            case "mention" -> "Вас упомянули";
            case "invite" -> "Вас позвали в круг";
            case "event" -> "В круге изменения";
            default -> "Новое в Wynd";
        };
    }
}
