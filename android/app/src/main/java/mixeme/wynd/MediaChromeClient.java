package mixeme.wynd;

import android.app.Activity;
import android.app.AlertDialog;
import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.content.res.AssetFileDescriptor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Process;
import android.os.SystemClock;
import android.os.ext.SdkExtensions;
import android.provider.MediaStore;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.FrameLayout;
import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Системные вопросы только по запросу страницы, без разрешений на всё хранилище. */
final class MediaChromeClient extends WebChromeClient {
    static final int FILE_REQUEST = 4101;
    static final int PERMISSION_REQUEST = 4102;
    static final int PHOTO_LOCATION_REQUEST = 4103;
    static final int LOCATION_REQUEST = 4104;
    private static final int MAX_SELECTED_FILES = 256;
    // MediaStore added a public constant in version 37.1, also available via T Extensions 23.
    private static final String PICK_REQUEST_LOCATION = "android.provider.extra.REQUEST_LOCATION_METADATA_ACCESS";
    private final Activity activity;
    private final WebView view;
    private final ServerOrigin server;
    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private final InputClock input;
    private PermissionRequest media;
    private ValueCallback<Uri[]> selection;
    private boolean selectionMultiple;
    private boolean resumed;
    private boolean askingPermissions;
    private boolean fileInFlight;
    private boolean destroyed;
    private OriginalPhotos originals;
    private boolean selectionOriginals, askingPhotoLocation;
    private boolean selectionPersistable;
    private List<Uri> photoSelection;
    private boolean photoLocationAsked;
    private String selectionPhotoNonce;
    private boolean photoLocationNeeded;
    private boolean pickerHandlesLocation;
    private FrameLayout fullscreen;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private GeolocationPermissions.Callback location;
    private String locationOrigin;
    private AlertDialog locationDialog;
    private boolean askingLocation;
    private boolean locationDeclined;

    MediaChromeClient(Activity activity, WebView view, ServerOrigin server, InputClock input) {
        this.activity = activity;
        this.view = view;
        this.server = server;
        this.input = input;
    }

    /** Когда человек последний раз касался экрана или нажимал клавишу. */
    interface InputClock {
        long lastInputAt();
    }

    // Права камеры и микрофона выдаём только вскоре после настоящего действия
    // человека: страница не должна получить их сама после первого разрешения
    // (C186).
    private static final long INPUT_WINDOW_MS = 3000;

    private boolean recentInput() {
        long at = input == null ? 0 : input.lastInputAt();
        return at > 0 && SystemClock.elapsedRealtime() - at <= INPUT_WINDOW_MS;
    }

    private boolean trusted() {
        return !destroyed && !activity.isFinishing() && server.contains(view.getUrl());
    }

    private boolean has(String permission) {
        return activity.checkPermission(permission, Process.myPid(), Process.myUid()) == PackageManager.PERMISSION_GRANTED;
    }

    void originalPhotos(OriginalPhotos originals) { this.originals = originals; }
    boolean busy() { return media != null || selection != null || fileInFlight || askingPermissions || askingPhotoLocation
            || askingLocation || location != null; }

    @Override public void onPermissionRequest(PermissionRequest request) {
        String[] required = MediaPolicy.permissions(request.getResources());
        if (!resumed || !trusted() || !server.contains(request.getOrigin().toString())
                || required.length == 0 || media != null || askingPermissions || selection != null || askingPhotoLocation
                || !recentInput()) {
            request.deny(); return;
        }
        media = request;
        requestPermissions(required);
    }

    private void requestPermissions(String[] required) {
        List<String> missing = new ArrayList<>();
        for (String permission : required) if (!has(permission)) missing.add(permission);
        if (!missing.isEmpty() && Build.VERSION.SDK_INT >= 23) {
            askingPermissions = true;
            try { activity.requestPermissions(missing.toArray(new String[0]), PERMISSION_REQUEST); }
            catch (RuntimeException e) { askingPermissions = false; cancel(); }
        } else completePermission();
    }

    void permissionsReturned() {
        askingPermissions = false;
        completePermission();
    }

    private void completePermission() {
        // Android может прислать результат до onResume после своего диалога.
        if (!resumed || askingPermissions) return;
        if (media != null) {
            PermissionRequest request = media;
            media = null;
            String[] required = MediaPolicy.permissions(request.getResources());
            boolean granted = trusted() && server.contains(request.getOrigin().toString()) && required.length > 0;
            for (String permission : required) granted &= has(permission);
            if (granted) {
                // Список ограничен CAMERA/RECORD_AUDIO, а не произвольными ресурсами страницы.
                List<String> resources = new ArrayList<>();
                for (String permission : required) resources.add(permission.equals(MediaPolicy.CAMERA) ? MediaPolicy.VIDEO : MediaPolicy.AUDIO);
                request.grant(resources.toArray(new String[0]));
            } else request.deny();
        }
    }

