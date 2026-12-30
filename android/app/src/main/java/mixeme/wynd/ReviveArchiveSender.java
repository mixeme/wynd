package mixeme.wynd;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Фоновая заливка архива `.wynd` для оживления на Android (C253, решение
 * владельца 30.12 11:08 — тем же путём, что фоновая загрузка видео). Чистая
 * Java без Android-классов, чтобы вся логика проверялась JVM-тестами.
 * Порядок: блобы, уже лежащие у сервера, → заливка недостающих частями с
 * возобновлением сессии → один POST /revive/tasks/{id}/start (сбор круга
 * дальше делает серверный воркер, страница не нужна).
 */
final class ReviveArchiveSender {
    static final int CHUNK_SIZE = 1024 * 1024;
    private static final int BLOBS_BATCH = 2000;

    static final class Blob {
        String id;
        String sha256;
        long size;
        String mime;
        String filename;
        String entry;
        String sessionId = "";
        String blobId = "";
        volatile long offset;

        static Blob fromJson(JSONObject o) {
            Blob b = new Blob();
            b.id = o.optString("id", "");
            b.sha256 = o.optString("sha256", "");
            b.size = Math.max(0, o.optLong("size", 0));
            b.mime = o.optString("mime", "application/octet-stream");
            b.filename = o.optString("filename", "");
            b.entry = o.optString("entry", "");
            b.sessionId = o.optString("sessionId", "");
            b.blobId = o.optString("blobId", "");
            b.offset = b.blobId.isEmpty() ? Math.min(b.size, Math.max(0, o.optLong("offset", 0))) : b.size;
            return b;
        }

        JSONObject toJson() throws org.json.JSONException {
            return new JSONObject()
                    .put("id", id)
                    .put("sha256", sha256)
                    .put("size", size)
                    .put("mime", mime)
                    .put("filename", filename)
                    .put("entry", entry)
                    .put("sessionId", sessionId)
                    .put("blobId", blobId)
                    .put("offset", blobId.isEmpty() ? offset : size);
        }
    }

    static final class Record {
        String serverTaskId;
        String origin;
        String token;
        String archiveUri;
        boolean sendInvites;
        String newMemberJson;
        long totalBytes;
        String state = "uploading";
        String error = "";
        List<Blob> blobs = new ArrayList<>();

        long uploadedBytes() {
            long sum = 0;
            for (Blob b : blobs) {
                if (b.blobId != null && !b.blobId.isEmpty()) sum += b.size;
                else sum += Math.max(0, Math.min(b.size, b.offset));
            }
            return sum;
        }

        static Record fromJson(JSONObject o) throws org.json.JSONException {
            Record r = new Record();
            r.serverTaskId = o.getString("serverTaskId");
            r.origin = o.getString("origin");
            r.token = o.optString("token", "");
            r.archiveUri = o.optString("archiveUri", "");
            r.sendInvites = o.optBoolean("sendInvites", false);
            r.newMemberJson = o.isNull("newMember") ? null : o.optString("newMember", null);
            r.totalBytes = o.optLong("totalBytes", 0);
            r.state = o.optString("state", "uploading");
            r.error = o.optString("error", "");
            JSONArray list = o.optJSONArray("blobs");
            if (list != null) {
                for (int i = 0; i < list.length(); i++) r.blobs.add(Blob.fromJson(list.getJSONObject(i)));
            }
            if (r.totalBytes <= 0) {
                long total = 0;
                for (Blob b : r.blobs) total += b.size;
                r.totalBytes = total;
            }
            return r;
        }

        JSONObject toJson() throws org.json.JSONException {
            JSONArray list = new JSONArray();
            for (Blob b : blobs) list.put(b.toJson());
            return new JSONObject()
                    .put("serverTaskId", serverTaskId)
                    .put("origin", origin)
                    .put("token", token)
                    .put("archiveUri", archiveUri)
                    .put("sendInvites", sendInvites)
                    .put("newMember", newMemberJson == null ? JSONObject.NULL : newMemberJson)
                    .put("totalBytes", totalBytes)
                    .put("state", state)
                    .put("error", error)
                    .put("blobs", list);
        }
    }

    static final class Reply {
        final int status;
        final String body;
        final long uploadOffset;

        Reply(int status, String body) {
            this(status, body, -1);
        }

        Reply(int status, String body, long uploadOffset) {
            this.status = status;
            this.body = body;
            this.uploadOffset = uploadOffset;
        }
    }

    interface Transport {
        Reply send(String method, String url, String token, String body) throws IOException;

        Reply sendFile(String url, String token, File bodyFile) throws IOException;

