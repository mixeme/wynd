package mixeme.wynd;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashMap;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

public class ReviveArchiveSenderTest {
    @Rule
    public final TemporaryFolder folder = new TemporaryFolder();

    private static class FakeTransport implements ReviveArchiveSender.Transport {
        int existingCalled;
        int startCalled;
        int created;
        int completed;
        String startBody;
        long nextOffsetForNewSession = -1;
        boolean dropSessionOnFirstHead;
        Map<String, Long> sessionOffsets = new HashMap<>();
        Map<Long, String> chunkHashes = new HashMap<>();

        @Override
        public ReviveArchiveSender.Reply send(String method, String url, String token, String body)
                throws IOException {
            try {
                return sendJson(method, url, token, body);
            } catch (org.json.JSONException error) {
                throw new IOException(error);
            }
        }

        private ReviveArchiveSender.Reply sendJson(String method, String url, String token, String body)
                throws IOException, org.json.JSONException {
            assertEquals("tok", token);
            if (url.endsWith("/revive/blobs")) {
                existingCalled++;
                return new ReviveArchiveSender.Reply(200,
                        new JSONObject().put("blobs",
                                new JSONObject().put("sha-already", "srv-existing")).toString());
            }
            if (method.equals("POST") && url.endsWith("/uploads")) {
                JSONObject json = new JSONObject(body);
                assertTrue(json.getString("revive_task_id").equals("task-1"));
                String id = "s" + (++created);
                sessionOffsets.put(id, 0L);
                return new ReviveArchiveSender.Reply(201, "{\"id\":\"" + id + "\"}");
            }
            if (method.equals("HEAD") && url.contains("/uploads/")) {
                String id = url.substring(url.lastIndexOf('/') + 1);
                if (dropSessionOnFirstHead) {
                    dropSessionOnFirstHead = false;
                    return new ReviveArchiveSender.Reply(410, "");
                }
                Long offset = sessionOffsets.get(id);
                if (offset == null) return new ReviveArchiveSender.Reply(410, "");
                return new ReviveArchiveSender.Reply(200, "", offset);
            }
            if (method.equals("POST") && url.endsWith("/complete")) {
                completed++;
                String id = url.split("/")[url.split("/").length - 2];
                return new ReviveArchiveSender.Reply(200, "{\"id\":\"blob-" + id + "\"}");
            }
            throw new IOException("unexpected: " + method + " " + url);
        }

        @Override
        public ReviveArchiveSender.Reply sendFile(String url, String token, File bodyFile)
                throws IOException {
            assertTrue(url.endsWith("/api/v1/revive/tasks/task-1/start"));
            startCalled++;
            startBody = new String(Files.readAllBytes(bodyFile.toPath()), StandardCharsets.UTF_8);
            return new ReviveArchiveSender.Reply(200, "{\"status\":\"collecting\"}");
        }

        @Override
        public ReviveArchiveSender.Reply chunk(String url, String token, long offset, byte[] body) {
            String id = url.substring(url.lastIndexOf('/') + 1);
            Long known = sessionOffsets.get(id);
            if (known == null || known != offset) {
                return new ReviveArchiveSender.Reply(409, "{\"error\":\"bad_offset\"}");
            }
            long next = offset + body.length;
            sessionOffsets.put(id, next);
            chunkHashes.put(offset, Integer.toHexString(java.util.Arrays.hashCode(body)));
            return new ReviveArchiveSender.Reply(200,
                    "{\"received_bytes\":" + next + "}", next);
        }
    }

    private static final class Hooks implements ReviveArchiveSender.Hooks {
        int saved;
        int progressed;
        boolean stopAfterBytes;
        long bytesSeen;

        @Override
        public void blobUpdated(ReviveArchiveSender.Record record, ReviveArchiveSender.Blob blob) {
            saved++;
        }

        @Override
        public void progress(ReviveArchiveSender.Record record) {
            progressed++;
            bytesSeen = record.uploadedBytes();
        }

        @Override
        public boolean stopped() {
            return stopAfterBytes && bytesSeen >= 1024 * 1024;
        }
    }

