package mixeme.wynd;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

import androidx.webkit.ServiceWorkerClientCompat;
import androidx.webkit.ServiceWorkerControllerCompat;
import androidx.webkit.WebViewFeature;

import java.io.ByteArrayInputStream;
import java.util.Collections;

/** Выбранный источник открывается напрямую, без прокси; данные WebView остаются у своих origin. */
public final class MainActivity extends Activity implements MediaChromeClient.InputClock {
    private static final String TAG = "WyndAndroid";
    private static final long COLD_RETRY_DELAY_MS = 250;
    private static final long EMBEDDED_RESET_TIMEOUT_MS = 15_000;
    private volatile long lastInputAt;

    /** Когда человек последний раз касался экрана или нажимал клавишу (C186). */
    @Override public long lastInputAt() {
        return lastInputAt;
    }

    @Override public boolean dispatchTouchEvent(android.view.MotionEvent event) {
        if (event.getActionMasked() == android.view.MotionEvent.ACTION_DOWN)
            lastInputAt = android.os.SystemClock.elapsedRealtime();
        return super.dispatchTouchEvent(event);
    }

    @Override public boolean dispatchKeyEvent(android.view.KeyEvent event) {
        if (event.getAction() == android.view.KeyEvent.ACTION_DOWN)
            lastInputAt = android.os.SystemClock.elapsedRealtime();
        return super.dispatchKeyEvent(event);
    }

    private enum ColdLoad { FIRST, WAITING, ISSUED, STARTED, FINISHED }