        Reply chunk(String url, String token, long offset, byte[] body) throws IOException;
    }

    interface Hooks {
        /** Состояние блоба (сессия или blobId) надо сохранить на диск. */
        void blobUpdated(Record record, Blob blob) throws IOException;

        /** Лёгкий прогресс в памяти для живой карточки (без записи индекса). */
        void progress(Record record);

        boolean stopped();
    }

    static final class Outcome {
        final String state;
        final String error;

        private Outcome(String state, String error) {
            this.state = state;
            this.error = error;
        }

        static Outcome done() {
            return new Outcome("done", "");
        }

        static Outcome retry() {
            return new Outcome("retry", "");
        }

        static Outcome unauthorized() {
            return new Outcome("unauthorized", "");
        }

        static Outcome failed(String error) {
            return new Outcome("failed", error);
        }
    }

    private static final class Fail extends Exception {
        final Outcome outcome;

        Fail(Outcome outcome) {
            this.outcome = outcome;
        }
    }

    static Outcome run(Record record, File zipFile, File workDir, Transport transport, Hooks hooks) {
        try {
            runChecked(record, zipFile, workDir, transport, hooks);
            return Outcome.done();
        } catch (Fail fail) {
            return fail.outcome;
        } catch (java.util.zip.ZipException error) {
            return Outcome.failed("archive_invalid");
        } catch (IOException error) {
            return Outcome.retry();
        } catch (Exception error) {
            return Outcome.failed("archive_invalid");
        }
    }

    private static void runChecked(Record record, File zipFile, File workDir,
                                  Transport transport, Hooks hooks) throws Exception {
        if (workDir != null && !workDir.isDirectory() && !workDir.mkdirs() && !workDir.isDirectory()) {
            throw new IOException("work dir");
        }
        try (ZipFile zip = new ZipFile(zipFile)) {
            fillEntries(zip, record.blobs);
            skipServerBlobs(record, transport, hooks);
            File temp = workDir == null ? null : new File(workDir, "blob.part");
            for (Blob blob : record.blobs) {
                if (hooks.stopped()) throw new Fail(Outcome.retry());
                if (!blob.blobId.isEmpty()) continue;
                if (blob.entry == null || blob.entry.isEmpty()) {
                    throw new Fail(Outcome.failed("archive_invalid"));
                }
                ZipEntry entry = zip.getEntry(blob.entry);
                if (entry == null || (entry.getSize() >= 0 && entry.getSize() != blob.size)) {
                    throw new Fail(Outcome.failed("archive_invalid"));
                }
                extract(zip, entry, temp, blob.size, hooks);
                try {
                    uploadOne(record, blob, temp, transport, hooks);
                } finally {
                    if (temp != null && temp.exists() && blob.blobId != null && !blob.blobId.isEmpty()) {
                        //noinspection ResultOfMethodCallIgnored
                        temp.delete();
                    }
                }
            }
        }
        if (hooks.stopped()) throw new Fail(Outcome.retry());
        requestStart(record, zipFile, workDir, transport);
    }

    private static void fillEntries(ZipFile zip, List<Blob> blobs) {
        List<String> media = new ArrayList<>();
        Enumeration<? extends ZipEntry> en = zip.entries();
        while (en.hasMoreElements()) {
            String name = en.nextElement().getName();
            if (name.startsWith("media/")) media.add(name);
        }
        for (Blob b : blobs) {
            if (b.id == null || b.id.isEmpty()) continue;
            if (b.entry != null && !b.entry.isEmpty() && zip.getEntry(b.entry) != null) continue;
            for (String name : media) {
                String rest = name.substring("media/".length());
                if (rest.startsWith(b.id)) {
                    b.entry = name;
                    break;
                }
            }
        }
    }

    private static void skipServerBlobs(Record record, Transport transport, Hooks hooks)
            throws Exception {
        Set<String> wanted = new HashSet<>();
        for (Blob b : record.blobs) {
            if (b.blobId.isEmpty() && !b.sha256.isEmpty()) wanted.add(b.sha256);
        }
        if (wanted.isEmpty()) return;
        List<String> all = new ArrayList<>(wanted);
        for (int from = 0; from < all.size(); from += BLOBS_BATCH) {
            JSONArray batch = new JSONArray();
            for (int i = from; i < Math.min(all.size(), from + BLOBS_BATCH); i++) batch.put(all.get(i));
            Reply reply = transport.send("POST", record.origin + "/api/v1/revive/blobs",
                    record.token, new JSONObject().put("sha256", batch).toString());
            if (reply.status < 200 || reply.status >= 300) throw new Fail(classify(reply));
            JSONObject have = new JSONObject(reply.body).optJSONObject("blobs");
            if (have == null) continue;
            for (Blob b : record.blobs) {
                if (!b.blobId.isEmpty()) continue;
                String id = have.optString(b.sha256, "");
                if (!id.isEmpty()) {
                    b.blobId = id;
                    b.sessionId = "";
                    b.offset = b.size;
                    hooks.blobUpdated(record, b);
                }
            }
        }
    }