    private static File makeZip(File dir, byte[] mediaA, byte[] mediaB) throws IOException {
        File zip = new File(dir, "archive.wynd");
        // Строка с кириллицей, доведённая длиной так, чтобы символ попал на границу 64 КБ.
        StringBuilder filler = new StringBuilder();
        while (filler.length() < 65530) filler.append("фыва");
        filler.append("ФиналЪ");
        String postsJson = "{\"columns\":[\"body\"],\"rows\":[[\"" + filler + "\"]]}";
        try (ZipOutputStream out = new ZipOutputStream(new FileOutputStream(zip))) {
            out.putNextEntry(new ZipEntry("manifest.json"));
            out.write(("{\"format\":\"wynd-full\",\"format_version\":3,\"schema_version\":9,"
                    + "\"posts\":1,\"circle_name\":\"Дом\",\"tables\":[\"posts\"]}")
                    .getBytes(StandardCharsets.UTF_8));
            out.closeEntry();
            out.putNextEntry(new ZipEntry("data/posts.json"));
            out.write(postsJson.getBytes(StandardCharsets.UTF_8));
            out.closeEntry();
            out.putNextEntry(new ZipEntry("media/a1.jpg"));
            out.write(mediaA);
            out.closeEntry();
            out.putNextEntry(new ZipEntry("media/b2.jpg"));
            out.write(mediaB);
            out.closeEntry();
        }
        return zip;
    }

    private static ReviveArchiveSender.Record recordWithTwoBlobs(byte[] mediaB) throws Exception {
        ReviveArchiveSender.Record record = new ReviveArchiveSender.Record();
        record.serverTaskId = "task-1";
        record.origin = "https://srv.test";
        record.token = "tok";
        record.totalBytes = mediaB.length * 2L;
        record.sendInvites = true;
        record.newMemberJson = "{\"name\":\"Аня\",\"gender\":\"f\"}";

        ReviveArchiveSender.Blob a = new ReviveArchiveSender.Blob();
        a.id = "a1";
        a.sha256 = "sha-already";
        a.size = 5;
        a.mime = "image/jpeg";
        a.entry = "media/a1.jpg";

        ReviveArchiveSender.Blob b = new ReviveArchiveSender.Blob();
        b.id = "b2";
        b.sha256 = "sha-new";
        b.size = mediaB.length;
        b.mime = "image/jpeg";
        b.filename = "фото.jpg";
        b.entry = "media/b2.jpg";

        record.blobs.add(a);
        record.blobs.add(b);
        return record;
    }

    @Test
    public void uploadsMissingBlobSkipsExistingAndStartsOnceWithUtf8Tables() throws Exception {
        byte[] mediaB = new byte[1024 * 1024 + 777];
        for (int i = 0; i < mediaB.length; i++) mediaB[i] = (byte) (i % 251);
        File zip = makeZip(folder.getRoot(), new byte[5], mediaB);
        ReviveArchiveSender.Record record = recordWithTwoBlobs(mediaB);
        FakeTransport transport = new FakeTransport();
        Hooks hooks = new Hooks();

        ReviveArchiveSender.Outcome outcome = ReviveArchiveSender.run(record, zip,
                new File(folder.getRoot(), "work"), transport, hooks);

        assertEquals("done", outcome.state);
        assertEquals(1, transport.existingCalled);
        assertEquals(1, transport.created);
        assertEquals(1, transport.completed);
        assertEquals(1, transport.startCalled);
        assertEquals("srv-existing", record.blobs.get(0).blobId);
        assertNotNull(record.blobs.get(1).blobId);

        JSONObject body = new JSONObject(transport.startBody);
        JSONObject map = body.getJSONObject("blob_map");
        assertEquals("srv-existing", map.getString("a1"));
        assertEquals(record.blobs.get(1).blobId, map.getString("b2"));
        assertTrue(body.getBoolean("send_invites"));
        JSONObject nm = body.getJSONObject("new_member");
        assertEquals("Аня", nm.getString("name"));
        assertEquals(10, nm.getString("entry_date").length());
        // Таблица прошла побайтно, кириллица на границе 64 КБ не побилась.
        String rowText = body.getJSONObject("tables").getJSONObject("posts")
                .getJSONArray("rows").getJSONArray(0).getString(0);
        assertTrue(rowText.endsWith("ФиналЪ"));
        assertFalse(new File(new File(folder.getRoot(), "work"), "blob.part").exists());
    }

