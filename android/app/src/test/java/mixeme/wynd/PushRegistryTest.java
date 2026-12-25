package mixeme.wynd;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.*;

/**
 * C126: подписка принадлежит паре «сервер + учётная запись». Смена источника
 * интерфейса и выход с одного сервера не трогают уведомления остальных.
 */
public final class PushRegistryTest {
    private static final String VAPID = "A".repeat(87);

    private static final class Memory implements PushRegistry.Store {
        final Map<String, Object> values = new HashMap<>();

        public String string(String key, String fallback) {
            Object value = values.get(key);
            return value instanceof String ? (String) value : fallback;
        }

        public boolean bool(String key, boolean fallback) {
            Object value = values.get(key);
            return value instanceof Boolean ? (Boolean) value : fallback;
        }

        public int integer(String key, int fallback) {
            Object value = values.get(key);
            return value instanceof Integer ? (Integer) value : fallback;
        }

        public boolean contains(String key) { return values.containsKey(key); }
        public void putString(String key, String value) {
            if (value == null) values.remove(key);
            else values.put(key, value);
        }
        public void putBoolean(String key, boolean value) { values.put(key, value); }
        public void putInt(String key, int value) { values.put(key, value); }
        public void remove(String key) { values.remove(key); }
        public Set<String> keys() { return new HashSet<>(values.keySet()); }
    }

    private static final class FakeConnector implements PushRegistry.Connector {
        boolean allowed = true;
        final Set<String> installed = new HashSet<>(Collections.singleton("ntfy"));
        String saved = "ntfy";
        /** Выбранный разово доставщик; null — постоянного выбора нет. */
        String ack = "ntfy";
        final List<String> registered = new ArrayList<>();
        final List<String> unregistered = new ArrayList<>();
        final List<String> cancelled = new ArrayList<>();

        public boolean allowed() { return allowed; }
        public boolean installed(String distributor) { return installed.contains(distributor); }
        public String savedDistributor() { return saved; }
        public String ackDistributor() { return ack; }
        public void saveDistributor(String distributor) { saved = distributor; }
        public void register(String instance, String vapid) { registered.add(instance); }
        public void unregister(String instance) { unregistered.add(instance); }
        public void cancel(String instance) { cancelled.add(instance); }
    }

    private static void subscribe(PushRegistry registry, String instance, String origin,
            String account, String endpoint) throws Exception {
        JSONObject registration = registry.ensure(instance, origin, account, VAPID);
        assertNotNull("после ensure должна быть строка регистрации", registration);
        assertTrue("новый адрес доставки принимается", registry.update(instance, endpoint, "p256dh", "auth"));
    }

    @Test public void changingInterfaceKeepsNotificationsAndOtherAccounts() throws Exception {
        Memory store = new Memory();
        FakeConnector connector = new FakeConnector();
        PushRegistry registry = new PushRegistry(store, connector);
        registry.selectInterface("https://a.example/");
        registry.setEnabled(true);

        String a = registry.instance("https://a.example/", "account-a");
        String b = registry.instance("https://b.example/", "account-b");
        assertNotEquals("ключи разных серверов различаются", a, b);
        subscribe(registry, a, "https://a.example/", "account-a", "https://push.example/a");
        subscribe(registry, b, "https://b.example/", "account-b", "https://push.example/b");
        assertEquals("подписки создаются на обоих серверах", 2, connector.registered.size());

        registry.selectInterface("https://b.example/");

        assertTrue("смена источника не выключает уведомления", registry.enabled());
        assertTrue(registry.hasDistributor());
        assertNotNull("подписка A сохраняется", registry.get(a));
        assertNotNull("подписка Б сохраняется", registry.get(b));
        assertTrue("при смене источника ничего не снимается", connector.unregistered.isEmpty());
        assertTrue(connector.cancelled.isEmpty());
        assertEquals("https://b.example/", registry.source());

        // Коннектор мог забыть доставщика после выхода последнего входа:
        // следующая синхронизация возвращает его, тогл не гаснет.
        connector.saved = null;
        assertNotNull(registry.ensure(b, "https://b.example/", "account-b", VAPID));
        assertEquals("ntfy", connector.savedDistributor());

        registry.setEnabled(false);
        registry.selectInterface("https://a.example/");
        assertFalse("выключенное остаётся выключенным", registry.enabled());
    }

    @Test public void logoutRemovesOnlyItsRegistration() throws Exception {
        Memory store = new Memory();
        FakeConnector connector = new FakeConnector();
        PushRegistry registry = new PushRegistry(store, connector);
        registry.selectInterface("https://a2.example/");
        registry.setEnabled(true);

        String a = registry.instance("https://a2.example/", "account-a");
        String b = registry.instance("https://b2.example/", "account-b");
        subscribe(registry, a, "https://a2.example/", "account-a", "https://push.example/a2");
        subscribe(registry, b, "https://b2.example/", "account-b", "https://push.example/b2");

        registry.remove(a);

        assertNull("выход с A снимает только A", registry.get(a));
        assertNotNull("подписка Б остаётся", registry.get(b));
        assertTrue("уведомления на телефоне остаются включёнными", registry.enabled());
        assertTrue(registry.hasDistributor());
        assertEquals(Collections.singletonList(a), connector.unregistered);
        assertEquals(Collections.singletonList(a), connector.cancelled);
    }

