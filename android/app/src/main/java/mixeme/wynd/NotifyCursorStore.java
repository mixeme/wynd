package mixeme.wynd;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * Курсор встроенного канала по паре «сервер + учётная запись» (C126) в
 * SharedPreferences. Общий для pull (NotifyPullWorker) и FGS
 * (NotifyStreamService): один и тот же журнал, один курсор.
 */
final class NotifyCursorStore implements BuiltinNotify.Store {
    private static final String NAME = "builtin-notify";
    private final SharedPreferences preferences;

    NotifyCursorStore(Context context) {
        preferences = context.getApplicationContext().getSharedPreferences(NAME, Context.MODE_PRIVATE);
    }

    @Override
    public long cursor(String origin, String account) {
        return preferences.getLong(key(origin, account), 0L);
    }

    @Override
    public void putCursor(String origin, String account, long cursor) {
        preferences.edit().putLong(key(origin, account), cursor).apply();
    }

    private static String key(String origin, String account) {
        return origin + "|" + account;
    }
}