    @Override public void onPermissionRequestCanceled(PermissionRequest request) {
        if (media == request) media = null;
    }

    // Геолокация карты (C159): системный доступ к месту и объяснение до
    // запроса. Без разрешения карта, как и раньше, показывает все точки.
    @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
        if (location != null || !resumed || !trusted() || !server.contains(origin)) {
            callback.invoke(origin, false, false);
            return;
        }
        // «Не сейчас» действует до конца этого запуска: следующий запуск
        // приложения снова объяснит, зачем нужно место.
        if (locationDeclined) {
            callback.invoke(origin, false, false);
            return;
        }
        // Android 12+ сам предложит приблизительное место: просим обе точности.
        if (has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION)) {
            // Разрешение не запоминаем: следующий запрос снова пройдёт через
            // объяснение и системный выбор (C186).
            callback.invoke(origin, true, false);
            return;
        }
        location = callback;
        locationOrigin = origin;
        if (!shouldExplainLocation()) { denyLocation(); return; }
        AlertDialog dialog = new AlertDialog.Builder(activity)
                .setTitle("Место на карте")
                .setMessage("Карта откроется там, где вы сейчас. Доступ к месту нужен только для этого; приложение его не сохраняет.")
                .setPositiveButton("Разрешить", (d, w) -> requestLocation())
                .setNegativeButton("Не сейчас", (d, w) -> {
                    locationDeclined = true;
                    denyLocation();
                })
                .create();
        locationDialog = dialog;
        dialog.setOnDismissListener(d -> locationDialog = null);
        dialog.show();
    }

    @Override public void onGeolocationPermissionsHidePrompt() {
        clearLocation();
        askingLocation = false;
    }

    private boolean shouldExplainLocation() {
        if (!activity.getSharedPreferences("wynd", Activity.MODE_PRIVATE).getBoolean("location_asked", false)) return true;
        if (Build.VERSION.SDK_INT < 23) return false;
        return activity.shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION)
                || activity.shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    private void requestLocation() {
        if (location == null) return;
        activity.getSharedPreferences("wynd", Activity.MODE_PRIVATE).edit()
                .putBoolean("location_asked", true).apply();
        if (Build.VERSION.SDK_INT < 23) { denyLocation(); return; }
        askingLocation = true;
        try {
            activity.requestPermissions(new String[] {Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION}, LOCATION_REQUEST);
        } catch (RuntimeException e) {
            askingLocation = false;
            denyLocation();
        }
    }

    void locationReturned() {
        if (!askingLocation) return;
        askingLocation = false;
        if (location == null) return;
        if (has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION)) allowLocation();
        else denyLocation();
    }

    private void allowLocation() {
        GeolocationPermissions.Callback callback = location;
        String origin = locationOrigin;
        clearLocation();
        if (callback != null) callback.invoke(origin, true, false);
    }

    private void denyLocation() {
        GeolocationPermissions.Callback callback = location;
        String origin = locationOrigin;
        clearLocation();
        if (callback != null) callback.invoke(origin, false, false);
    }

    private void clearLocation() {
        location = null;
        locationOrigin = null;
        if (locationDialog != null) {
            locationDialog.dismiss();
            locationDialog = null;
        }
    }

    // Полноэкранное видео: без этих двух методов WebView сообщает странице,
    // что полный экран не поддерживается (C159).
    @Override public void onShowCustomView(View view, WebChromeClient.CustomViewCallback callback) {
        if (fullscreenCallback != null || destroyed || !trusted()) {
            callback.onCustomViewHidden();
            return;
        }
        FrameLayout host = new FrameLayout(activity);
        host.setBackgroundColor(Color.BLACK);
        host.addView(view, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        fullscreen = host;
        fullscreenCallback = callback;
        activity.addContentView(host, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        fullscreenBars(true);
    }

    @Override public void onHideCustomView() {
        if (fullscreenCallback == null) return;
        fullscreenCallback = null;
        FrameLayout host = fullscreen;
        fullscreen = null;
        if (host != null) {
            host.removeAllViews();
            if (host.getParent() instanceof ViewGroup parent) parent.removeView(host);
        }
        fullscreenBars(false);
    }

    /** Системная «Назад» в полном экране выходит из него, а не уходит с экрана. */
    boolean exitFullscreen() {
        WebChromeClient.CustomViewCallback callback = fullscreenCallback;
        if (callback == null) return false;
        try { callback.onCustomViewHidden(); }
        catch (RuntimeException ignored) { /* Страница уже ушла. */ }
        onHideCustomView();
        return true;
    }

    @SuppressWarnings("deprecation")
    private void fullscreenBars(boolean fullscreen) {
        Window window = activity.getWindow();
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = window.getDecorView().getWindowInsetsController();
            if (controller == null) return;
            if (fullscreen) {
                controller.setSystemBarsBehavior(
                        WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(WindowInsets.Type.systemBars());
            } else controller.show(WindowInsets.Type.systemBars());
        } else {
            View decor = window.getDecorView();
            int flags = decor.getSystemUiVisibility();
            int immersive = View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
            decor.setSystemUiVisibility(fullscreen ? flags | immersive : flags & ~immersive);
        }
    }

    @Override public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams parameters) {
        if (!resumed || !trusted() || selection != null || fileInFlight || askingPermissions || askingPhotoLocation || media != null
                || parameters.getMode() != FileChooserParams.MODE_OPEN && parameters.getMode() != FileChooserParams.MODE_OPEN_MULTIPLE) {
            callback.onReceiveValue(null); return true;
        }
        selection = callback;
        photoLocationAsked = false;
        photoLocationNeeded = false;
        selectionPersistable = false;
        selectionMultiple = parameters.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
        String[] accepted = parameters.getAcceptTypes();
        List<String> regular = new ArrayList<>();
        String nonce = null;
        for (String value : accepted) for (String part : value.split(",")) {
            String type = part.trim();
            if (type.startsWith(PhotoPolicy.ACCEPT_PREFIX)) {
                if (nonce != null) { finishSelection(null); return true; }
                nonce = type.substring(PhotoPolicy.ACCEPT_PREFIX.length());
            } else {
                if (type.toLowerCase(java.util.Locale.ROOT).contains("wynd")) {
                    selectionPersistable = true;
                }
                regular.add(type);
            }
        }
        selectionOriginals = nonce != null && originals != null && originals.consume(nonce);
        selectionPhotoNonce = selectionOriginals ? nonce : null;
        if (nonce != null && !selectionOriginals) { finishSelection(null); return true; }
        String[] types = MediaPolicy.mimeTypes(regular.toArray(new String[0]));
        if (selectionOriginals) for (String type : types) if (!PhotoPolicy.mediaMime(type) && !"*/*".equals(type)) { finishSelection(null); return true; }
        if (!parameters.isCaptureEnabled()) {
            Intent mediaPicker = photoPicker(types);
            if (mediaPicker != null) {
                pickerHandlesLocation = selectionOriginals;
                if (launch(mediaPicker)) return true;
                pickerHandlesLocation = false;
            }
        }
        // Живые камера/микрофон — getUserMedia. Здесь базовый выбор файлов:
        // внешняя камера OPPO выгружала процесс с незавершённым input callback.
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(types.length == 1 ? types[0] : "*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, selectionMultiple);
        if (types.length > 1) intent.putExtra(Intent.EXTRA_MIME_TYPES, types);
        if (selectionPersistable) {
            // .wynd переживает перезапуск: постоянное право чтения URI.
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                    | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        }
        if (!launch(intent)) finishSelection(null);
        return true;
    }

    private static boolean supportsPhotoPicker() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                || Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                && SdkExtensions.getExtensionVersion(Build.VERSION_CODES.R) >= 2;
    }

    private static boolean pickerSupportsLocation() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && SdkExtensions.getExtensionVersion(Build.VERSION_CODES.TIRAMISU) >= 23;
    }

    boolean offersPhotoPickerChoice() {
        return supportsPhotoPicker() && !pickerSupportsLocation()
                && new Intent(MediaStore.ACTION_PICK_IMAGES).resolveActivity(activity.getPackageManager()) != null;
    }

    private Intent photoPicker(String[] types) {
        String mime = MediaPolicy.visualPickerMime(types);
        if (mime == null || !supportsPhotoPicker() || selectionOriginals && !pickerSupportsLocation()) return null;
        Intent intent = new Intent(MediaStore.ACTION_PICK_IMAGES);
        if (!"*/*".equals(mime)) intent.setType(mime);
        if (selectionMultiple) intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX,
                Math.min(MAX_SELECTED_FILES, MediaStore.getPickImagesMaxLimit()));
        if (selectionOriginals) intent.putExtra(PICK_REQUEST_LOCATION, true);
        return intent;
    }

    @SuppressWarnings("deprecation")
    private boolean launch(Intent intent) {
        try {
            fileInFlight = true;
            activity.startActivityForResult(intent, FILE_REQUEST);
            return true;
        } catch (ActivityNotFoundException | SecurityException e) {
            fileInFlight = false;
            return false;
        }
    }

    void filesReturned(int resultCode, Intent data) {
        fileInFlight = false;
        if (selection == null || !trusted() || resultCode != Activity.RESULT_OK) { finishSelection(null); return; }
        LinkedHashSet<Uri> candidates = new LinkedHashSet<>();
        if (data != null && data.getClipData() != null) {
            ClipData clip = data.getClipData();
            if (clip.getItemCount() > MAX_SELECTED_FILES) { finishSelection(null); return; }
            for (int i = 0; i < clip.getItemCount(); i++) candidates.add(clip.getItemAt(i).getUri());
        } else if (data != null && data.getData() != null) candidates.add(data.getData());
        if (!selectionMultiple && candidates.size() > 1) { finishSelection(null); return; }
        ValueCallback<Uri[]> expected = selection;
        // The system photo picker resolves location consent in its UI and returns the
        // corresponding bytes. The document picker still uses Wynd's C22 permission path.
        boolean wantsOriginals = selectionOriginals && !pickerHandlesLocation;
        files.execute(() -> {
            List<Uri> readable = new ArrayList<>();
            boolean needsLocation = false;
            try {
                for (Uri uri : candidates) {
                    if (!readable(uri)) { readable.clear(); break; }
                    readable.add(uri);
                    if (wantsOriginals && originals != null) needsLocation |= originals.needsLocation(uri);
                }
            } catch (RuntimeException ignored) { readable.clear(); }
            if (selectionPersistable && !readable.isEmpty()) {
                ArchiveStore.remember(activity, server, readable);
            }
            boolean localPhotoLocation = needsLocation;
            activity.runOnUiThread(() -> {
                if (destroyed || selection != expected) return;
                if (!trusted() || readable.isEmpty()) { finishSelection(null); return; }
                if (wantsOriginals) { photoLocationNeeded = localPhotoLocation; photoSelection = readable; completePhotoSelection(); }
                else finishSelection(readable.toArray(new Uri[0]));
            });
        });
    }

    private void completePhotoSelection() {
        if (!resumed || askingPhotoLocation || photoSelection == null || selection == null || !trusted()) return;
        List<Uri> selected = photoSelection;
        ValueCallback<Uri[]> expected = selection;
        if (!photoLocationAsked && photoLocationNeeded && originals != null && Build.VERSION.SDK_INT >= 29 && !originals.hasOriginalAccess()) {
            photoLocationAsked = true;
            askingPhotoLocation = true;
            try { activity.requestPermissions(originals.permissions(), PHOTO_LOCATION_REQUEST); }
            catch (RuntimeException e) { askingPhotoLocation = false; finishSelection(null); }
            return;
        }
        photoSelection = null;
        String scope = originals == null ? "" : originals.scope();
        files.execute(() -> {
            List<Uri> result = new ArrayList<>();
            for (Uri uri : selected) result.add(originals == null ? uri : originals.readableOriginal(uri, scope));
            activity.runOnUiThread(() -> {
                if (!destroyed && selection == expected) finishSelection(trusted() ? result.toArray(new Uri[0]) : null);
            });
        });
    }

    void photoPermissionsReturned() { askingPhotoLocation = false; completePhotoSelection(); }

    private boolean readable(Uri uri) {
        if (uri == null || !MediaPolicy.selectable(uri.toString(), activity.getPackageName() + ".files")) return false;
        try {
            ProviderInfo provider = activity.getPackageManager().resolveContentProvider(uri.getAuthority(), 0);
            if (provider == null || provider.applicationInfo.uid == Process.myUid()) return false;
            try (AssetFileDescriptor descriptor = activity.getContentResolver().openAssetFileDescriptor(uri, "r")) {
                return descriptor != null;
            }
        } catch (IOException | RuntimeException e) { return false; }
    }

    private void finishSelection(Uri[] result) {
        ValueCallback<Uri[]> callback = selection;
        if (originals != null && selectionPhotoNonce != null) originals.record(selectionPhotoNonce,
                result != null && (!photoLocationNeeded || originals.hasOriginalAccess()));
        selection = null;
        selectionPhotoNonce = null;
        photoSelection = null;
        selectionOriginals = false;
        pickerHandlesLocation = false;
        selectionPersistable = false;
        if (callback != null) callback.onReceiveValue(result);
    }

    void cancel() {
        if (fullscreenCallback != null) onHideCustomView();
        askingLocation = false;
        if (location != null) denyLocation();
        if (media != null) { PermissionRequest request = media; media = null; request.deny(); }
        finishSelection(null);
    }

    void resume() { resumed = true; completePermission(); completePhotoSelection(); }
    void pause() { resumed = false; }
    void destroy() { destroyed = true; cancel(); files.shutdownNow(); }
}