    @Test public void serverConfirmationRetriesRegistrationImmediately() throws Exception {
        PushRegistry.retryRequested();
        Memory store = new Memory();
        FakeConnector connector = new FakeConnector();
        PushRegistry registry = new PushRegistry(store, connector);
        registry.selectInterface("https://a4.example/");
        registry.setEnabled(true);

        String instance = registry.instance("https://a4.example/", "account-a");
        assertNotNull(registry.ensure(instance, "https://a4.example/", "account-a", VAPID));
        assertEquals("первая синхронизация регистрирует подписку", 1, connector.registered.size());

        assertNotNull(registry.ensure(instance, "https://a4.example/", "account-a", VAPID));
        assertEquals("до истечения паузы повторный register не шлётся", 1, connector.registered.size());

        // Экран подтверждения доставщика вернулся: сервер мог смениться,
        // поэтому регистрация повторяется сразу, без 30-секундной паузы.
        PushRegistry.retryRequested();
        assertNotNull(registry.ensure(instance, "https://a4.example/", "account-a", VAPID));
        assertEquals("после подтверждения сервера register повторяется сразу", 2,
                connector.registered.size());
        PushRegistry.retryRequested();
    }

    @Test public void legacyRegistrationsAreReplacedOnceAndDeviceStaysOn() {
        Memory store = new Memory();
        FakeConnector connector = new FakeConnector();
        store.putString("interface", "https://a3.example/");
        store.putBoolean("enabled", true);
        store.putString("distributor", "ntfy");
        store.putString("registration:legacy-one", "{\"vapid\":\"x\",\"published\":\"https://push.example/old\"}");
        store.putString("registration:legacy-two", "{}");
        connector.saved = null;

        PushRegistry registry = new PushRegistry(store, connector);

        assertFalse(store.contains("registration:legacy-one"));
        assertFalse(store.contains("registration:legacy-two"));
        assertEquals(new HashSet<>(Arrays.asList("legacy-one", "legacy-two")),
                new HashSet<>(connector.unregistered));
        assertEquals("доставщик возвращается коннектору", "ntfy", connector.savedDistributor());
        assertTrue("устройство остаётся включённым", registry.enabled());
        assertTrue(registry.hasDistributor());
        assertEquals(PushRegistry.VERSION_CURRENT, store.integer(PushRegistry.VERSION, 0));

        connector.unregistered.clear();
        new PushRegistry(store, connector);
        assertTrue("миграция выполняется один раз", connector.unregistered.isEmpty());
    }

    /**
     * Смена push_server у одного входа: подписка снимается только у него,
     * регистрация повторяется сразу, у соседнего входа подписка цела.
     * Прежний published остаётся — клиент снимет старый адрес на сервере.
     */
    @Test public void changedServerMovesOnlyThatInstance() throws Exception {
        PushRegistry.retryRequested();
        Memory store = new Memory();
        FakeConnector connector = new FakeConnector();
        PushRegistry registry = new PushRegistry(store, connector);
        registry.selectInterface("https://a5.example/");
        registry.setEnabled(true);

        String a = registry.instance("https://a5.example/", "account-a");
        String b = registry.instance("https://a5.example/", "account-b");
        subscribe(registry, a, "https://a5.example/", "account-a", "https://push.example/a");
        subscribe(registry, b, "https://a5.example/", "account-b", "https://push.example/b");
        registry.published(a, "https://push.example/a");
        assertEquals(2, connector.registered.size());

        JSONObject moved = registry.ensure(a, "https://a5.example/", "account-a", VAPID,
                "https://push2.example");

        assertNotNull(moved);
        assertNull("подписка A снята до перерегистрации", moved.optJSONObject("subscription"));
        assertEquals("перерегистрация A сразу, без 30-секундной паузы", 3,
                connector.registered.size());
        assertEquals("последняя перерегистрация — A", a,
                connector.registered.get(connector.registered.size() - 1));
        assertEquals("прежний опубликованный адрес остаётся для чистки на сервере",
                "https://push.example/a", registry.get(a).optString("published"));
        assertNotNull("подписка Б не тронута", registry.get(b).optJSONObject("subscription"));
        assertEquals("Б не перерегистрируется", 3, connector.registered.size());
        assertTrue("ничего не снимается с доставщика", connector.unregistered.isEmpty());

        assertTrue(registry.update(a, "https://push2.example/a", "p256dh", "auth"));
        assertEquals("https://push2.example/a",
                registry.get(a).optJSONObject("subscription").optString("endpoint"));
        PushRegistry.retryRequested();
    }

