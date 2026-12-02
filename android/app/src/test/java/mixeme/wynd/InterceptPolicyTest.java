package mixeme.wynd;

import org.junit.Test;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class InterceptPolicyTest {
    private static ServerOrigin server() {
        return ServerOrigin.parse("https://wynd2.mixfed.ru", false);
    }

    /** C202: документ сброса воркера — data:, и 403 на него ломал возврат во вшитый клиент. */
    @Test public void workerResetDataDocumentIsNotBlocked() {
        assertFalse(InterceptPolicy.blocked(server(),
                "data:text/html;charset=utf-8;base64,PHNjcmlwdD5sb2NhdGlvbi5yZXBsYWNlKC9cLyk8L3NjcmlwdD4=", true));
    }

    @Test public void sameOriginIsAlwaysAllowed() {
        assertFalse(InterceptPolicy.blocked(server(), "https://wynd2.mixfed.ru/", true));
        assertFalse(InterceptPolicy.blocked(server(), "https://wynd2.mixfed.ru/api/v1/sync", false));
        assertFalse(InterceptPolicy.blocked(server(), "https://wynd2.mixfed.ru:443/_app/start.js", false));
    }

    @Test public void foreignHttpsIsBlockedOnlyInMainFrame() {
        assertTrue(InterceptPolicy.blocked(server(), "https://example.org/", true));
        assertFalse(InterceptPolicy.blocked(server(), "https://example.org/photo.jpg", false));
    }

    @Test public void foreignCleartextIsBlockedInAnyFrame() {
        assertTrue(InterceptPolicy.blocked(server(), "http://example.org/", true));
        assertTrue(InterceptPolicy.blocked(server(), "http://example.org/api", false));
    }

    @Test public void loopbackCleartextSubresourcesStayAllowed() {
        // Синхронизация входов между серверами на http-стендах идёт на loopback.
        assertFalse(InterceptPolicy.blocked(server(), "http://127.0.0.1:7696/api/v1/sync", false));
        assertFalse(InterceptPolicy.blocked(server(), "http://localhost:7696/api", false));
        assertFalse(InterceptPolicy.blocked(server(), "http://[::1]:7696/api", false));
    }

    @Test public void loopbackCleartextMainFrameKeepsOldBlock() {
        // Поведение до C202 сохранено: чужой http-фрейм в главном окне не грузим.
        assertTrue(InterceptPolicy.blocked(server(), "http://127.0.0.1:7696/", true));
    }

    @Test public void otherSchemesAreTheWebViewBusiness() {
        // Файловый и контентный доступ в WebView выключен, чужие ссылки
        // отсекает shouldOverrideUrlLoading.
        assertFalse(InterceptPolicy.blocked(server(), "about:blank", true));
        assertFalse(InterceptPolicy.blocked(server(), "file:///sdcard/secret.html", true));
        assertFalse(InterceptPolicy.blocked(server(), "content://media/1", true));
    }

    @Test public void unparsableUrlIsNotOurDecision() {
        assertFalse(InterceptPolicy.blocked(server(), "http://[broken", true));
        assertFalse(InterceptPolicy.blocked(server(), null, true));
        assertFalse(InterceptPolicy.blocked(null, "https://example.org/", true));
    }

    @Test public void loopbackHostsAreRecognised() {
        assertTrue(InterceptPolicy.isLoopbackHost("localhost"));
        assertTrue(InterceptPolicy.isLoopbackHost("127.0.0.1"));
        assertTrue(InterceptPolicy.isLoopbackHost("127.10.0.5"));
        assertTrue(InterceptPolicy.isLoopbackHost("[::1]"));
        assertFalse(InterceptPolicy.isLoopbackHost("wynd2.mixfed.ru"));
        assertFalse(InterceptPolicy.isLoopbackHost(null));
    }
}