    private static void extract(ZipFile zip, ZipEntry entry, File out, long expectedSize, Hooks hooks)
            throws Exception {
        if (out == null) throw new IOException("no temp file");
        if (out.exists() && out.length() == expectedSize) return;
        File tmp = new File(out.getPath() + ".tmp");
        long written = 0;
        try (InputStream in = zip.getInputStream(entry);
             OutputStream output = new FileOutputStream(tmp)) {
            byte[] buffer = new byte[CHUNK_SIZE];
            int read;
            while ((read = in.read(buffer)) != -1) {
                if (hooks.stopped()) {
                    //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                    throw new Fail(Outcome.retry());
                }
                output.write(buffer, 0, read);
                written += read;
                if (written > expectedSize) {
                    throw new Fail(Outcome.failed("archive_invalid"));
                }
            }
        }
        if (written != expectedSize || (tmp.length() != expectedSize)) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw new Fail(Outcome.failed("archive_invalid"));
        }
        if (out.exists() && !out.delete()) throw new IOException("cannot replace temp");
        if (!tmp.renameTo(out)) {
            copyFile(tmp, out);
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    private static void uploadOne(Record record, Blob blob, File file,
                                  Transport transport, Hooks hooks) throws Exception {
        String base = record.origin + "/api/v1/uploads/";
        boolean sessionKept = false;
        for (int attempt = 0; attempt < 4; attempt++) {
            String session = blob.sessionId;
            long offset = 0;
            if (session != null && !session.isEmpty()) {
                Reply head = transport.send("HEAD", base + session, record.token, null);
                if (head.status == 404 || head.status == 410) {
                    session = "";
                    blob.sessionId = "";
                    blob.offset = 0;
                    hooks.blobUpdated(record, blob);
                } else if (head.status == 401) {
                    throw new Fail(Outcome.unauthorized());
                } else if (head.status < 200 || head.status >= 300) {
                    throw new Fail(classify(head));
                } else {
                    offset = Math.max(0, head.uploadOffset);
                    if (offset > blob.size) throw new Fail(Outcome.failed("archive_invalid"));
                    blob.offset = offset;
                    hooks.progress(record);
                }
            }
            if (session == null || session.isEmpty()) {
                JSONObject body = new JSONObject()
                        .put("expected_size", blob.size)
                        .put("mime_type", blob.mime == null || blob.mime.isEmpty()
                                ? "application/octet-stream" : blob.mime)
                        .put("filename", blob.filename == null ? "" : blob.filename)
                        .put("revive_task_id", record.serverTaskId);
                Reply create = transport.send("POST", record.origin + "/api/v1/uploads",
                        record.token, body.toString());
                if (create.status < 200 || create.status >= 300) throw new Fail(classify(create));
                session = new JSONObject(create.body).optString("id", "");
                if (session.isEmpty()) throw new Fail(Outcome.failed("archive_invalid"));
                blob.sessionId = session;
                blob.offset = 0;
                hooks.blobUpdated(record, blob);
            }

            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            RandomAccessFile input = new RandomAccessFile(file, "r");
            boolean reset = false;
            try {
                byte[] buffer = new byte[CHUNK_SIZE];
                long hashed = 0;
                while (hashed < offset) {
                    int read = input.read(buffer, 0, (int) Math.min(buffer.length, offset - hashed));
                    if (read <= 0) throw new Fail(Outcome.failed("archive_invalid"));
                    digest.update(buffer, 0, read);
                    hashed += read;
                }
                while (offset < blob.size) {
                    if (hooks.stopped()) throw new Fail(Outcome.retry());
                    input.seek(offset);
                    int read = input.read(buffer, 0, (int) Math.min(buffer.length, blob.size - offset));
                    if (read <= 0) throw new Fail(Outcome.failed("archive_invalid"));
                    byte[] chunk = new byte[read];
                    System.arraycopy(buffer, 0, chunk, 0, read);
                    digest.update(chunk);
                    Reply reply = transport.chunk(base + session, record.token, offset, chunk);
                    if (reply.status == 404 || reply.status == 410) {
                        blob.sessionId = "";
                        blob.offset = 0;
                        hooks.blobUpdated(record, blob);
                        reset = true;
                        break;
                    }
                    if (reply.status == 401) throw new Fail(Outcome.unauthorized());
                    if (reply.status < 200 || reply.status >= 300) throw new Fail(classify(reply));
                    long received = new JSONObject(reply.body).optLong("received_bytes", -1);
                    if (received <= offset || received > blob.size) {
                        throw new Fail(Outcome.retry());
                    }
                    offset = received;
                    blob.offset = offset;
                    hooks.progress(record);
                }
            } finally {
                input.close();
            }
            if (reset) continue;

            String sha = hex(digest.digest());
            Reply complete = transport.send("POST", base + session + "/complete",
                    record.token, new JSONObject().put("sha256", sha).toString());
            if (complete.status == 404 || complete.status == 410) {
                blob.sessionId = "";
                blob.offset = 0;
                hooks.blobUpdated(record, blob);
                continue;
            }
            if (complete.status == 401) throw new Fail(Outcome.unauthorized());
            if (complete.status < 200 || complete.status >= 300) throw new Fail(classify(complete));
            String blobId = new JSONObject(complete.body).optString("id", "");
            if (blobId.isEmpty()) throw new Fail(Outcome.failed("archive_invalid"));
            blob.blobId = blobId;
            blob.sessionId = "";
            blob.offset = blob.size;
            hooks.blobUpdated(record, blob);
            sessionKept = true;
            break;
        }
        if (!sessionKept) throw new Fail(Outcome.retry());
    }

    /** Тело /start: manifest и data/*.json пишем в файл байтами из ZIP без гигантских строк в куче. */
    private static void requestStart(Record record, File zipFile, File workDir,
                                     Transport transport) throws Exception {
        File bodyFile = new File(workDir, "start.json");
        try (ZipFile zip = new ZipFile(zipFile);
             OutputStream out = new FileOutputStream(bodyFile)) {
            ZipEntry manifestEntry = zip.getEntry("manifest.json");
            if (manifestEntry == null) throw new Fail(Outcome.failed("archive_invalid"));
            String manifestText = readZipString(zip, manifestEntry);
            JSONObject manifest = new JSONObject(manifestText);
            JSONArray tableNames = manifest.getJSONArray("tables");
            StringBuilder mapJson = new StringBuilder("{");
            for (int i = 0; i < record.blobs.size(); i++) {
                Blob b = record.blobs.get(i);
                if (b.blobId == null || b.blobId.isEmpty()) throw new Fail(Outcome.retry());
                if (i > 0) mapJson.append(',');
                mapJson.append(JSONObject.quote(b.id)).append(':').append(JSONObject.quote(b.blobId));
            }
            mapJson.append('}');

            writeUtf8(out, "{\"manifest\":");
            writeUtf8(out, manifestText);
            writeUtf8(out, ",\"tables\":{");
            for (int i = 0; i < tableNames.length(); i++) {
                String name = tableNames.getString(i);
                if (name.contains("/") || name.contains("\\")) throw new Fail(Outcome.failed("archive_invalid"));
                if (i > 0) out.write(',');
                writeUtf8(out, JSONObject.quote(name));
                out.write(':');
                ZipEntry tableEntry = zip.getEntry("data/" + name + ".json");
                if (tableEntry == null) throw new Fail(Outcome.failed("archive_invalid"));
                copyZipBytes(zip, tableEntry, out);
            }
            writeUtf8(out, "},\"blob_map\":");
            writeUtf8(out, mapJson.toString());
            writeUtf8(out, ",\"send_invites\":");
            writeUtf8(out, Boolean.toString(record.sendInvites));
            if (record.newMemberJson != null && !record.newMemberJson.isEmpty()) {
                JSONObject nm = new JSONObject(record.newMemberJson);
                if (nm.optString("entry_date", "").isEmpty()) {
                    nm.put("entry_date",
                            new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date()));
                }
                writeUtf8(out, ",\"new_member\":");
                writeUtf8(out, nm.toString());
            }
            out.write('}');
            out.flush();
        }

        String url = record.origin + "/api/v1/revive/tasks/"
                + URLEncoder.encode(record.serverTaskId, "UTF-8") + "/start";
        Reply reply = transport.sendFile(url, record.token, bodyFile);
        if (reply.status >= 200 && reply.status < 300) return;
        if (reply.status == 401) throw new Fail(Outcome.unauthorized());
        if (reply.status == 408 || reply.status == 425 || reply.status == 429
                || reply.status == 507 || reply.status >= 500) {
            throw new Fail(Outcome.retry());
        }
        throw new Fail(Outcome.failed(errorCode(reply)));
    }

