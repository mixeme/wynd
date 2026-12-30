package mixeme.wynd;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/**
 * Хранилище нативных задач заливки архива (C253). Индекс лежит в private-каталоге
 * и пишется атомарно (tmp + rename): перезапуск процесса или остановка воркера
 * не теряют ни готовых blobId, ни сессий uploads на сервере.
 */
final class ReviveArchiveQueue {
    interface Listener {
        void changed();
    }

    private static final long DONE_KEEP_MS = 24L * 60 * 60 * 1000;
    private static final long UPDATED_AT_KEY_THRESHOLD = 1024 * 1024;
    private static ReviveArchiveQueue instance;

    private final File root;
    private final File indexFile;
    private final List<ReviveArchiveSender.Record> records = new ArrayList<>();
    private Listener listener;

    private ReviveArchiveQueue(Context context) {
        root = new File(context.getFilesDir(), "revive-archive");
        if (!root.isDirectory()) {
            //noinspection ResultOfMethodCallIgnored
            root.mkdirs();
        }
        indexFile = new File(root, "index.json");
        load();
    }

    static synchronized ReviveArchiveQueue get(Context context) {
        if (instance == null) instance = new ReviveArchiveQueue(context.getApplicationContext());
        return instance;
    }

    synchronized void setListener(Listener l) {
        listener = l;
    }

    synchronized void clearListener(Listener l) {
        if (listener == l) listener = null;
    }

    private void notifyChanged() {
        Listener l;
        synchronized (this) {
            l = listener;
        }
        if (l != null) l.changed();
    }

    synchronized ReviveArchiveSender.Record enqueue(JSONObject request, String archiveUri)
            throws Exception {
        String serverTaskId = request.getString("server_task_id");
        if (!serverTaskId.matches("[A-Za-z0-9_-]{1,128}")) throw new IllegalArgumentException("task id");
        JSONArray list = request.getJSONArray("blobs");
        if (list.length() > 500_000) throw new IllegalArgumentException("too many blobs");

        pruneLocked();
        ReviveArchiveSender.Record target = findLocked(serverTaskId);
        List<ReviveArchiveSender.Blob> fresh = new ArrayList<>(list.length());
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.getJSONObject(i);
            ReviveArchiveSender.Blob b = new ReviveArchiveSender.Blob();
            b.id = o.getString("id");
            b.sha256 = o.getString("sha256");
            b.size = Math.max(0, o.getLong("size"));
            b.mime = o.optString("mime", "application/octet-stream");
            b.filename = o.optString("filename", "");
            b.entry = o.optString("entry", "");
            fresh.add(b);
        }

