package mixeme.wynd;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.*;

/** Встроенный канал (план 76): ядро pull без Android — курсор, разбор, показ. */
public final class BuiltinNotifyTest {
    private static final class Memory implements BuiltinNotify.Store {
        final Map<String, Long> cursors = new LinkedHashMap<>();

        public long cursor(String origin, String account) {
            return cursors.getOrDefault(origin + "|" + account, 0L);
        }

        public void putCursor(String origin, String account, long cursor) {
            cursors.put(origin + "|" + account, cursor);
        }
    }

    private static final class Recorder implements BuiltinNotify.Notifier {
        final List<String> shown = new ArrayList<>();

        public void show(String origin, String account, BuiltinNotify.Signal signal) {
            shown.add(origin + "|" + account + "|" + signal.type + "|" + signal.text());
        }
    }

    private static final class Fake implements BuiltinNotify.Transport {
        int status = 200;
        String body = "";
        boolean fail;
        String lastUrl;
        String lastToken;

        public BuiltinNotify.Reply get(String url, String token) throws IOException {
            if (fail) throw new IOException("offline");
            lastUrl = url;
            lastToken = token;
            return new BuiltinNotify.Reply(status, body);
        }
    }

    private static String journal(long... ids) throws Exception {
        JSONArray signals = new JSONArray();
        for (long id : ids) {
            JSONObject raw = new JSONObject().put("type", "post").put("circle_id", "c1");
            if (id == 2) raw.put("body", "Своя подпись");
            signals.put(new JSONObject().put("id", id).put("signal", raw));
        }
        return new JSONObject().put("signals", signals).toString();
    }

    private static BuiltinNotify.Session session() {
        return new BuiltinNotify.Session("https://a.example.org", "tok", "anya");
    }

    @Test public void pullFetchesAfterCursorAndAdvancesIt() throws Exception {
        Fake transport = new Fake();
        transport.body = journal(1, 2);
        Memory store = new Memory();
        Recorder notifier = new Recorder();

        int shown = BuiltinNotify.pull(session(), transport, store, notifier);

        assertEquals(2, shown);
        assertEquals("https://a.example.org/api/v1/notify/pending?since=0", transport.lastUrl);
        assertEquals("tok", transport.lastToken);
        // Курсор — на последний прочитанный сигнал.
        assertEquals(2L, store.cursor("https://a.example.org", "anya"));
        // По одному уведомлению на сигнал, текст из сигнала или по типу.
        assertEquals("https://a.example.org|anya|post|Новая запись в круге", notifier.shown.get(0));
        assertEquals("https://a.example.org|anya|post|Своя подпись", notifier.shown.get(1));
    }

    @Test public void pullResumesFromCursor() throws Exception {
        Fake transport = new Fake();
        transport.body = journal(3);
        Memory store = new Memory();
        store.putCursor("https://a.example.org", "anya", 2);
        Recorder notifier = new Recorder();

        BuiltinNotify.pull(session(), transport, store, notifier);

        assertEquals("https://a.example.org/api/v1/notify/pending?since=2", transport.lastUrl);
        assertEquals(3L, store.cursor("https://a.example.org", "anya"));
    }

    @Test public void cursorStaysOnNetworkFailureOrAuth() throws Exception {
        Memory store = new Memory();
        store.putCursor("https://a.example.org", "anya", 5);

        Fake offline = new Fake();
        offline.fail = true;
        assertEquals(0, BuiltinNotify.pull(session(), offline, store, new Recorder()));
        assertEquals(5L, store.cursor("https://a.example.org", "anya"));

        Fake denied = new Fake();
        denied.status = 403;
        assertEquals(0, BuiltinNotify.pull(session(), denied, store, new Recorder()));
        assertEquals(5L, store.cursor("https://a.example.org", "anya"));
    }

    @Test public void sessionsDoNotShareCursor() throws Exception {
        Fake transport = new Fake();
        transport.body = journal(7);
        Memory store = new Memory();
        store.putCursor("https://a.example.org", "anya", 9);
        BuiltinNotify.Session bob = new BuiltinNotify.Session("https://a.example.org", "t", "bob");
        Recorder notifier = new Recorder();

        BuiltinNotify.pull(bob, transport, store, notifier);

        // Курсор Боба свой: сигнал 7 показан и курсор Боба стал 7, у Ани — 9.
        assertEquals(1, notifier.shown.size());
        assertEquals(7L, store.cursor("https://a.example.org", "bob"));
        assertEquals(9L, store.cursor("https://a.example.org", "anya"));
    }

    @Test public void malformedBodyShowsNothingAndKeepsCursor() throws Exception {
        Fake transport = new Fake();
        transport.body = "{not json";
        Memory store = new Memory();
        store.putCursor("https://a.example.org", "anya", 4);
        Recorder notifier = new Recorder();

        assertEquals(0, BuiltinNotify.pull(session(), transport, store, notifier));
        assertEquals(4L, store.cursor("https://a.example.org", "anya"));
        assertTrue(notifier.shown.isEmpty());
    }

    @Test public void streamPathCarriesCursor() {
        assertEquals("/api/v1/notify/stream?since=12", BuiltinNotify.streamPath(12));
    }
}
