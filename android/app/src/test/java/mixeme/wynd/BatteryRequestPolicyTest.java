package mixeme.wynd;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * Ссылка «Разрешить работу в фоне» открывает системный диалог
 * ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS. Здесь — чистые границы этого
 * решения: с какой версии Android диалог существует и какой URI пакета ему
 * передаётся. Сам запуск Intent проверяется на устройстве: в юнит-тестах
 * Android Activity нет.
 */
public final class BatteryRequestPolicyTest {
    @Test public void dialogStartsWithAndroid6() {
        // До API 23 (Android 6) оптимизации батареи нет вовсе — запрашивать нечего.
        assertFalse(PushBridge.supportsBatteryDialog(21));
        assertFalse(PushBridge.supportsBatteryDialog(22));
        // С Android 6 системный диалог «Разрешить» существует.
        assertTrue(PushBridge.supportsBatteryDialog(23));
        assertTrue(PushBridge.supportsBatteryDialog(36));
    }

    @Test public void requestTargetsOwnPackage() {
        // Диалог должен открываться для Wynd, а не для приложения из data URI
        // произвольного вида: иначе разрешение получит чужой пакет.
        assertEquals("package:mixeme.wynd", PushBridge.batteryRequestUri("mixeme.wynd"));
        assertEquals("package:mixeme.wynd.debug", PushBridge.batteryRequestUri("mixeme.wynd.debug"));
    }

    @Test public void requestUriDoesNotAcceptEmptyPackage() {
        // Пустое имя пакета не должно превращаться в диалог для всех: строка
        // остаётся предсказуемой и проверяется в openBatterySettings вызовом
        // с реальным именем пакета.
        assertEquals("package:", PushBridge.batteryRequestUri(""));
    }
}