    /**
     * Тот же адрес и старый мост без поля server не должны дёргать регистрацию:
     * иначе каждая синхронизация снимала бы рабочую подписку.
     */
    @Test public void sameOrUnknownServerKeepsTheSubscription() throws Exception {
        PushRegistry.retryRequested();
        Memory store = new Memory();
        FakeConnector connector = new FakeConnector();
        PushRegistry registry = new PushRegistry(store, connector);
        registry.selectInterface("https://a6.example/");
        registry.setEnabled(true);

        String a = registry.instance("https://a6.example/", "account-a");
        subscribe(registry, a, "https://a6.example/", "account-a", "https://push.example/a");

        JSONObject same = registry.ensure(a, "https://a6.example/", "account-a", VAPID,
                "https://push.example");
        assertNotNull("сервер тот же — подписка на месте", same.optJSONObject("subscription"));
        assertEquals("без перерегистрации", 1, connector.registered.size());

        // Старый доставщик без bind и старый мост без server приходят сюда
        // как null — поведение прежнее.
        JSONObject legacy = registry.ensure(a, "https://a6.example/", "account-a", VAPID, null);
        assertNotNull("старый путь подписку не снимает", legacy.optJSONObject("subscription"));
        assertEquals("старый путь не перерегистрирует", 1, connector.registered.size());
        PushRegistry.retryRequested();
    }

    /**
     * Разовый выбор доставщика (без «Больше не спрашивать») оставляет
     * savedDistributor пустым, но ackDistributor знает выбранного. Первое
     * включение должно запомнить его и зарегистрировать, а не откатиться
     * (C215, живой прогон 07.12: выбор release-доставщика был разовым).
     */
    @Test public void firstEnableRemembersAcknowledgedDistributor() throws Exception {
        PushRegistry.retryRequested();
        Memory store = new Memory();
        FakeConnector connector = new FakeConnector();
        connector.saved = null;
        PushRegistry registry = new PushRegistry(store, connector);
        registry.selectInterface("https://a7.example/");
        registry.setEnabled(true);

        assertTrue("включение состоялось", registry.enabled());
        assertTrue("доставщик известен по ack", registry.hasDistributor());
        String a = registry.instance("https://a7.example/", "account-a");
        registry.ensure(a, "https://a7.example/", "account-a", VAPID);
        assertEquals("регистрация ушла выбранному доставщику", 1, connector.registered.size());
        PushRegistry.retryRequested();
    }

    @Test public void enableWithoutAnyDistributorDoesNotGuess() throws Exception {
        Memory store = new Memory();
        FakeConnector connector = new FakeConnector();
        connector.saved = null;
        connector.ack = null;
        PushRegistry registry = new PushRegistry(store, connector);
        registry.setEnabled(true);

        assertTrue("включение не падает без доставщика", registry.enabled());
        assertFalse("угадывать доставщика нельзя", registry.hasDistributor());
        // Без доставщика регистрация не создаётся: ensure возвращает null,
        // а к доставщику не уходит ни одного запроса.
        assertNull(registry.ensure("a8", "https://a8.example/", "account-a", VAPID));
        assertTrue("регистрация не отправляется наугад", connector.registered.isEmpty());
    }

    @Test public void endpointBelongsToServerOnlyOnPathBoundary() {
        assertTrue(PushRegistry.endpointOnServer(
                "https://push.example.net/upabc", "https://push.example.net"));
        assertTrue(PushRegistry.endpointOnServer(
                "https://push.example.net/upabc", "https://push.example.net/"));
        assertFalse("чужой хост с тем же началом не считается своим",
                PushRegistry.endpointOnServer(
                        "https://push.example.net.evil/upabc", "https://push.example.net"));
        assertFalse(PushRegistry.endpointOnServer(
                "http://push.example.net/upabc", "https://push.example.net"));
        assertFalse(PushRegistry.endpointOnServer("", "https://push.example.net"));
        assertFalse(PushRegistry.endpointOnServer(null, "https://push.example.net"));
    }

    @Test public void mappingMigrationKeepsSubscriptionAndRegistersOnlyNamedInstance() throws Exception {
        PushRegistry.retryRequested();
        Memory store = new Memory();
        FakeConnector connector = new FakeConnector();
        PushRegistry registry = new PushRegistry(store, connector);
        registry.setEnabled(true);
        String a = registry.instance("https://a.example/", "a");
        String b = registry.instance("https://b.example/", "b");
        subscribe(registry, a, "https://a.example/", "a", "https://push.example/a");
        subscribe(registry, b, "https://b.example/", "b", "https://push.example/b");
        JSONObject migration = registry.ensure(a, "https://a.example/", "a", VAPID, null, true);
        assertNotNull(migration.optJSONObject("subscription"));
        assertEquals(Arrays.asList(a, b, a), connector.registered);
        assertNotNull(registry.get(b).optJSONObject("subscription"));
        assertTrue(connector.unregistered.isEmpty());
        PushRegistry.retryRequested();
    }

}