    private static Outcome classify(Reply reply) {
        if (reply.status == 401) return Outcome.unauthorized();
        if (reply.status == 408 || reply.status == 425 || reply.status == 429
                || reply.status == 507 || reply.status >= 500) {
            return Outcome.retry();
        }
        return Outcome.failed(errorCode(reply));
    }

    private static String errorCode(Reply reply) {
        try {
            String code = new JSONObject(reply.body).optString("error", "");
            if (!code.isEmpty() && code.length() <= 64) return code;
        } catch (Exception ignored) {
            // Не JSON — ниже HTTP-код.
        }
        return "http_" + reply.status;
    }

    private static String readZipString(ZipFile zip, ZipEntry entry) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = zip.getInputStream(entry)) {
            byte[] buffer = new byte[16384];
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
                if (out.size() > 64 * 1024 * 1024) throw new IOException("manifest too big");
            }
        }
        return out.toString(StandardCharsets.UTF_8.name());
    }

    private static void writeUtf8(OutputStream out, String text) throws IOException {
        out.write(text.getBytes(StandardCharsets.UTF_8));
    }

    private static void copyZipBytes(ZipFile zip, ZipEntry entry, OutputStream out) throws IOException {
        try (InputStream in = zip.getInputStream(entry)) {
            byte[] buffer = new byte[65536];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        }
    }

    private static void copyFile(File from, File to) throws IOException {
        try (InputStream in = new FileInputStream(from);
             OutputStream out = new FileOutputStream(to)) {
            byte[] buffer = new byte[65536];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        }
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) out.append(String.format("%02x", value));
        return out.toString();
    }

    /** HTTP для архива: ответ /revive/blobs может быть больше 128 КБ, /start стримится с диска. */
    static final class HttpTransport implements Transport {
        static final HttpTransport INSTANCE = new HttpTransport();
        private static final int CONNECT_TIMEOUT_MS = 15_000;
        private static final int READ_TIMEOUT_MS = 180_000;
        private static final int MAX_REPLY = 16 * 1024 * 1024;

        @Override
        public Reply send(String method, String url, String token, String body) throws IOException {
            HttpURLConnection connection = open(method, url, token);
            try {
                if (body != null) {
                    byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type", "application/json");
                    connection.setFixedLengthStreamingMode(bytes.length);
                    try (OutputStream output = connection.getOutputStream()) {
                        output.write(bytes);
                    }
                }
                return reply(connection);
            } finally {
                connection.disconnect();
            }
        }

        @Override
        public Reply sendFile(String url, String token, File bodyFile) throws IOException {
            HttpURLConnection connection = open("POST", url, token);
            try {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                connection.setFixedLengthStreamingMode(bodyFile.length());
                try (InputStream input = new FileInputStream(bodyFile);
                     OutputStream output = connection.getOutputStream()) {
                    byte[] buffer = new byte[65536];
                    int read;
                    while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
                }
                return reply(connection);
            } finally {
                connection.disconnect();
            }
        }

        @Override
        public Reply chunk(String url, String token, long offset, byte[] body) throws IOException {
            HttpURLConnection connection = open("PUT", url, token);
            try {
                connection.setRequestProperty("Content-Type", "application/octet-stream");
                connection.setRequestProperty("Upload-Offset", Long.toString(offset));
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(body.length);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(body);
                }
                return reply(connection);
            } finally {
                connection.disconnect();
            }
        }

        private static HttpURLConnection open(String method, String url, String token) throws IOException {
            HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setRequestMethod(method);
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("Accept", "application/json");
            return connection;
        }

        private static Reply reply(HttpURLConnection connection) throws IOException {
            int status = connection.getResponseCode();
            return new Reply(status, read(status >= 400
                    ? connection.getErrorStream() : connection.getInputStream()), offset(connection));
        }

        private static long offset(HttpURLConnection connection) {
            String value = connection.getHeaderField("Upload-Offset");
            if (value == null) return -1;
            try {
                return Long.parseLong(value.trim());
            } catch (NumberFormatException error) {
                return -1;
            }
        }

        private static String read(InputStream input) throws IOException {
            if (input == null) return "";
            try (InputStream body = input) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int total = 0;
                int read;
                while (total < MAX_REPLY && (read = body.read(buffer)) != -1) {
                    int keep = Math.min(read, MAX_REPLY - total);
                    out.write(buffer, 0, keep);
                    total += keep;
                }
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            }
        }
    }
}