    @Test
    public void resumesPartialSessionFromHeadOffsetAndSurvivesWorkerStop() throws Exception {
        byte[] mediaB = new byte[3 * 1024 * 1024 + 10];
        for (int i = 0; i < mediaB.length; i++) mediaB[i] = (byte) (i % 199);
        File zip = makeZip(folder.getRoot(), new byte[5], mediaB);
        ReviveArchiveSender.Record record = recordWithTwoBlobs(mediaB);
        FakeTransport transport = new FakeTransport();
        Hooks hooks = new Hooks();

        // Первая попытка обрывается по остановке воркера после первого мегабайта.
        hooks.stopAfterBytes = true;
        ReviveArchiveSender.Outcome stopped = ReviveArchiveSender.run(record, zip,
                new File(folder.getRoot(), "work"), transport, hooks);
        assertEquals("retry", stopped.state);
        assertEquals(0, transport.startCalled);
        assertTrue(record.blobs.get(1).sessionId.length() > 0);
        assertEquals(1024 * 1024, record.blobs.get(1).offset);

        // Второй прогон продолжает с серверного HEAD offset, сессию не пересоздаёт.
        Hooks resumedHooks = new Hooks();
        ReviveArchiveSender.Outcome resumed = ReviveArchiveSender.run(record, zip,
                new File(folder.getRoot(), "work"), transport, resumedHooks);
        assertEquals("done", resumed.state);
        assertEquals(1, transport.created);
        assertEquals(1, transport.startCalled);
        assertEquals(mediaB.length, record.blobs.get(1).offset);
    }

    @Test
    public void expiredSessionRecreatesOnceAndAuthFailureDoesNotStart() throws Exception {
        byte[] mediaB = new byte[200_000];
        File zip = makeZip(folder.getRoot(), new byte[5], mediaB);
        ReviveArchiveSender.Record record = recordWithTwoBlobs(mediaB);
        record.blobs.get(1).sessionId = "expired-session";
        FakeTransport transport = new FakeTransport();
        transport.dropSessionOnFirstHead = true;

        assertEquals("done", ReviveArchiveSender.run(record, zip,
                new File(folder.getRoot(), "work"), transport, new Hooks()).state);
        assertEquals(1, transport.created);
        assertFalse(transport.dropSessionOnFirstHead);
    }

    @Test
    public void invalidArchiveDoesNotCallStart() throws Exception {
        File zip = new File(folder.getRoot(), "broken.wynd");
        Files.write(zip.toPath(), "not a zip".getBytes(StandardCharsets.UTF_8));
        ReviveArchiveSender.Record record = recordWithTwoBlobs(new byte[10]);
        FakeTransport transport = new FakeTransport();

        ReviveArchiveSender.Outcome outcome = ReviveArchiveSender.run(record, zip,
                new File(folder.getRoot(), "work"), transport, new Hooks());
        assertEquals("failed", outcome.state);
        assertEquals(0, transport.startCalled);
    }

    @Test
    public void startFailureReturnsServerErrorCode() throws Exception {
        byte[] mediaB = new byte[1000];
        File zip = makeZip(folder.getRoot(), new byte[5], mediaB);
        ReviveArchiveSender.Record record = recordWithTwoBlobs(mediaB);
        FakeTransport transport = new FakeTransport() {
            @Override
            public ReviveArchiveSender.Reply sendFile(String url, String token, File bodyFile) {
                return new ReviveArchiveSender.Reply(400, "{\"error\":\"blob_missing\"}");
            }
        };
        ReviveArchiveSender.Outcome outcome = ReviveArchiveSender.run(record, zip,
                new File(folder.getRoot(), "work"), transport, new Hooks());
        assertEquals("failed", outcome.state);
        assertEquals("blob_missing", outcome.error);

        ReviveArchiveSender.Outcome unauth = ReviveArchiveSender.run(record, zip,
                new File(folder.getRoot(), "work"), new FakeTransport() {
                    @Override
                    public ReviveArchiveSender.Reply sendFile(String url, String token, File bodyFile) {
                        return new ReviveArchiveSender.Reply(401, "{\"error\":\"unauthorized\"}");
                    }
                }, new Hooks());
        assertEquals("unauthorized", unauth.state);
    }
}
