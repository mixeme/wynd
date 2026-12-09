package mixeme.wynd;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

/**
 * Системный показ уведомления встроенного канала: тот же канал «Журнал Wynd» и
 * тот же маршрут тапа (лента круга с фокусом записи, C221), что у UP-доставщика.
 * Общий для pull (NotifyPullWorker) и FGS (NotifyStreamService).
 */
final class NotifySystemNotifier implements BuiltinNotify.Notifier {
    private static final String TAG = "WyndAndroid";
    private static final String CHANNEL = "journal";
    private final Context context;

    NotifySystemNotifier(Context context) {
        this.context = context.getApplicationContext();
    }

    @Override
    public void show(String origin, String account, BuiltinNotify.Signal signal) {
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Журнал Wynd",
                    NotificationManager.IMPORTANCE_DEFAULT));
        }
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(context, CHANNEL)
                : new Notification.Builder(context).setDefaults(Notification.DEFAULT_ALL);
        String tag = "builtin:" + origin + ":" + account + ":" + signal.id;
        Intent open = new Intent(context, MainActivity.class)
                .setAction("mixeme.wynd.OPEN_PUSH")
                .setData(Uri.fromParts("wynd-push", tag, null))
                .putExtra("instance", "builtin:" + origin + ":" + account)
                .putExtra("circle", signal.circle)
                .putExtra("post", signal.post);
        PendingIntent click = PendingIntent.getActivity(context, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification notification = builder
                .setSmallIcon(R.drawable.wynd_notification)
                .setContentTitle(signal.title.isEmpty() ? "Wynd" : signal.title)
                .setContentText(signal.text())
                .setContentIntent(click)
                .setAutoCancel(true)
                .build();
        try {
            manager.notify(tag, 1, notification);
        } catch (SecurityException e) {
            Log.w(TAG, "notify: permission revoked");
        }
    }
}