    private WebView webView;
    private volatile ServerOrigin server;
    private volatile EmbeddedAssets embedded;
    /** C197: запросы самого service worker тоже обслуживаем из APK. */
    private volatile boolean swClientInstalled;
    private NativeQueueBridge queueBridge;
    private ArchiveBridge archiveBridge;
    private MediaChromeClient media;
    private FileExports exports;
    private OriginalPhotos originals;
    private IncomingShares shares;
    private PushBridge push;
    private InterfaceBridge interfaces;
    private SecretsBridge secrets;
    private ShareBridge sharing;
    private StartupBridge startup;
    private InterfaceCatalog catalog;
    private String failedUrl;
    private boolean localStartup, resumed;
    private boolean backPending;
    private boolean embeddedReset;
    /**
     * Страховка от пустого холодного старта. Маркер `.app` в DOM появляется,
     * когда Svelte-страница клиента уже смонтирована; пустой документ (index
     * без выполненных скриптов), зависший `restoreState` и мёртвый рендерер
     * без `onRenderProcessGone` этого маркера не дают. Тогда страница
     * пересобирается, а при повторе показывается локальный экран недоступности.
     */
    private int pageCheckGeneration;
    private boolean pageCheckPassed;
    private boolean pageCheckRecovered;
    private static final long PAGE_CHECK_DELAY_MS = 20_000;
    private static final long PAGE_CHECK_FORCED_MS = 50_000;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        try {
            catalog = InterfaceBridge.open(this);
        } catch (Exception e) {
            Log.e(TAG, "Cannot read interface catalog", e);
            finish();
            return;
        }
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);
        }
        try {
            String selected = catalog.selected();
            if (selected.isEmpty() || state != null && state.getBoolean("local_startup")) {
                showStartup(!selected.isEmpty() && state != null && state.getBoolean("startup_unavailable")
                        ? ServerOrigin.parse(selected, BuildConfig.DEBUG).url() : null);
            }
            else showInterface(ServerOrigin.parse(selected, BuildConfig.DEBUG).url(), state, true);
        } catch (Exception e) { Log.e(TAG, "Cannot open interface", e); finish(); }
    }

    private void createPage(ServerOrigin origin, boolean local, String coldUrl) {
        destroyPage();
        server = origin;
        localStartup = local;
        backPending = false;
        // Вшитый клиент (план 50; план 83 — единственный): страницы всегда
        // отдаются из APK, серверного режима больше нет. Сервер — источник
        // данных, как на телефоне в браузере.
        embedded = !local && BuildConfig.EMBEDDED_UI
                ? EmbeddedAssets.fromAssets(getAssets(), server)
                : null;
        embeddedReset = embedded != null && embeddedNeedsReset();
        if (embedded != null) Log.i(TAG, "embedded ui: interface from APK");
        // C197: запросы самого service worker тоже обслуживаем из APK.
        // Ставим клиент один раз на процесс; он читает актуальные embedded/server
        // через volatile-поле и не ломается при пересоздании Activity.
        if (!swClientInstalled && WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE)) {
            try {
                ServiceWorkerControllerCompat.getInstance().setServiceWorkerClient(new ServiceWorkerClientCompat() {
                    @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                        EmbeddedAssets e = embedded;
                        ServerOrigin s = server;
                        if (e == null || s == null) return null;
                        if (!s.contains(request.getUrl().toString())) return null;
                        // null — обычный сетевой ответ; вшитый клиент отдаёт файл из APK
                        // (в том числе безопасную заглушку вместо service worker).
                        // C257: в SW isForMainFrame() бывает false, поэтому HTML-маршруты
                        // внутри intercept узнаются также по заголовку Accept.
                        return e.intercept(request);
                    }
                });
                swClientInstalled = true;
            } catch (RuntimeException e) {
                Log.w(TAG, "Cannot install SW client", e);
            }
        }
        webView = new WebView(this);
        media = new MediaChromeClient(this, webView, server, this);
        webView.setWebChromeClient(media);
        configureWebView(coldUrl);
        if (!local) {
            originals = new OriginalPhotos(this, webView, server, media);
            media.originalPhotos(originals);
            exports = new FileExports(this, webView, server);
            shares = new IncomingShares(this, webView, server);
            push = new PushBridge(this, webView, server);
            interfaces = new InterfaceBridge(this, webView, server, catalog);
            secrets = SecretsBridge.attach(this, webView, server);
            sharing = ShareBridge.attach(this, webView, server);
            // Фоновая очередь (план 50, этап 5.1): записи без вложений уходят
            // и после закрытия окна. Прогон — WorkManager, страница не нужна.
            queueBridge = NativeQueueBridge.attach(this, webView, server);
            archiveBridge = ArchiveBridge.attach(this, webView, server);
            NativeQueueWorker.schedule(this);
            ReviveArchiveWorker.resume(this);
        } else startup = new StartupBridge(this, webView, catalog, failedUrl);
        AndroidBridge.attach(this, webView, server);
        SystemBarsFrame bars = new SystemBarsFrame(this, webView);
        setContentView(bars);
        AppearanceBridge.attach(this, webView, server, bars);
        if (resumed) resumePage();
        ++pageCheckGeneration;
    }

    /** Запускает проверку отрисовки интерфейса после открытия/восстановления. */
    private void watchInterface() {
        final int generation = ++pageCheckGeneration;
        pageCheckPassed = false;
        pageCheckRecovered = false;
        scheduleCheck(generation);
    }

    private void scheduleCheck(int generation) {
        WebView view = webView;
        if (view == null) return;
        view.postDelayed(() -> checkInterface(generation), PAGE_CHECK_DELAY_MS);
        view.postDelayed(() -> forceInterfaceCheck(generation), PAGE_CHECK_FORCED_MS);
    }

    private void checkInterface(int generation) {
        WebView view = webView;
        ServerOrigin origin = server;
        if (generation != pageCheckGeneration || view == null || origin == null || localStartup
                || isFinishing() || isDestroyed()) return;
        view.evaluateJavascript("!!document.querySelector('.app')", result -> {
            if (generation != pageCheckGeneration || view != webView || view == null
                    || isFinishing() || isDestroyed()) return;
            if ("true".equals(result)) {
                pageCheckPassed = true;
                return;
            }
            Log.w(TAG, "interface page did not render, result=" + result);
            if (!pageCheckRecovered) {
                pageCheckRecovered = true;
                recoverPage(origin.url(), true);
                final int fresh = ++pageCheckGeneration;
                pageCheckPassed = false;
                WebView rebuilt = webView;
                if (rebuilt != null) rebuilt.postDelayed(() -> checkInterface(fresh), PAGE_CHECK_DELAY_MS);
                if (rebuilt != null) rebuilt.postDelayed(() -> forceInterfaceCheck(fresh), PAGE_CHECK_FORCED_MS);
                return;
            }
            unavailable(view, origin.url());
        });
    }

    /** Рендерер может не ответить evaluateJavascript вовсе: fallback по таймауту. */
    private void forceInterfaceCheck(int generation) {
        if (generation != pageCheckGeneration || pageCheckPassed || isFinishing() || isDestroyed()) return;
        WebView view = webView;
        ServerOrigin origin = server;
        if (view == null || origin == null || localStartup) return;
        Log.w(TAG, "interface check timed out");
        if (!pageCheckRecovered) {
            pageCheckRecovered = true;
            recoverPage(origin.url(), true);
            final int fresh = ++pageCheckGeneration;
            pageCheckPassed = false;
            WebView rebuilt = webView;
            if (rebuilt != null) rebuilt.postDelayed(() -> checkInterface(fresh), PAGE_CHECK_DELAY_MS);
            if (rebuilt != null) rebuilt.postDelayed(() -> forceInterfaceCheck(fresh), PAGE_CHECK_FORCED_MS);
        } else {
            unavailable(view, origin.url());
        }
    }

    private void showInterface(String url, Bundle state, boolean cold) {
        ServerOrigin origin = ServerOrigin.parse(java.net.URI.create(url).resolve("/").toString(), BuildConfig.DEBUG);
        String pushPath = WyndPushService.route(this, getIntent(), origin.url());
        if (pushPath != null) {
            url = origin.url() + pushPath;
            state = null;
        }
        failedUrl = null;
        createPage(origin, false, cold && state == null && url.startsWith("https://") ? url : null);
        if (state == null) receiveShare(getIntent());
        // C197: снимаем service worker и кэши прежней сборки после загрузки
        // страницы с настоящим origin. До этого старый воркер может отдавать
        // старые файлы, но очистка сделана только там, где navigator.serviceWorker
        // и caches доступны (data: документ их не имеет). Пометки сбрасываются
        // в onPageFinished после успешной очистки.
        if (state == null || !server.url().equals(state.getString("interface_origin"))
                || webView.restoreState(state) == null || !server.contains(webView.getUrl())) {
            webView.loadUrl(url);
        }
        watchInterface();
    }

    void openStartupTarget(String url) { showInterface(url, null, false); }

    void showStartup(String unavailable) {
        failedUrl = unavailable;
        createPage(ServerOrigin.parse(StartupAssets.ORIGIN, false), true, null);
        webView.loadUrl(StartupAssets.URL);
    }

    private void unavailable(WebView failed, String url) {
        if (failed != webView || localStartup || isFinishing() || isDestroyed()) return;
        String retry;
        try { retry = StartupTarget.parse(url, BuildConfig.DEBUG).url(); }
        catch (IllegalArgumentException error) { retry = server.url(); }
        showStartup(retry);
    }

    boolean interfaceSwitchBlocked() {
        return media != null && media.busy() || exports != null && exports.busy()
                || IncomingShares.pendingForInterface(this);
    }

    void restartInterface() {
        // Новый WebView получает все origin-bound мосты заново; прежний теряет доступ.
        if (webView != null) webView.stopLoading();
        recreate();
    }

    /**
     * Новый WebView и все мосты после гибели рендерера (C159). Прежний экран
     * нельзя использовать; адрес остаётся тем же — страница перезагрузится,
     * сессия, очередь и кэш принадлежат профилю WebView и не теряются.
     */
    private void recoverPage(String url, boolean resetEmbedded) {
        ServerOrigin origin = server;
        boolean local = localStartup;
        if (origin == null) {
            leaveApp();
            return;
        }
        destroyPage();
        try {
            createPage(origin, local, null);
        } catch (RuntimeException e) {
            Log.e(TAG, "Cannot recover the interface", e);
            finish();
            return;
        }
        if (webView == null) return;
        // Пустой документ может быть следствием уцелевшего воркера даже
        // после отметки об обновлении APK. При восстановлении повторяем сброс.
        if (resetEmbedded && embedded != null) embeddedReset = true;
        webView.loadUrl(local ? StartupAssets.URL : origin.contains(url) ? url : origin.url());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (WyndPushService.isOpen(intent)) {
            if (!localStartup && webView != null) {
                String path = WyndPushService.route(this, intent, server.url());
                if (path != null) webView.loadUrl(server.url() + path);
            }
            return;
        }
        receiveShare(intent);
    }

    private void receiveShare(Intent intent) {
        if (shares == null) {
            // Входящее «Поделиться» на локальном старте ждёт выбора сервера.
            // Проверки содержимого и URI выполнит IncomingShares после перехода.
            setIntent(intent);
            return;
        }
        shares.accept(intent);
        // Не держать входящий payload как Intent текущего окна после обработки.
        setIntent(new Intent(Intent.ACTION_MAIN).setClass(this, MainActivity.class));
    }

    @SuppressLint("SetJavaScriptEnabled") // Wynd — Svelte; Java-мост странице не выдаётся.
    private void configureWebView(String coldUrl) {
        final StartupAssets assets = localStartup ? new StartupAssets(this) : null;
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);
        webView.setBackgroundColor(Color.rgb(244, 240, 233));
        webView.setWebViewClient(new WebViewClient() {
            private ColdLoad coldLoad = ColdLoad.FIRST;
            private int documentGeneration;
            private int resetGeneration = -1;

            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                if (view != webView) return;
                ++documentGeneration;
                Log.d(TAG, "main frame started " + url);
                if (coldUrl != null && coldLoad != ColdLoad.FINISHED) {
                    if (!coldUrl.equals(url)) finishColdLoad(view);
                    else if (coldLoad == ColdLoad.ISSUED) coldLoad = ColdLoad.STARTED;
                }
                webView.postDelayed(() -> {
                    if (coldUrl != null && coldLoad != ColdLoad.FINISHED && view == webView)
                        finishColdLoad(view);
                }, 15000);
                media.cancel();
                if (exports != null) exports.cancel();
                if (originals != null) originals.clear();
            }

            @Override public void onPageCommitVisible(WebView view, String url) {
                if (view == webView && coldUrl != null
                        && (coldLoad == ColdLoad.FIRST || coldLoad == ColdLoad.STARTED)) finishColdLoad(view);
            }

            private void finishColdLoad(WebView view) {
                coldLoad = ColdLoad.FINISHED;
                view.setAlpha(1f);
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                return navigate(request.getUrl().toString(), request.hasGesture());
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                // Android 5–6 не передаёт признак жеста: чужой переход отменяем.
                return navigate(url, false);
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                boolean mainFrame = request.isForMainFrame();
                if (assets != null) {
                    WebResourceResponse page = assets.intercept(request.getUrl());
                    if (mainFrame) Log.d(TAG, "main frame (startup) intercept=" + (page != null));
                    return page;
                }
                if (shares != null) {
                    WebResourceResponse shared = shares.intercept(request);
                    if (shared != null) return shared;
                }
                WebResourceResponse archive = ArchiveStore.intercept(MainActivity.this, server, request);
                if (archive != null) return archive;
                if (embedded != null) {
                    WebResourceResponse page = embedded.intercept(request);
                    if (mainFrame) Log.d(TAG, "main frame embedded intercept=" + (page != null) + " url=" + request.getUrl());
                    if (page != null) return page;
                }
                if (mainFrame) Log.d(TAG, "main frame not intercepted url=" + request.getUrl());
                // Включая POST-переходы: shouldOverrideUrlLoading их не перехватывает.
                // C202: не-сетевые схемы (data: — внутренний документ сброса
                // воркера) синтетическим 403 не трогаем, иначе WebView
                // показывает на нём net::ERR_HTTP_RESPONSE_CODE_FAILURE.
                String url = request.getUrl().toString();
                if (InterceptPolicy.blocked(server, url, request.isForMainFrame())) {
                    return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
                            Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
                }
                // API, медиа и SSE идут обычной сетью WebView. Локальный прокси
                // настольного Wails здесь не нужен и не должен буферизовать SSE.
                return null;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (view != webView || !server.contains(url)) return;
                Log.i(TAG, "Selected interface loaded");
                if (coldUrl != null && coldLoad != ColdLoad.FINISHED) finishColdLoad(view);
                if (embedded == null || resetGeneration == documentGeneration) return;
                if (!sourceSwitchPending() && !embeddedReset) return;
                resetGeneration = documentGeneration;
                // Снимаем регистрации и кэши только в документе выбранного
                // origin. evaluateJavascript возвращает Promise сразу, поэтому
                // подтверждение очистки читаем отдельно. Если процесс остановят
                // или очистка завершится ошибкой, отметка останется ожидающей.
                view.evaluateJavascript("window.__wyndEmbeddedReset='pending';"
                        + "(async()=>{try{if(navigator.serviceWorker){const rs=await navigator.serviceWorker"
                        + ".getRegistrations();await Promise.all(rs.map(r=>r.unregister()));}"
                        + "if(window.caches){const ks=await caches.keys();await Promise.all(ks.map(k=>caches.delete(k)));}"
                        + "window.__wyndEmbeddedReset='done';}catch(e){window.__wyndEmbeddedReset='failed';}})()", null);
                awaitEmbeddedReset(view, resetGeneration,
                        android.os.SystemClock.elapsedRealtime() + EMBEDDED_RESET_TIMEOUT_MS);
            }

            private void awaitEmbeddedReset(WebView view, int generation, long deadline) {
                if (view != webView || generation != documentGeneration || isFinishing() || isDestroyed()) return;
                view.evaluateJavascript("window.__wyndEmbeddedReset", result -> {
                    if (view != webView || generation != documentGeneration || isFinishing() || isDestroyed()) return;
                    if ("\"done\"".equals(result)) {
                        if (sourceSwitchPending()) clearSourceSwitchReset();
                        if (embeddedReset) {
                            embeddedReset = false;
                            markEmbeddedReset();
                        }
                        Log.i(TAG, "embedded reset: completed");
                        view.reload();
                    } else if ("\"failed\"".equals(result) || android.os.SystemClock.elapsedRealtime() >= deadline) {
                        Log.w(TAG, "embedded reset: incomplete, will retry");
                    } else {
                        view.postDelayed(() -> awaitEmbeddedReset(view, generation, deadline), 200);
                    }
                });
            }

            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // У нас всегда один живой WebView; чужой в этом callback —
                // уже убранный прежний. Помечаем обработанным, иначе система
                // убьёт приложение.
                if (view != webView) return true;
                if (isFinishing() || isDestroyed()) return true;
                // Рендерер умер (обычно нехватка памяти), WebView уже нельзя
                // использовать. Без true система убьёт приложение; собираем
                // новый WebView с мостами на том же адресе (C159).
                // didCrash — API 26; сам callback приходит только оттуда же,
                // но при minSdk 21 lint требует явной проверки.
                boolean crashed = false;
                if (Build.VERSION.SDK_INT >= 26) crashed = detail.didCrash();
                Log.w(TAG, "WebView renderer gone, crashed=" + crashed);
                recoverPage(view.getUrl(), false);
                return true;
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, android.webkit.WebResourceError error) {
                // Платформа вызывает этот overload только с API 23; guard и для lint при minSdk 21.
                if (Build.VERSION.SDK_INT < 23) return;
                if (request.isForMainFrame() && assets == null && server.contains(request.getUrl().toString())) {
                    Log.w(TAG, "main frame error " + error.getErrorCode() + " " + error.getDescription()
                            + " url=" + request.getUrl());
                    if (error.getErrorCode() == ERROR_CONNECT && retryColdLoad(view, request)) return;
                    view.post(() -> unavailable(view, request.getUrl().toString()));
                }
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame() && assets == null && response.getStatusCode() >= 500
                        && server.contains(request.getUrl().toString())) {
                    if (response.getStatusCode() == 503 && retryColdLoad(view, request)) return;
                    view.post(() -> unavailable(view, request.getUrl().toString()));
                }
            }

            private boolean retryColdLoad(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (view != webView || !url.equals(coldUrl) || !"GET".equals(request.getMethod())) return false;
                if (coldLoad == ColdLoad.WAITING) return true;
                if (coldLoad != ColdLoad.FIRST) return false;

                // Не показываем документ ошибки между двумя загрузками.
                coldLoad = ColdLoad.WAITING;
                view.setAlpha(0f);
                view.postDelayed(() -> {
                    if (view != webView || coldLoad != ColdLoad.WAITING || isFinishing() || isDestroyed()) return;
                    coldLoad = ColdLoad.ISSUED;
                    view.loadUrl(url);
                    // Повторная загрузка может не дать commitVisible: экран
                    // останется прозрачным навсегда. Сбрасываем альфу по
                    // таймауту, чтобы пустой холодный старт не висел.
                    view.postDelayed(() -> {
                        if (view != webView || coldLoad == ColdLoad.WAITING || isFinishing() || isDestroyed()) return;
                        view.setAlpha(1f);
                    }, 15000);
                }, COLD_RETRY_DELAY_MS);
                return true;
            }

            @Override @SuppressWarnings("deprecation")
            public void onReceivedError(WebView view, int code, String description, String failingUrl) {
                if (Build.VERSION.SDK_INT < 23 && assets == null && server.contains(failingUrl)) view.post(() -> unavailable(view, failingUrl));
            }
        });
    }

    /** Сброс вшитого воркера нужен и при смене источника — один раз на смену. */
    void markSourceSwitch() {
        try {
            getSharedPreferences("wynd", MODE_PRIVATE).edit()
                    .putBoolean("source_switch_reset", true).apply();
        } catch (Exception ignored) {
            // Маркер не записался — старый воркер обновится по своему графику.
        }
    }

    private boolean sourceSwitchPending() {
        try {
            return getSharedPreferences("wynd", MODE_PRIVATE)
                    .getBoolean("source_switch_reset", false);
        } catch (Exception ignored) {
            return false;
        }
    }

    private void clearSourceSwitchReset() {
        try {
            getSharedPreferences("wynd", MODE_PRIVATE).edit()
                    .putBoolean("source_switch_reset", false).apply();
        } catch (Exception ignored) {
            // Останется до следующего сброса: лишняя перезагрузка безвредна.
        }
    }

    /** Сброс вшитого воркера нужен один раз на установленное обновление APK. */
    private boolean embeddedNeedsReset() {
        try {
            long updated = getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime;
            return getSharedPreferences("wynd", MODE_PRIVATE)
                    .getLong("embedded_sw_reset", 0) != updated;
        } catch (Exception ignored) {
            return false;
        }
    }

    private void markEmbeddedReset() {
        try {
            long updated = getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime;
            getSharedPreferences("wynd", MODE_PRIVATE).edit()
                    .putLong("embedded_sw_reset", updated).apply();
        } catch (Exception ignored) {
            // Маркер не записался — следующий запуск повторит сброс.
        }
    }

    
    private boolean navigate(String url, boolean userGesture) {
        if (server.contains(url)) return false;
        if (userGesture) {
            if (ServerOrigin.isExternalWebLink(url)) openExternally(url, true);
            // tel:, mailto: и подобные схемы WebView сам не открывает; по
            // жесту пользователя их принимает системное приложение (C159).
            else if (ServerOrigin.isExternalAppLink(url)) openExternally(url, false);
        }
        return true;
    }

    private void openExternally(String url, boolean browsable) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        if (browsable) intent.addCategory(Intent.CATEGORY_BROWSABLE);
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException | SecurityException e) {
            Log.w(TAG, "No app for an external link");
        }
    }

    private void goBack() {
        if (backPending) return;
        // Полноэкранное видео закрывается первым — так делает и платформа.
        if (media != null && media.exitFullscreen()) return;
        WebView active = webView;
        if (active != null && server.contains(active.getUrl())) {
            backPending = true;
            // Страница решает, что значит «Назад»: 2 — выйти из приложения
            // (улица — дом, выше неё экранов нет, C158), 1 — страница сама
            // справилась (оверлей, экран входа), 0 — обычный шаг истории.
            active.evaluateJavascript(
                    "(function(){var e=new CustomEvent('wynd:android-back',{cancelable:true,detail:{exit:false}});"
                            + "window.dispatchEvent(e);"
                            + "return e.detail&&e.detail.exit?2:e.defaultPrevented?1:0;})()",
                    result -> {
                        backPending = false;
                        if (webView != active || isFinishing() || isDestroyed()) return;
                        if ("2".equals(result)) leaveApp();
                        else if (!"1".equals(result)) goBackWithoutOverlay();
                    });
        } else goBackWithoutOverlay();
    }

    /**
     * Выход с корня, как у платформы (C158): с Android 12 системный «Назад»
     * сворачивает задачу в фон, как Home, и приложение остаётся в недавних
     * тёплым; на Android 11 и ниже — закрывает activity. Свой перехват
     * заменяет системный, поэтому повторяем это сами.
     */
    private void leaveApp() {
        if (Build.VERSION.SDK_INT >= 31 && moveTaskToBack(true)) return;
        finish();
    }

    private void goBackWithoutOverlay() {
        // Между документами JS не получает popstate. Удалить входящий набор
        // до шага истории, чтобы прежний документ не открыл выбор снова.
        if (shares != null && shares.cancelFromBack(this::goBackHistory)) return;
        goBackHistory();
    }

    private void goBackHistory() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else leaveApp();
    }

    @Override
    @SuppressLint("GestureBackNavigation") // Только API 21–32; с 33 зарегистрирован OnBackInvokedCallback.
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        goBack();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        state.putBoolean("local_startup", localStartup);
        state.putBoolean("startup_unavailable", failedUrl != null);
        if (server != null) state.putString("interface_origin", server.url());
        if (webView != null) webView.saveState(state);
        super.onSaveInstanceState(state);
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        resumePage();
        // Возврат из фона: рендерер мог умереть без onRenderProcessGone, а
        // surface остаться пустой. Проверяем, что страница действительно
        // отрисована, и при пустоте пересобираем её (см. watchInterface).
        if (webView != null && !localStartup && !pageCheckPassed) watchInterface();
        UpdateController.get(this).resume(this);
        PushInstallController.get(this).resume(this);
        // Настройки доставщика или батареи могли измениться, пока Wynd был в фоне.
        if (push != null) push.resumed();
    }

    private void resumePage() {
        if (webView != null) webView.onResume();
        if (media != null) media.resume();
        if (exports != null) exports.resume();
        if (originals != null) originals.resume();
        if (shares != null) shares.resume();
    }

    @Override
    protected void onPause() {
        resumed = false;
        if (media != null) media.pause();
        if (exports != null) exports.pause();
        if (originals != null) originals.pause();
        if (shares != null) shares.pause();
        UpdateController.get(this).pause(this);
        PushInstallController.get(this).pause(this);
        if (webView != null) {
            webView.onPause();
            CookieManager.getInstance().flush();
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        destroyPage();
        super.onDestroy();
    }

    private void destroyPage() {
        if (push != null) {
            push.destroy();
            push = null;
        }
        if (startup != null) startup.destroy();
        if (interfaces != null) interfaces.destroy();
        if (secrets != null) {
            secrets.destroy();
            secrets = null;
        }
        if (sharing != null) {
            sharing.destroy();
            sharing = null;
        }
        if (media != null) media.destroy();
        if (exports != null) exports.destroy();
        if (originals != null) originals.clear();
        if (shares != null) shares.destroy();
        if (webView != null) {
            webView.stopLoading();
            if (webView.getParent() instanceof ViewGroup parent) parent.removeView(webView);
            webView.destroy();
            webView = null;
        }
        embedded = null;
        startup = null;
        if (queueBridge != null) {
            queueBridge.destroy();
            queueBridge = null;
        }
        if (archiveBridge != null) {
            archiveBridge.destroy();
            archiveBridge = null;
        }
        interfaces = null;
        media = null;
        exports = null;
        originals = null;
        shares = null;
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == MediaChromeClient.FILE_REQUEST && media != null) media.filesReturned(resultCode, data);
        if (requestCode == FileExports.SAVE_REQUEST && exports != null) exports.returned(resultCode, data);
        if (requestCode == PushBridge.SERVER_CONFIRM_REQUEST && push != null) push.serverResult();
        if (requestCode == PushBridge.BATTERY_REQUEST && push != null) push.batteryResult();
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == MediaChromeClient.PERMISSION_REQUEST && media != null) media.permissionsReturned();
        if (requestCode == MediaChromeClient.LOCATION_REQUEST && media != null) media.locationReturned();
        if (requestCode == FileExports.NOTIFICATION_REQUEST && exports != null) exports.notificationsReturned();
        if (requestCode == PushBridge.PERMISSION_REQUEST && push != null) push.permissionResult();
        if (requestCode == MediaChromeClient.PHOTO_LOCATION_REQUEST && media != null) media.photoPermissionsReturned();
    }
}
