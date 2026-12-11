package mixeme.wynd;
import org.junit.Test;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.assertFalse;

/** Чистая граница сторожа залипшего флага включения PushBridge. */
public final class PushEnableBusyPolicyTest {
    @Test public void notExpiredWhenFresh() {
        assertFalse(PushBridge.enableBusyExpired(10_000L, 0L, 90_000L));
    }
    @Test public void expiredAtThreshold() {
        assertTrue(PushBridge.enableBusyExpired(90_000L, 0L, 90_000L));
    }
    @Test public void expiredPastThreshold() {
        assertTrue(PushBridge.enableBusyExpired(100_000L, 0L, 90_000L));
    }
}
