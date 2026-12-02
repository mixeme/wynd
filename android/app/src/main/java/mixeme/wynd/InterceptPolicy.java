package mixeme.wynd;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/**
 * C202: какие запросы WebView получает синтетический HTTP-ответ 403.
 *
 * Отвечать HTTP-ошибкой на не-сетевые схемы нельзя. Во вшитом клиенте
 * промежуточный документ сброса service worker'а приходит как
 * `data:text/html;charset=utf-8;base64,…` (его грузит `loadDataWithBaseURL`
 * в MainActivity). Синтетический 403 на такой главный фрейм WebView
 * показывает как страницу ошибки `net::ERR_HTTP_RESPONSE_CODE_FAILURE`:
 * документ не выполняется, `location.replace` не срабатывает, и возврат из
 * серверного интерфейса во вшитый остаётся на ошибке.
 *
 * Сетевые чужие адреса по-прежнему не грузятся: https — только в главном
 * фрейме, http (cleartext) — в любом, кроме loopback: на API 21–23
 * networkSecurityConfig ещё не действует, а межсерверные вызовы на
 * http-стендах идут на само устройство. Остальные схемы (`data:`, `about:`,
 * `file:`, `content:`) отдаём WebView: файловый и контентный доступ в нём
 * выключен, а переходы по чужим ссылкам отдельно отсекает
 * `shouldOverrideUrlLoading`.
 */
final class InterceptPolicy {
    /**
     * @param server    origin выбранного источника (вшитый клиент живёт на том же origin)
     * @param url       адрес запроса
     * @param mainFrame запрос за главным фреймом, а не за подресурсом
     */
    static boolean blocked(ServerOrigin server, String url, boolean mainFrame) {
        if (server == null || url == null) return false;
        String scheme = schemeOf(url);
        boolean cleartext = "http".equals(scheme);
        if (!cleartext && !"https".equals(scheme)) return false;
        if (server.contains(url)) return false;
        // Чужой cleartext — в любом фрейме, кроме loopback (само устройство).
        // Чужой https — только главный фрейм: картинки и API других хостов
        // странице не запрещены.
        if (cleartext && !isLoopbackHost(hostOf(url))) return true;
        return mainFrame;
    }

    /** Loopback — адреса самого устройства: их cleartext не утекает в сеть. */
    static boolean isLoopbackHost(String host) {
        if (host == null) return false;
        String h = host.startsWith("[") && host.endsWith("]") ? host.substring(1, host.length() - 1) : host;
        return h.equalsIgnoreCase("localhost") || h.equals("::1") || h.startsWith("127.");
    }

    private static String schemeOf(String url) {
        try {
            String scheme = new URI(url).getScheme();
            return scheme == null ? null : scheme.toLowerCase(Locale.ROOT);
        } catch (URISyntaxException e) {
            return null;
        }
    }

    private static String hostOf(String url) {
        try {
            return new URI(url).getHost();
        } catch (URISyntaxException e) {
            return null;
        }
    }

    private InterceptPolicy() {
    }
}