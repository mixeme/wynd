package mixeme.wynd;

/**
 * Чистые правила установки Wynd Push (план 76, этап B, §63).
 *
 * Вынесены из {@link PushInstallController}, чтобы проверять без Android:
 * сверку фактически установленного пакета с ожидаемым выпуском и окно
 * возврата из системного установщика. Схема версии — X*1e6 + Y*1e3 + Z,
 * как у тегов `push-vX.Y.Z` форка и у Android-приложения Wynd.
 */
final class PushInstallPolicy {
    private PushInstallPolicy() {}

    /**
     * versionCode по версии X.Y.Z. 0 — версия не наша (пустая, с суффиксом,
     * с выходом за границы схемы). В отличие от {@link UpdatePolicy#versionCode},
     * не бросает исключение: сюда попадает тег из ответа GitHub, и испорченный
     * выпуск должен просто пропускаться, а не ломать разбор списка.
     */
    static int versionCode(String version) {
        if (version == null) return 0;
        String[] parts = version.split("\\.");
        if (parts.length != 3) return 0;
        try {
            int major = Integer.parseInt(parts[0]);
            int minor = Integer.parseInt(parts[1]);
            int patch = Integer.parseInt(parts[2]);
            if (major < 0 || minor < 0 || patch < 0) return 0;
            if (minor > 999 || patch > 999) return 0;
            return major * 1_000_000 + minor * 1_000 + patch;
        } catch (NumberFormatException error) {
            return 0;
        }
    }

    /**
     * Установлен ли ожидаемый выпуск или новее.
     *
     * -1 — пакета нет; неизвестная версия выпуска (0) сверяется только по
     * наличию пакета: удалить установленный доставщик из-за непрочитанного
     * тега нельзя.
     */
    static boolean installedMatches(int installedCode, String version) {
        if (installedCode < 0) return false;
        int expected = versionCode(version);
        return expected == 0 || installedCode >= expected;
    }

    /**
     * Истекло ли окно сверки после возврата в приложение.
     *
     * `resumeAt = 0` — возврата ещё не было: человек может держать системный
     * диалог установки открытым сколько угодно, и объявлять ошибку нельзя.
     * Окно отсчитывается только от возврата, когда диалог уже закрылся.
     */
    static boolean reconcileExpired(long resumeAt, long now, long window) {
        return resumeAt > 0 && now >= resumeAt && now - resumeAt >= window;
    }
}
