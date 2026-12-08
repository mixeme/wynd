package mixeme.wynd;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;

/** Редакция F-Droid: установка Wynd Push из приложения недоступна —
 *  REQUEST_INSTALL_PACKAGES снят манифестом flavor, обновления только из
 *  магазина. API обязан совпадать с
 *  {@code src/standard/java/mixeme/wynd/PushInstallController.java}:
 *  общий PushBridge, MainActivity и InstallResultReceiver используют класс
 *  без флейворных веток, и расхождение сигнатур ломает сборку одной из
 *  редакций на компиляции. */
final class PushInstallController {
    private static PushInstallController instance;

    static synchronized PushInstallController get(Context context) {
        if (instance == null) instance = new PushInstallController();
        return instance;
    }

    private PushInstallController() { }

    /** Постоянное состояние «не установлен, установки нет»: блок настроек
     *  показывает запасной путь со ссылкой на выпуски GitHub. */
    synchronized JSONObject status() throws JSONException {
        return new JSONObject().put("protocol", 1)
                .put("state", "idle").put("error", "")
                .put("version", "")
                .put("available", false)
                .put("installed", false)
                .put("installedVersion", "")
                .put("permission", false)
                .put("done", 0L).put("total", 0L);
    }

    void start() { }

    /** Объявление IOException повторяет сигнатуру standard-редакции: её
     *  ловит общий PushBridge, и без throws компилятор считает catch лишним. */
    synchronized void apply(Activity activity) throws IOException { }

    synchronized void resume(Activity activity) { }

    synchronized void pause(Activity activity) { }

    synchronized void installationResult(int sessionId, int status, Intent next) { }
}
