package mixeme.wynd;

import org.junit.Test;

import java.util.HashMap;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class EmbeddedAssetsTest {
    @Test public void rootAndClientRoutes() {
        assertEquals("index.html", EmbeddedAssets.assetPath("/"));
        assertEquals("index.html", EmbeddedAssets.assetPath("//"));
        assertEquals("circles/abc", EmbeddedAssets.assetPath("/circles/abc"));
        assertEquals("circles/abc", EmbeddedAssets.assetPath("/circles/abc/"));
        assertEquals("icons.svg", EmbeddedAssets.assetPath("/icons.svg"));
        assertEquals("_app/immutable/entry/start.js", EmbeddedAssets.assetPath("/_app/immutable/entry/start.js"));
    }

    @Test public void serverPathsStayOnServer() {
        assertNull(EmbeddedAssets.assetPath("/api"));
        assertNull(EmbeddedAssets.assetPath("/api/v1/instance"));
        assertNull(EmbeddedAssets.assetPath("/api/v1/sync"));
        assertNull(EmbeddedAssets.assetPath("/health"));
        assertNull(EmbeddedAssets.assetPath("/ready"));
    }

    @Test public void unsafeOrAmbiguousPathsPassToNetwork() {
        assertNull(EmbeddedAssets.assetPath(null));
        assertNull(EmbeddedAssets.assetPath("circles/abc"));
        assertNull(EmbeddedAssets.assetPath("/../secret"));
        assertNull(EmbeddedAssets.assetPath("/circles/../secret"));
        assertNull(EmbeddedAssets.assetPath("/circles//abc"));
        assertNull(EmbeddedAssets.assetPath("/circles\\abc"));
        assertNull(EmbeddedAssets.assetPath("/circles/./abc"));
    }

    @Test public void underscoreAppIsStoredWithoutUnderscore() {
        assertEquals("app/immutable/entry/start.js",
                EmbeddedAssets.storagePath("_app/immutable/entry/start.js"));
        assertEquals("icons.svg", EmbeddedAssets.storagePath("icons.svg"));
        assertEquals("_application.js", EmbeddedAssets.storagePath("_application.js"));
    }

    @Test public void onlyMainFrameExtensionlessRoutesFallBackToIndex() {
        assertTrue(EmbeddedAssets.servesIndex("circles/abc", true));
        assertTrue(EmbeddedAssets.servesIndex("settings/app", true));
        assertFalse(EmbeddedAssets.servesIndex("circles/abc", false));
        assertFalse(EmbeddedAssets.servesIndex("icons.svg", true));
        assertFalse(EmbeddedAssets.servesIndex("_app/immutable/entry/start.js", true));
        assertFalse(EmbeddedAssets.servesIndex("manifest.webmanifest", true));
    }

    @Test public void serviceWorkerHtmlNavigationAlsoFallsBackToIndex() {
        // C257: в перехватчике SW isForMainFrame()=false — маршрут узнаём по Accept: text/html.
        assertTrue(EmbeddedAssets.servesIndex("settings/app", false, true));
        assertTrue(EmbeddedAssets.servesIndex("circles/abc", false, true));
        assertFalse(EmbeddedAssets.servesIndex("settings/app", false, false));
        assertFalse(EmbeddedAssets.servesIndex("icons.svg", false, true));
        assertFalse(EmbeddedAssets.servesIndex("circles/abc/__data.json", false, true));
        assertTrue(EmbeddedAssets.servesIndex("settings/app", true, false));
    }

    @Test public void documentAcceptHeaderIsCaseInsensitiveAndStrict() {
        Map<String, String> nav = new HashMap<>();
        nav.put("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,*/*;q=0.8");
        assertTrue(EmbeddedAssets.isDocumentAccept(nav));

        Map<String, String> lower = new HashMap<>();
        lower.put("accept", "Text/HTML; charset=utf-8");
        assertTrue(EmbeddedAssets.isDocumentAccept(lower));

        Map<String, String> fetchAny = new HashMap<>();
        fetchAny.put("Accept", "*/*");
        assertFalse(EmbeddedAssets.isDocumentAccept(fetchAny));

        Map<String, String> fetchJson = new HashMap<>();
        fetchJson.put("Accept", "application/json");
        assertFalse(EmbeddedAssets.isDocumentAccept(fetchJson));

        assertFalse(EmbeddedAssets.isDocumentAccept(null));
        assertFalse(EmbeddedAssets.isDocumentAccept(new HashMap<String, String>()));
        Map<String, String> nullValue = new HashMap<>();
        nullValue.put("Accept", null);
        assertFalse(EmbeddedAssets.isDocumentAccept(nullValue));
    }

    @Test public void mimeTypesMatchTheClientBuild() {
        assertEquals("text/html", EmbeddedAssets.mime("index.html"));
        assertEquals("application/javascript", EmbeddedAssets.mime("sw.js"));
        assertEquals("application/javascript", EmbeddedAssets.mime("_app/immutable/chunk.mjs"));
        assertEquals("text/css", EmbeddedAssets.mime("_app/immutable/chunk.css"));
        assertEquals("application/manifest+json", EmbeddedAssets.mime("manifest.webmanifest"));
        assertEquals("image/svg+xml", EmbeddedAssets.mime("icons.svg"));
        assertEquals("font/woff2", EmbeddedAssets.mime("fonts/GolosText-Variable-latin.woff2"));
        assertEquals("application/octet-stream", EmbeddedAssets.mime("unknown"));
    }

    @Test public void embeddedClientServesNoopWorker() {
        // C197: вшитый клиент обязан отдавать заглушку вместо воркера с кэшем.
        assertTrue(EmbeddedAssets.isServiceWorker("service-worker.js"));
        assertFalse(EmbeddedAssets.isServiceWorker("sw.js"));
        assertFalse(EmbeddedAssets.isServiceWorker("push-sw.js"));
        assertFalse(EmbeddedAssets.NOOP_WORKER.contains("precache"));
    }

    @Test public void noopWorkerDoesNotInterceptFetchAndUnregistersItself() {
        // C257: никакого перехвата fetch и повторного fetch(e.request) в воркере —
        // браузер должен идти в WebViewClient напрямую. Сам воркер при активации
        // чистит старые кэши и отменяет свою регистрацию (снимает прежний воркер).
        assertFalse(EmbeddedAssets.NOOP_WORKER.contains("addEventListener('fetch'"));
        assertFalse(EmbeddedAssets.NOOP_WORKER.contains("respondWith"));
        assertTrue(EmbeddedAssets.NOOP_WORKER.contains("self.skipWaiting()"));
        assertTrue(EmbeddedAssets.NOOP_WORKER.contains("caches.delete("));
        assertTrue(EmbeddedAssets.NOOP_WORKER.contains("self.registration.unregister()"));
    }

    @Test public void cacheRulesFollowTheServerSpa() {
        assertEquals("no-cache", EmbeddedAssets.cacheControl("index.html"));
        assertEquals("no-cache", EmbeddedAssets.cacheControl("sw.js"));
        assertEquals("no-cache", EmbeddedAssets.cacheControl("workbox-2fbc6a65.js"));
        assertEquals("no-cache", EmbeddedAssets.cacheControl("manifest.webmanifest"));
        assertEquals("public, max-age=31536000, immutable",
                EmbeddedAssets.cacheControl("_app/immutable/entry/start.js"));
        assertEquals("no-cache", EmbeddedAssets.cacheControl("_app/entry.js"));
        assertEquals("public, max-age=3600", EmbeddedAssets.cacheControl("icons.svg"));
    }
}
