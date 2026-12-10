package mixeme.wynd;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.IOException;

/** Только источники интерфейса. Ни токенов, ни входов, ни очистки WebView. */
final class InterfaceCatalog {
    interface Storage {
        String read() throws IOException;
        void write(String value) throws IOException;
    }
    private static final int VERSION = 1;
    private final Storage storage;
    private final boolean debug;
    private JSONObject data;

    InterfaceCatalog(Storage storage, boolean debug, String initial) throws IOException, JSONException {
        this.storage = storage;
        this.debug = debug;
        String saved = storage.read();
        if (saved != null) {
            data = new JSONObject(saved);
            // Версия появилась, пока формат молодой (А-3, план 71): файл без
            // поля — первая версия, переписываем; неизвестную не разбираем.
            int version = data.optInt("version", 0);
            if (version != 0 && version != VERSION) {
                throw new IOException("Unknown interface catalog version");
            }
            boolean upgradeVersion = version == 0;
            if (upgradeVersion) data.put("version", VERSION);
            JSONArray servers = data.getJSONArray("servers");
            if (servers.length() > 32) throw new IOException("Invalid interface catalog");
            java.util.HashSet<String> origins = new java.util.HashSet<>();
            for (int i = 0; i < servers.length(); i++) {
                JSONObject item = servers.getJSONObject(i);
                String origin = canonical(item.getString("origin"));
                if (!origin.equals(item.getString("origin")) || !origins.add(origin)
                        || item.getString("name").length() > 512) throw new IOException("Invalid interface catalog");
            }
            String selected = data.getString("selected");
            if (!origins.contains(selected) && !(selected.isEmpty() && servers.length() == 0)) throw new IOException("Invalid selection");
            // Поле source (источник страниц) снято (план 83): клиент всегда
            // вшитый. В старых файлах поле остаётся и игнорируется; при
            // следующей записи уходит само.
            data.remove("source");
            // Файл переписываем только после успешной проверки: битый каталог
            // остаётся на диске как был, а не заменяется «исправленным».
            if (upgradeVersion) storage.write(data.toString());
        } else {
            data = new JSONObject().put("version", VERSION).put("selected", "").put("servers", new JSONArray());
            if (initial != null && !initial.trim().isEmpty()) {
                String origin = canonical(initial);
                data.put("selected", origin).getJSONArray("servers")
                        .put(new JSONObject().put("origin", origin).put("name", origin.substring(origin.indexOf("://") + 3)));
            }
            storage.write(data.toString());
        }
    }

    private String canonical(String value) {
        String url = ServerOrigin.parse(value, debug).url();
        return url.substring(0, url.length() - 1);
    }

    synchronized JSONObject snapshot() throws JSONException { return new JSONObject(data.toString()); }
    synchronized String selected() throws JSONException { return data.getString("selected"); }
    synchronized boolean contains(String origin) throws JSONException {
        return find(data.getJSONArray("servers"), canonical(origin)) >= 0;
    }
    private static int find(JSONArray servers, String origin) throws JSONException {
        for (int i = 0; i < servers.length(); i++) {
            if (servers.getJSONObject(i).getString("origin").equals(origin)) return i;
        }
        return -1;
    }
    private void commit(JSONObject next) throws IOException {
        storage.write(next.toString());
        data = next;
    }
    synchronized void add(JSONObject checked) throws IOException, JSONException {
        commit(withServer(checked));
    }
    /** Проверенный источник и выбор записываются одной атомарной операцией. */
    synchronized void choose(JSONObject checked) throws IOException, JSONException {
        JSONObject next = withServer(checked);
        commit(next.put("selected", canonical(checked.getString("origin"))));
    }
    private JSONObject withServer(JSONObject checked) throws IOException, JSONException {
        String origin = canonical(checked.getString("origin"));
        JSONObject next = snapshot();
        JSONArray servers = next.getJSONArray("servers");
        int index = find(servers, origin);
        if (index < 0 && servers.length() >= 32) throw new IOException("Interface catalog full");
        JSONObject item = new JSONObject().put("origin", origin).put("name", checked.getString("name"));
        if (index < 0) servers.put(item); else servers.put(index, item);
        return next;
    }
    /**
     * Выбор сервера из списка (план 83): он становится источником данных;
     * страницы всегда вшитые из APK. Как choose, но без добавления в список.
     */
    synchronized void select(String origin) throws IOException, JSONException {
        origin = canonical(origin);
        if (!contains(origin)) throw new IOException("Unknown interface");
        commit(snapshot().put("selected", origin));
    }

    synchronized void remove(String origin) throws IOException, JSONException {
        origin = canonical(origin);
        if (selected().equals(origin)) throw new IOException("Selected interface");
        JSONObject next = snapshot();
        JSONArray servers = next.getJSONArray("servers");
        int index = find(servers, origin);
        if (index < 0) throw new IOException("Unknown interface");
        servers.remove(index);
        commit(next);
    }
}
