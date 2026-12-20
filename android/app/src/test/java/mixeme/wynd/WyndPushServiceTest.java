package mixeme.wynd;

import org.junit.Test;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

/**
 * C221: нажатие на уведомление открывает ленту круга с фокусом на записи.
 *
 * Правило вынесено из {@link WyndPushService#route} в чистый {@code path}, чтобы
 * проверяться без Android: значения приходят из пуша, поэтому отдельно
 * проверяются пустые поля и попытки подставить лишний путь/параметры. Обсуждение
 * записи открывается тапом по карточке — сам путь в него больше не ведёт.
 */
public final class WyndPushServiceTest {

    @Test
    public void keepsPostForFocusInFeed() {
        assertEquals("circles/c1?post=p1", WyndPushService.path("c1", "p1"));
    }

    @Test
    public void opensPlainFeedWithoutPost() {
        assertEquals("circles/c1", WyndPushService.path("c1", ""));
        assertEquals("circles/c1", WyndPushService.path("c1", null));
    }

    @Test
    public void emptyCircleMeansRoot() {
        // Без круга открывается корень: запись без круга адреса не имеет.
        assertEquals("", WyndPushService.path("", "p1"));
        assertEquals("", WyndPushService.path(null, "p1"));
    }

    @Test
    public void rejectsIdentifiersThatCouldChangeTheRoute() {
        // Символы вне [A-Za-z0-9_-] не пропускаются: иначе уведомление могло бы
        // подставить «../», второй параметр или чужой сегмент пути.
        assertEquals("", WyndPushService.path("c1/../c2", "p1"));
        assertEquals("", WyndPushService.path("c1?x=1", "p1"));
        assertEquals("circles/c1", WyndPushService.path("c1", "p1/../../x"));
    }

    @Test
    public void acceptsFullAlphabetOfIdentifiers() {
        assertEquals("circles/A-b_9?post=Z-y_0", WyndPushService.path("A-b_9", "Z-y_0"));
    }

    @Test
    public void builtinInstanceParsesOriginAndAccount() {
        assertArrayEquals(new String[]{"https://srv.example", "account-a"},
                WyndPushService.builtinInstance("builtin:https://srv.example:account-a"));
        assertArrayEquals(new String[]{"https://srv.example:8443", "acc_1"},
                WyndPushService.builtinInstance("builtin:https://srv.example:8443:acc_1"));
    }

    @Test
    public void builtinInstanceRejectsMalformed() {
        assertNull(WyndPushService.builtinInstance(null));
        assertNull(WyndPushService.builtinInstance(""));
        assertNull(WyndPushService.builtinInstance("builtin:"));
        assertNull(WyndPushService.builtinInstance("builtin:https://srv.example"));
        assertNull(WyndPushService.builtinInstance("builtin:https://srv.example:"));
        assertNull(WyndPushService.builtinInstance("up:https://srv.example:account-a"));
    }
}
