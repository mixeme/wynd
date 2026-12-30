package mixeme.wynd;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class ArchiveStoreTest {
    @Test
    public void recognizesWyndArchivesByExtensionOrMime() {
        assertTrue(ArchiveStore.isWynd("family.wynd", "application/octet-stream"));
        assertTrue(ArchiveStore.isWynd("FAMILY.WYND", null));
        assertTrue(ArchiveStore.isWynd("archive.bin", "application/x-wynd"));
        assertFalse(ArchiveStore.isWynd("family.zip", "application/zip"));
        assertFalse(ArchiveStore.isWynd("photo.jpg", "image/jpeg"));
        assertFalse(ArchiveStore.isWynd(null, null));
    }

    @Test
    public void archiveResponseHeadersLeaveContentTypeAndLengthToWebView() {
        java.util.Map<String, String> headers = ArchiveStore.responseHeaders();
        for (String name : headers.keySet()) {
            assertFalse("Content-Type задаётся через mimeType конструктора, не заголовком",
                    name.equalsIgnoreCase("Content-Type"));
            assertFalse("Content-Length выставляет WebView по потоку, не заголовком",
                    name.equalsIgnoreCase("Content-Length"));
        }
        assertEquals("no-store", headers.get("Cache-Control"));
        assertEquals("nosniff", headers.get("X-Content-Type-Options"));
    }
}
