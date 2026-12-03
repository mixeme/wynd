package mixeme.wynd;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.nio.file.Files;
import java.util.List;
import java.util.UUID;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class NativeQueueTest {
    static final class Memory implements NativeQueue.Storage {
        String value;

        @Override
        public String read() {
            return value;
        }

        @Override
        public void write(String next) {
            value = next;
        }
    }

    private static JSONObject post(String client) throws Exception {
        return new JSONObject()
                .put("type", "post")
                .put("origin", "https://srv.test")
                .put("circle_id", "circle1")
                .put("client_id", client)
                .put("payload", new JSONObject().put("body", "hello")
                        .put("entry_date", "2026-11-24"))
                .put("token", "token-1");
    }

    private static String client() {
        return UUID.randomUUID().toString();
    }

    @Test
    public void storesAndRestoresRecords() throws Exception {
        Memory storage = new Memory();
        NativeQueue queue = new NativeQueue(storage, true);
        String id = queue.add(post(client()));
        assertTrue(queue.hasRecords());
        assertEquals(1, queue.status().getJSONArray("records").length());

        NativeQueue restored = new NativeQueue(storage, true);
        assertEquals(1, restored.records().size());
        assertEquals(id, restored.records().get(0).id);
        assertEquals("token-1", restored.records().get(0).token);
    }

    @Test
    public void repeatedClientIdDoesNotCreateATwin() throws Exception {
        NativeQueue queue = new NativeQueue(new Memory(), true);
        JSONObject request = post(client());
        String first = queue.add(request);
        String second = queue.add(request);
        assertEquals(first, second);
        assertEquals(1, queue.records().size());
    }

    @Test
    public void sentClientIsNotAcceptedAgain() throws Exception {
        NativeQueue queue = new NativeQueue(new Memory(), true);
        JSONObject request = post(client());
        queue.add(request);
        queue.markSent(queue.records().get(0));
        try {
            queue.add(request);
            fail("duplicate after sent must be rejected");
        } catch (IllegalArgumentException expected) {
            assertEquals("duplicate", expected.getMessage());
        }
    }

    @Test
    public void cancelAndClearRemoveRecordsAndStatuses() throws Exception {
        NativeQueue queue = new NativeQueue(new Memory(), true);
        JSONObject first = post(client());
        JSONObject second = post(client());
        queue.add(first);
        queue.add(second);
        String firstClient = first.getString("client_id");
        queue.markSent(queue.records().get(0));
        queue.cancel(firstClient);
        assertEquals(1, queue.records().size());
        assertEquals(0, queue.status().getJSONArray("statuses").length());

        queue.clear("https://srv.test");
        assertFalse(queue.hasRecords());
    }

    @Test
    public void rejectsFilesAndUnsafeInput() throws Exception {
        NativeQueue queue = new NativeQueue(new Memory(), true);
        JSONObject media = post(client());
        media.getJSONObject("payload").put("media_meta",
                new org.json.JSONArray().put(new JSONObject().put("kind", "photo")));
        reject(queue, media);

        JSONObject token = post(client()).put("token", "a\nb");
        reject(queue, token);

        JSONObject badClient = post("not-a-uuid");
        reject(queue, badClient);

        JSONObject loopback = post(client()).put("origin", "http://127.0.0.1:7676");
        NativeQueue release = new NativeQueue(new Memory(), false);
        reject(release, loopback);
        new NativeQueue(new Memory(), true).add(loopback); // В debug-петле http разрешён.
    }

    @Test
    public void statusesTellThePageWhatHappened() throws Exception {
        NativeQueue queue = new NativeQueue(new Memory(), true);
        queue.add(post(client()));
        queue.markUnauthorized(queue.records().get(0));
        assertEquals("unauthorized",
                queue.status().getJSONArray("statuses").getJSONObject(0).getString("state"));

        queue.add(post(client()));
        queue.markFailed(queue.records().get(0), "invalid");
        JSONObject failed = queue.status().getJSONArray("statuses").getJSONObject(1);
        assertEquals("failed", failed.getString("state"));
        assertEquals("invalid", failed.getString("error"));
    }

    @Test
    public void commitFilesStoresPartsAndDeletesThemAfterSend() throws Exception {
        Memory storage = new Memory();
        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        NativeQueue queue = new NativeQueue(storage, base, true);
        JSONObject request = post(client());
        request.getJSONObject("payload").put("media_meta",
                new JSONArray().put(new JSONObject().put("kind", "photo")));
        NativeQueue.Part file = NativeQueue.Part.main(
                new JSONObject().put("name", "a.jpg").put("mime", "image/jpeg").put("size", 4), 0);
        String id = queue.begin();
        Files.write(queue.partFile(id, file).toPath(), new byte[]{1, 2, 3, 4});
        queue.commit(id, request, List.of(file), List.of());
        assertEquals(1, queue.records().size());
        assertEquals(id, queue.records().get(0).id);
        assertEquals(4, queue.partFile(id, file).length());

        NativeQueue restored = new NativeQueue(storage, base, true);
        assertEquals(1, restored.records().size());
        assertEquals(1, restored.records().get(0).files.size());

        queue.markSent(queue.records().get(0));
        assertTrue(queue.records().isEmpty());
        assertFalse(queue.partFile(id, file).exists());
    }

    @Test
    public void nativeCompressSettingsAndReplacement() throws Exception {
        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        Memory storage = new Memory();
        NativeQueue queue = new NativeQueue(storage, base, true);
        JSONObject request = post(client());
        request.getJSONObject("payload").put("media_meta",
                new JSONArray().put(new JSONObject()
                        .put("kind", "video")
                        .put("native_compress", new JSONObject()
                                .put("max_height", 720).put("video_bitrate_kbps", 2000))));
        NativeQueue.Part file = NativeQueue.Part.main(
                new JSONObject().put("name", "raw.mp4").put("mime", "video/mp4").put("size", 4), 0);
        String id = queue.begin();
        Files.write(queue.partFile(id, file).toPath(), new byte[]{1, 2, 3, 4});
        queue.commit(id, request, List.of(file), List.of());

        NativeQueue.Record record = queue.records().get(0);
        assertTrue(record.compress);
        assertEquals(720, record.maxHeight);
        java.io.File compressed = new java.io.File(queue.recordDir(record.id), "c0.mp4");
        Files.write(compressed.toPath(), new byte[]{9, 8, 7, 6, 5, 4, 3, 2});
        queue.markCompressed(record, file, compressed, "video.mp4", "video/mp4", 8);

        NativeQueue.Part stored = record.files.get(0);
        assertEquals("video.mp4", stored.name);
        assertEquals("video/mp4", stored.mime);
        assertEquals(8, stored.size);
        assertTrue(stored.compressed);

        NativeQueue restored = new NativeQueue(storage, base, true);
        NativeQueue.Part restoredPart = restored.records().get(0).files.get(0);
        assertEquals(8, restoredPart.size);
        assertTrue(restoredPart.compressed);
    }

    @Test
    public void nativePosterIsAddedAsAuxPart() throws Exception {
        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        NativeQueue queue = new NativeQueue(new Memory(), base, true);
        JSONObject request = post(client());
        request.getJSONObject("payload").put("media_meta",
                new JSONArray().put(new JSONObject().put("kind", "video")));
        NativeQueue.Part video = NativeQueue.Part.main(
                new JSONObject().put("name", "v.mp4").put("mime", "video/mp4").put("size", 4), 0);
        String id = queue.begin();
        Files.write(queue.partFile(id, video).toPath(), new byte[]{1, 2, 3, 4});
        queue.commit(id, request, List.of(video), List.of());
        NativeQueue.Record record = queue.records().get(0);

        java.io.File jpeg = new java.io.File(queue.recordDir(record.id), "p0.jpg");
        Files.write(jpeg.toPath(), new byte[]{(byte) 0xFF, (byte) 0xD8, 1, 2, 3});
        queue.addAuxPoster(record, 0, jpeg);

        assertEquals(1, record.aux.size());
        assertEquals("video_poster", record.aux.get(0).field);
        assertEquals(0, record.aux.get(0).mediaIndex);
        assertEquals(5, queue.partFile(record.id, record.aux.get(0)).length());
        assertFalse(jpeg.exists());
    }

    @Test
    public void auxPosterTravelsWithItsMediaIndex() throws Exception {
        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        NativeQueue queue = new NativeQueue(new Memory(), base, true);
        JSONObject request = post(client());
        request.getJSONObject("payload").put("media_meta",
                new JSONArray().put(new JSONObject().put("kind", "video")));
        NativeQueue.Part video = NativeQueue.Part.main(
                new JSONObject().put("name", "v.mp4").put("mime", "video/mp4").put("size", 4), 0);
        NativeQueue.Part poster = NativeQueue.Part.aux(
                new JSONObject().put("name", "poster.jpg").put("mime", "image/jpeg")
                        .put("size", 2).put("media_index", 0).put("field", "video_poster"), 0);
        String id = queue.begin();
        Files.write(queue.partFile(id, video).toPath(), new byte[]{1, 2, 3, 4});
        Files.write(queue.partFile(id, poster).toPath(), new byte[]{5, 6});
        queue.commit(id, request, List.of(video), List.of(poster));
        NativeQueue.Record stored = queue.records().get(0);
        assertEquals(1, stored.aux.size());
        assertEquals("video_poster", stored.aux.get(0).field);
        assertEquals(0, stored.aux.get(0).mediaIndex);
    }

    static final class FailingStorage implements NativeQueue.Storage {
        String value;
        boolean failWrites;

        @Override
        public String read() {
            return value;
        }

        @Override
        public void write(String next) throws java.io.IOException {
            if (failWrites) throw new java.io.IOException("disk");
            value = next;
        }
    }

    // Инвариант (аудит 2026-11-29, № 3): идентификатор записи возвращается
    // странице только после успешной записи индекса. При отказе хранилища
    // память откатывается, а запись остаётся в очереди страницы (IndexedDB),
    // откуда её можно передать снова.
    @Test
    public void failedSaveDoesNotConfirmTheRecord() throws Exception {
        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        FailingStorage storage = new FailingStorage();
        storage.failWrites = true;
        NativeQueue queue = new NativeQueue(storage, base, true);
        try {
            queue.add(post(client()));
            fail("без записи на диск подтверждения быть не должно");
        } catch (java.io.IOException expected) {
            // Ожидаемо.
        }
        assertFalse(queue.hasRecords());

        NativeQueue restored = new NativeQueue(storage, base, true);
        assertFalse(restored.hasRecords());

        storage.failWrites = false;
        queue.add(post(client()));
        assertEquals(1, queue.records().size());
    }

    // Ревью 02.12, № 2: отказ записи индекса не оставляет память, индекс и
    // файлы в разных состояниях. Отмена при отказе не убирает запись из
    // памяти и её каталог: после перезапуска запись всё ещё в очереди.
    @Test
    public void failedSaveRollsBackCancel() throws Exception {
        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        FailingStorage storage = new FailingStorage();
        NativeQueue queue = new NativeQueue(storage, base, true);
        JSONObject request = post(client());
        String id = queue.add(request);
        java.io.File dir = queue.recordDir(id);
        assertTrue(dir.mkdirs());
        Files.write(new java.io.File(dir, "keep.bin").toPath(), new byte[]{1});

        storage.failWrites = true;
        try {
            queue.cancel(request.getString("client_id"));
            fail("отмена без записи индекса не должна подтверждаться");
        } catch (java.io.IOException expected) {
            // Ожидаемо.
        }
        assertEquals(1, queue.records().size());
        assertEquals(id, queue.records().get(0).id);
        assertTrue(new java.io.File(dir, "keep.bin").exists());

        NativeQueue restored = new NativeQueue(storage, base, true);
        assertEquals(1, restored.records().size());
        assertEquals(id, restored.records().get(0).id);

        storage.failWrites = false;
        queue.cancel(request.getString("client_id"));
        assertFalse(queue.hasRecords());
        assertFalse(dir.exists());
        NativeQueue clean = new NativeQueue(storage, base, true);
        assertFalse(clean.hasRecords());
    }

    // Терминальный статус тоже публикуется только после записи индекса:
    // при отказе запись остаётся pending, статуса нет ни в памяти, ни на диске.
    @Test
    public void failedSaveRollsBackTerminalStatus() throws Exception {
        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        FailingStorage storage = new FailingStorage();
        NativeQueue queue = new NativeQueue(storage, base, true);
        String id = queue.add(post(client()));
        NativeQueue.Record record = queue.records().get(0);
        java.io.File dir = queue.recordDir(id);
        assertTrue(dir.mkdirs());
        Files.write(new java.io.File(dir, "keep.bin").toPath(), new byte[]{1});

        storage.failWrites = true;
        try {
            queue.markFailed(record, "invalid");
            fail("статус без записи индекса не должен подтверждаться");
        } catch (java.io.IOException expected) {
            // Ожидаемо.
        }
        assertEquals(1, queue.records().size());
        assertEquals(0, queue.status().getJSONArray("statuses").length());
        assertTrue(new java.io.File(dir, "keep.bin").exists());

        NativeQueue restored = new NativeQueue(storage, base, true);
        assertEquals(1, restored.records().size());
        assertEquals(0, restored.status().getJSONArray("statuses").length());

        storage.failWrites = false;
        assertTrue(queue.markFailed(record, "invalid"));
        assertFalse(queue.hasRecords());
        assertFalse(dir.exists());
        NativeQueue done = new NativeQueue(storage, base, true);
        assertEquals(0, done.records().size());
        JSONObject status = done.status().getJSONArray("statuses").getJSONObject(0);
        assertEquals("failed", status.getString("state"));
        assertEquals("invalid", status.getString("error"));
    }

    // Попытка и состояние файла: при отказе записи возвращаются прежние
    // значения, повтор после восстановления хранилища сохраняется как обычно.
    @Test
    public void failedSaveRollsBackRetryAndPartState() throws Exception {
        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        FailingStorage storage = new FailingStorage();
        NativeQueue queue = new NativeQueue(storage, base, true);
        JSONObject request = post(client());
        request.getJSONObject("payload").put("media_meta",
                new JSONArray().put(new JSONObject().put("kind", "video")));
        NativeQueue.Part file = NativeQueue.Part.main(
                new JSONObject().put("name", "v.mp4").put("mime", "video/mp4").put("size", 4), 0);
        String id = queue.begin();
        Files.write(queue.partFile(id, file).toPath(), new byte[]{1, 2, 3, 4});
        queue.commit(id, request, List.of(file), List.of());
        NativeQueue.Record record = queue.records().get(0);
        NativeQueue.Part part = record.files.get(0);

        storage.failWrites = true;
        try {
            queue.retry(record);
            fail("попытка без записи индекса не должна подтверждаться");
        } catch (java.io.IOException expected) {
            // Ожидаемо.
        }
        assertEquals(0, record.attempts);

        NativeQueue.Part updated = new NativeQueue.Part("v.mp4", "video/mp4", 4, 0, 0,
                null, false, "session-1", "blob-1", false);
        try {
            queue.setPart(record.id, updated);
            fail("состояние файла без записи индекса не должно подтверждаться");
        } catch (java.io.IOException expected) {
            // Ожидаемо.
        }
        assertNull(part.sessionId);
        assertNull(part.blobId);

        NativeQueue restored = new NativeQueue(storage, base, true);
        assertEquals(0, restored.records().get(0).attempts);
        String session = restored.records().get(0).files.get(0).sessionId;
        assertTrue(session == null || session.isEmpty());

        storage.failWrites = false;
        assertTrue(queue.retry(record));
        assertTrue(queue.setPart(record.id, updated));
        NativeQueue saved = new NativeQueue(storage, base, true);
        assertEquals(1, saved.records().get(0).attempts);
        assertEquals("session-1", saved.records().get(0).files.get(0).sessionId);
    }

    // Сжатие: backup оригинала живёт до записи новых метаданных. При отказе
    // возвращаются и байты, и поля part, а неописанный backup не остаётся.
    @Test
    public void failedSaveRestoresOriginalFileAfterCompression() throws Exception {
        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        FailingStorage storage = new FailingStorage();
        NativeQueue queue = new NativeQueue(storage, base, true);
        JSONObject request = post(client());
        request.getJSONObject("payload").put("media_meta",
                new JSONArray().put(new JSONObject().put("kind", "video")));
        NativeQueue.Part file = NativeQueue.Part.main(
                new JSONObject().put("name", "v.mp4").put("mime", "video/mp4").put("size", 4), 0);
        String id = queue.begin();
        Files.write(queue.partFile(id, file).toPath(), new byte[]{1, 2, 3, 4});
        queue.commit(id, request, List.of(file), List.of());
        NativeQueue.Record record = queue.records().get(0);
        NativeQueue.Part part = record.files.get(0);
        java.io.File compressed = new java.io.File(queue.recordDir(record.id), "c0.mp4");
        Files.write(compressed.toPath(), new byte[]{9, 8, 7, 6, 5, 4, 3, 2});

        storage.failWrites = true;
        try {
            queue.markCompressed(record, part, compressed, "video.mp4", "video/mp4", 8);
            fail("сжатие без записи индекса не должно подтверждаться");
        } catch (java.io.IOException expected) {
            // Ожидаемо.
        }
        assertEquals("v.mp4", part.name);
        assertEquals("video/mp4", part.mime);
        assertEquals(4, part.size);
        assertFalse(part.compressed);
        assertArrayEquals(new byte[]{1, 2, 3, 4},
                Files.readAllBytes(queue.partFile(record.id, part).toPath()));
        assertFalse(new java.io.File(queue.recordDir(record.id),
                part.fileName() + ".orig").exists());

        NativeQueue restored = new NativeQueue(storage, base, true);
        assertEquals(4, restored.records().get(0).files.get(0).size);

        storage.failWrites = false;
        Files.write(compressed.toPath(), new byte[]{9, 8, 7, 6, 5, 4, 3, 2});
        queue.markCompressed(record, part, compressed, "video.mp4", "video/mp4", 8);
        assertEquals(8, part.size);
        assertTrue(part.compressed);
        NativeQueue compacted = new NativeQueue(storage, base, true);
        assertEquals(8, compacted.records().get(0).files.get(0).size);
        assertFalse(new java.io.File(queue.recordDir(record.id),
                part.fileName() + ".orig").exists());
    }

    // Постер: при отказе записи part не остаётся в памяти, файл не висит
    // в каталоге записи; повтор после восстановления хранилища работает.
    @Test
    public void failedSaveRemovesUnkeptPoster() throws Exception {
        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        FailingStorage storage = new FailingStorage();
        NativeQueue queue = new NativeQueue(storage, base, true);
        JSONObject request = post(client());
        request.getJSONObject("payload").put("media_meta",
                new JSONArray().put(new JSONObject().put("kind", "video")));
        NativeQueue.Part video = NativeQueue.Part.main(
                new JSONObject().put("name", "v.mp4").put("mime", "video/mp4").put("size", 4), 0);
        String id = queue.begin();
        Files.write(queue.partFile(id, video).toPath(), new byte[]{1, 2, 3, 4});
        queue.commit(id, request, List.of(video), List.of());
        NativeQueue.Record record = queue.records().get(0);
        java.io.File jpeg = new java.io.File(queue.recordDir(record.id), "p0.jpg");
        Files.write(jpeg.toPath(), new byte[]{(byte) 0xFF, (byte) 0xD8, 1, 2, 3});
        NativeQueue.Part poster = new NativeQueue.Part("poster.jpg", "image/jpeg", 5, 0, 0,
                "video_poster", true, null, null, false);

        storage.failWrites = true;
        try {
            queue.addAuxPoster(record, 0, jpeg);
            fail("постер без записи индекса не должен подтверждаться");
        } catch (java.io.IOException expected) {
            // Ожидаемо.
        }
        assertEquals(0, record.aux.size());
        assertFalse(queue.partFile(record.id, poster).exists());
        NativeQueue restored = new NativeQueue(storage, base, true);
        assertEquals(0, restored.records().get(0).aux.size());

        storage.failWrites = false;
        Files.write(jpeg.toPath(), new byte[]{(byte) 0xFF, (byte) 0xD8, 1, 2, 3});
        queue.addAuxPoster(record, 0, jpeg);
        assertEquals(1, record.aux.size());
        assertTrue(queue.partFile(record.id, poster).exists());
    }

    // Выход из учётной записи — та же persisted mutation: при отказе записи
    // очередь учётной записи остаётся и в памяти, и на диске.
    @Test
    public void failedSaveRollsBackClear() throws Exception {
        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        FailingStorage storage = new FailingStorage();
        NativeQueue queue = new NativeQueue(storage, base, true);
        String id = queue.add(post(client()));

        storage.failWrites = true;
        try {
            queue.clear("https://srv.test");
            fail("очистка без записи индекса не должна подтверждаться");
        } catch (java.io.IOException expected) {
            // Ожидаемо.
        }
        assertEquals(1, queue.records().size());
        assertEquals(id, queue.records().get(0).id);
        NativeQueue restored = new NativeQueue(storage, base, true);
        assertEquals(1, restored.records().size());

        storage.failWrites = false;
        queue.clear("https://srv.test");
        assertFalse(queue.hasRecords());
    }

    // Инвариант (аудит 2026-11-29, № 3): нечитаемый или слишком большой
    // индекс не даёт считать каталоги записей осиротевшими — иначе файлы
    // удаляются до восстановления.
    @Test
    public void unknownIndexKeepsRecordFiles() throws Exception {
        for (String broken : new String[]{"{", "{\"records\":[{\"bad\":true}],\"statuses\":[]}"}) {
            java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
            java.io.File dir = new java.io.File(base, "keepme");
            assertTrue(dir.mkdirs());
            java.io.File payload = new java.io.File(dir, "c0.jpg");
            Files.write(payload.toPath(), new byte[]{1, 2, 3});

            Memory storage = new Memory();
            storage.value = broken;
            new NativeQueue(storage, base, true);

            assertTrue("файл удалён при индексе " + broken, payload.exists());
        }

        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        java.io.File dir = new java.io.File(base, "keepme");
        assertTrue(dir.mkdirs());
        java.io.File payload = new java.io.File(dir, "c0.jpg");
        Files.write(payload.toPath(), new byte[]{1, 2, 3});
        char[] fill = new char[(8 << 20) + 1];
        java.util.Arrays.fill(fill, ' ');
        Memory storage = new Memory();
        storage.value = new String(fill);
        new NativeQueue(storage, base, true);
        assertTrue("файл удалён при превышении предела", payload.exists());
    }

    // Обратная сторона: целый индекс по-прежнему убирает каталоги, которых в
    // нём нет, — иначе осиротевшие файлы копились бы вечно.
    @Test
    public void knownEmptyIndexCleansOrphanDirectories() throws Exception {
        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        java.io.File orphan = new java.io.File(base, "orphan");
        assertTrue(orphan.mkdirs());
        Files.write(new java.io.File(orphan, "old.jpg").toPath(), new byte[]{1});
        new NativeQueue(new Memory(), base, true);
        assertFalse(orphan.exists());
    }

    // Ревью 02.12, № 1: worker удерживает Record старой редакции. После
    // отмены и replacement с тем же client_id результат старой отправки не
    // должен удалять новую запись или писать ей терминальный статус.
    @Test
    public void staleCompletionDoesNotTouchReplacement() throws Exception {
        Memory storage = new Memory();
        NativeQueue queue = new NativeQueue(storage, true);
        JSONObject request = post(client());
        queue.add(request);
        NativeQueue.Record old = queue.records().get(0);
        queue.cancel(old.clientId);
        queue.add(request);
        NativeQueue.Record replacement = queue.records().get(0);
        assertNotEquals(old.id, replacement.id);

        assertFalse(queue.markSent(old));
        assertFalse(queue.markFailed(old, "invalid"));
        assertFalse(queue.markUnauthorized(old));
        assertFalse(queue.retry(old));

        assertEquals(1, queue.records().size());
        assertEquals(replacement.id, queue.records().get(0).id);
        assertEquals(0, queue.records().get(0).attempts);
        assertEquals(0, queue.status().getJSONArray("statuses").length());

        // Своё поколение завершается как прежде.
        assertTrue(queue.markSent(replacement));
        assertFalse(queue.hasRecords());
    }

    // Тот же контракт для обновлений файлов: чанк/сжатие старого worker не
    // меняют part и файлы replacement.
    @Test
    public void stalePartUpdatesDoNotTouchReplacement() throws Exception {
        java.io.File base = Files.createTempDirectory("wynd-queue").toFile();
        NativeQueue queue = new NativeQueue(new Memory(), base, true);
        JSONObject request = post(client());
        request.getJSONObject("payload").put("media_meta",
                new JSONArray().put(new JSONObject().put("kind", "video")));
        NativeQueue.Part file = NativeQueue.Part.main(
                new JSONObject().put("name", "v.mp4").put("mime", "video/mp4").put("size", 4), 0);

        String firstHandoff = queue.begin();
        Files.write(queue.partFile(firstHandoff, file).toPath(), new byte[]{1, 2, 3, 4});
        queue.commit(firstHandoff, request, List.of(file), List.of());
        NativeQueue.Record old = queue.records().get(0);

        queue.cancel(old.clientId);
        String secondHandoff = queue.begin();
        Files.write(queue.partFile(secondHandoff, file).toPath(), new byte[]{5, 6, 7, 8});
        queue.commit(secondHandoff, request, List.of(file), List.of());
        NativeQueue.Record replacement = queue.records().get(0);

        NativeQueue.Part stale = new NativeQueue.Part("v.mp4", "video/mp4", 8, 0, 0,
                null, false, "session-old", "blob-old", false);
        assertFalse(queue.setPart(old.id, stale));
        assertNull(replacement.files.get(0).sessionId);
        assertNull(replacement.files.get(0).blobId);

        java.io.File compressed = new java.io.File(queue.recordDir(old.id), "c0.mp4");
        queue.markCompressed(old, file, compressed, "video.mp4", "video/mp4", 8);
        assertEquals(4, replacement.files.get(0).size);
        assertFalse(replacement.files.get(0).compressed);
        assertFalse(compressed.exists());
    }

    private static void reject(NativeQueue queue, JSONObject request) throws Exception {
        try {
            queue.add(request);
            fail("request must be rejected");
        } catch (Exception expected) {
            // Ожидаемо: запись не проходит проверку.
        }
    }
}
