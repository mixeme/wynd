package mixeme.wynd;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * §63: установка Wynd Push не должна зависать, если системный статус
 * потерялся. Здесь — чистые границы: схема версии, сверка фактически
 * установленного пакета и окно возврата из установщика.
 */
public final class PushInstallPolicyTest {
    @Test public void versionCodeFollowsPushTagScheme() {
        assertEquals(1000, PushInstallPolicy.versionCode("0.1.0"));
        assertEquals(1008, PushInstallPolicy.versionCode("0.1.8"));
        assertEquals(1_000_000, PushInstallPolicy.versionCode("1.0.0"));
        assertEquals(1_002_003, PushInstallPolicy.versionCode("1.2.3"));
    }

    @Test public void malformedVersionIsSkippedInsteadOfCrashing() {
        // Тег приходит из ответа GitHub: испорченный выпуск пропускаем,
        // а не роняем разбор списка исключением.
        String[] invalid = {
                null, "", "0.1", "0.1.8-beta", "0.1000.0", "0.1.1000",
                "a.b.c", "0.1.-1", "999999999999999999999.0.0"
        };
        for (String version : invalid) {
            assertEquals(String.valueOf(version), 0, PushInstallPolicy.versionCode(version));
        }
    }

    @Test public void installedReleaseOrNewerMatches() {
        assertTrue(PushInstallPolicy.installedMatches(1008, "0.1.8"));
        assertTrue(PushInstallPolicy.installedMatches(1009, "0.1.8"));
        assertFalse(PushInstallPolicy.installedMatches(1007, "0.1.8"));
        assertFalse(PushInstallPolicy.installedMatches(-1, "0.1.8"));
    }

    @Test public void unknownExpectedVersionChecksPresenceOnly() {
        // Выпуск не прочитан или тег испорчен: удалять установленный
        // доставщик из-за неизвестной версии нельзя, считаем по наличию.
        assertTrue(PushInstallPolicy.installedMatches(1008, null));
        assertTrue(PushInstallPolicy.installedMatches(1008, ""));
        assertTrue(PushInstallPolicy.installedMatches(0, "не-версия"));
        assertFalse(PushInstallPolicy.installedMatches(-1, null));
    }

    @Test public void noTimeoutBeforeReturningFromInstaller() {
        // resumeAt = 0 — человек ещё в системном диалоге установки.
        // Сколько бы времени ни прошло, ошибку показывать нельзя.
        assertFalse(PushInstallPolicy.reconcileExpired(0, 1_000_000, 30_000));
        assertFalse(PushInstallPolicy.reconcileExpired(0, 0, 30_000));
    }

    @Test public void timeoutCountsFromReturnAndHasExactBoundary() {
        long resumeAt = 50_000;
        long window = 30_000;
        assertFalse(PushInstallPolicy.reconcileExpired(resumeAt, resumeAt, window));
        assertFalse(PushInstallPolicy.reconcileExpired(resumeAt, resumeAt + window - 1, window));
        assertTrue(PushInstallPolicy.reconcileExpired(resumeAt, resumeAt + window, window));
        assertTrue(PushInstallPolicy.reconcileExpired(resumeAt, resumeAt + window + 1, window));
    }

    @Test public void clockGoingBackwardsDoesNotExpire() {
        // Системные часы могли переставить; окно не должно схлопнуться.
        assertFalse(PushInstallPolicy.reconcileExpired(100_000, 99_999, 30_000));
    }
}