        if (target != null && "done".equals(target.state)) return target;
        if (target != null) {
            // Повторное постановление (например, новый токен или продолжение после
            // паузы) не теряет уже известные сессии и готовые blobId тех же файлов.
            for (ReviveArchiveSender.Blob b : fresh) {
                for (ReviveArchiveSender.Blob old : target.blobs) {
                    if (b.id.equals(old.id) && b.sha256.equals(old.sha256)) {
                        b.sessionId = old.sessionId;
                        b.blobId = old.blobId;
                        b.offset = old.offset;
                        break;
                    }
                }
            }
            target.blobs = fresh;
            target.token = request.optString("token", target.token);
            if (archiveUri != null && !archiveUri.isEmpty()) target.archiveUri = archiveUri;
            target.sendInvites = request.optBoolean("send_invites", target.sendInvites);
            target.newMemberJson = request.optJSONObject("new_member") != null
                    ? request.optJSONObject("new_member").toString() : target.newMemberJson;
            target.state = "uploading";
            target.error = "";
            target.totalBytes = sumBytes(target.blobs);
        } else {
            target = new ReviveArchiveSender.Record();
            target.serverTaskId = serverTaskId;
            target.origin = request.getString("origin");
            target.token = request.getString("token");
            target.archiveUri = archiveUri == null ? "" : archiveUri;
            target.sendInvites = request.optBoolean("send_invites", false);
            target.newMemberJson = request.optJSONObject("new_member") != null
                    ? request.optJSONObject("new_member").toString() : null;
            target.blobs = fresh;
            target.totalBytes = sumBytes(fresh);
            target.state = "uploading";
            records.add(target);
        }
        saveLocked();
        notifyChanged();
        return target;
    }

    synchronized List<ReviveArchiveSender.Record> uploadable() {
        pruneLocked();
        List<ReviveArchiveSender.Record> out = new ArrayList<>();
        for (ReviveArchiveSender.Record r : records) {
            if ("uploading".equals(r.state) || "retry".equals(r.state)
                    || "starting".equals(r.state)) {
                out.add(r);
            }
        }
        return out;
    }

    synchronized void setState(ReviveArchiveSender.Record record, String state, String error) {
        ReviveArchiveSender.Record current = findLocked(record.serverTaskId);
        if (current == null) return;
        current.state = state;
        current.error = error == null ? "" : error;
        try {
            saveLocked();
        } catch (IOException ignored) {
            // Память уже обновлена; воркер повторит при следующей записи.
        }
        if ("done".equals(state) || "failed".equals(state)) {
            deleteWorkFiles(current);
            try {
                File marker = new File(dir(current), "done-at");
                //noinspection ResultOfMethodCallIgnored
                marker.createNewFile();
            } catch (IOException ignored) {
                // Маркер только для отложенной уборки индекса.
            }
        }
        notifyChanged();
    }

    synchronized void persistBlobs(ReviveArchiveSender.Record record) throws IOException {
        saveLocked();
        notifyChanged();
    }

    synchronized void touchProgress() {
        notifyChanged();
    }

    synchronized JSONArray statusJson(String origin) throws org.json.JSONException {
        pruneLocked();
        JSONArray out = new JSONArray();
        for (ReviveArchiveSender.Record r : records) {
            if (!origin.equals(r.origin)) continue;
            out.put(new JSONObject()
                    .put("server_task_id", r.serverTaskId)
                    .put("state", r.state)
                    .put("uploaded_bytes", r.uploadedBytes())
                    .put("total_bytes", r.totalBytes)
                    .put("error", r.error));
        }
        return out;
    }

    synchronized boolean isUriReferenced(String uri) {
        if (uri == null || uri.isEmpty()) return false;
        for (ReviveArchiveSender.Record r : records) {
            if (uri.equals(r.archiveUri) && !"done".equals(r.state) && !"failed".equals(r.state)) {
                return true;
            }
        }
        return false;
    }

    File dir(ReviveArchiveSender.Record record) {
        File dir = new File(root, hashName(record.serverTaskId));
        if (!dir.isDirectory()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    File archiveFile(ReviveArchiveSender.Record record) {
        return new File(dir(record), "archive.wynd");
    }

    private void deleteWorkFiles(ReviveArchiveSender.Record record) {
        File dir = new File(root, hashName(record.serverTaskId));
        File archive = new File(dir, "archive.wynd");
        if (archive.exists()) {
            //noinspection ResultOfMethodCallIgnored
            archive.delete();
        }
        File[] leftovers = dir.listFiles();
        if (leftovers != null) {
            for (File f : leftovers) {
                // Оставляем в каталоге только служебные временные файлы; все их стираем.
                if (f.isFile() && (f.getName().endsWith(".part")
                        || f.getName().endsWith(".tmp") || f.getName().equals("start.json"))) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        }
    }

    private void pruneLocked() {
        long cutoff = System.currentTimeMillis() - DONE_KEEP_MS;
        boolean removed = false;
        for (Iterator<ReviveArchiveSender.Record> it = records.iterator(); it.hasNext(); ) {
            ReviveArchiveSender.Record r = it.next();
            if (!"done".equals(r.state) && !"failed".equals(r.state)) continue;
            File marker = new File(dir(r), "done-at");
            long since = marker.exists() ? marker.lastModified() : 0;
            if (since == 0 || since < cutoff) {
                deleteWorkFiles(r);
                it.remove();
                removed = true;
            }
        }
        if (removed) {
            try {
                saveLocked();
            } catch (IOException ignored) {
                // Не страшно: повторим при следующем сохранении.
            }
        }
    }

    private ReviveArchiveSender.Record findLocked(String serverTaskId) {
        for (ReviveArchiveSender.Record r : records) {
            if (r.serverTaskId.equals(serverTaskId)) return r;
        }
        return null;
    }

    private static long sumBytes(List<ReviveArchiveSender.Blob> blobs) {
        long sum = 0;
        for (ReviveArchiveSender.Blob b : blobs) sum += b.size;
        return sum;
    }

    private void load() {
        synchronized (this) {
            if (!indexFile.isFile()) return;
            try (FileInputStream in = new FileInputStream(indexFile)) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[65536];
                int read;
                while ((read = in.read(chunk)) != -1) {
                    buf.write(chunk, 0, read);
                    if (buf.size() > 32 * 1024 * 1024) return;
                }
                JSONObject root = new JSONObject(new String(buf.toByteArray(), StandardCharsets.UTF_8));
                JSONArray list = root.optJSONArray("records");
                if (list == null) return;
                for (int i = 0; i < list.length(); i++) {
                    records.add(ReviveArchiveSender.Record.fromJson(list.getJSONObject(i)));
                }
            } catch (Exception error) {
                records.clear();
            }
        }
    }

    private void saveLocked() throws IOException {
        byte[] bytes;
        try {
            JSONArray list = new JSONArray();
            for (ReviveArchiveSender.Record r : records) list.put(r.toJson());
            bytes = new JSONObject()
                    .put("version", 1)
                    .put("records", list).toString().getBytes(StandardCharsets.UTF_8);
        } catch (Exception error) {
            throw new IOException("index json", error);
        }
        if (bytes.length > UPDATED_AT_KEY_THRESHOLD * 32) throw new IOException("index too big");
        File tmp = new File(root, "index.json.tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(bytes);
            out.getFD().sync();
        }
        if (!tmp.renameTo(indexFile)) {
            // На случаи файловых систем, не заменяющих цель: повтор через удаление.
            if (indexFile.exists() && indexFile.delete()) {
                if (!tmp.renameTo(indexFile)) throw new IOException("rename index failed");
            } else {
                throw new IOException("rename index failed");
            }
        }
    }

    private static String hashName(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] raw = digest.digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (int i = 0; i < 12; i++) hex.append(String.format("%02x", raw[i]));
            return hex.toString();
        } catch (Exception error) {
            return Integer.toHexString(value.hashCode());
        }
    }
}
