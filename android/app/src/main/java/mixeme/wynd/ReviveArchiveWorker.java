package mixeme.wynd;

import android.content.ContentResolver;
import android.content.Context;
import android.net.Uri;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Фоновая заливка архива `.wynd` на сервер (C253) через WorkManager — по пути
 * фонового сжатия и загрузки видео. Страница для работы не нужна: исходный URI
 * с постоянным правом чтения и токен сессии лежат в private-очереди. После
 * заливки файлов воркер один раз вызывает /start, а сбор круга и сверку
 * доводит серверный фоновый воркер.
 */
public final class ReviveArchiveWorker extends Worker {
    private static final String TAG = "WyndAndroid";
    private static final String UNIQUE = "wynd-revive-archive";

    public ReviveArchiveWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    @NonNull
    @Override
    public Result doWork() {
        final ReviveArchiveQueue queue = ReviveArchiveQueue.get(getApplicationContext());
        boolean anyRetry = false;
        // Несколько проходов ловят и задачи, поставленные во время прогона.
        for (int pass = 0; pass < 8; pass++) {
            if (isStopped()) return Result.retry();
            List<ReviveArchiveSender.Record> list = queue.uploadable();
            if (list.isEmpty()) break;
            for (ReviveArchiveSender.Record record : list) {
                if (isStopped()) return Result.retry();
                if (!"uploading".equals(record.state) && !"retry".equals(record.state)
                        && !"starting".equals(record.state)) continue;
                String stateBefore = record.state;
                record.state = "uploading";

                File zip = queue.archiveFile(record);
                if (!zip.isFile() || zip.length() == 0) {
                    try {
                        copyArchiveToPrivate(queue, record, zip);
                    } catch (StoppedException stopped) {
                        return Result.retry();
                    } catch (IOException | SecurityException error) {
                        Log.w(TAG, "revive archive: cannot read source uri", error);
                        queue.setState(record, "failed", "archive_unavailable");
                        continue;
                    }
                    if (isStopped()) return Result.retry();
                }

                ReviveArchiveSender.Outcome outcome = ReviveArchiveSender.run(record, zip,
                        queue.dir(record), ReviveArchiveSender.HttpTransport.INSTANCE,
                        new ReviveArchiveSender.Hooks() {
                            @Override
                            public void blobUpdated(ReviveArchiveSender.Record r,
                                                    ReviveArchiveSender.Blob b) throws IOException {
                                queue.persistBlobs(r);
                            }

                            @Override
                            public void progress(ReviveArchiveSender.Record r) {
                                queue.touchProgress();
                            }

                            @Override
                            public boolean stopped() {
                                return isStopped();
                            }
                        });
                switch (outcome.state) {
                    case "done":
                        queue.setState(record, "done", "");
                        break;
                    case "unauthorized":
                        queue.setState(record, "unauthorized", "unauthorized");
                        break;
                    case "failed":
                        queue.setState(record, "failed", outcome.error);
                        break;
                    default:
                        record.state = stateBefore.equals("starting") ? "starting" : "retry";
                        queue.setState(record, "retry", "");
                        anyRetry = true;
                        break;
                }
            }
            if (anyRetry || isStopped()) break;
        }
        boolean stillWork;
        synchronized (queue) {
            stillWork = !queue.uploadable().isEmpty();
        }
        if (isStopped()) return Result.retry();
        return (anyRetry || stillWork) ? Result.retry() : Result.success();
    }

    private static final class StoppedException extends IOException {
    }

    private void copyArchiveToPrivate(ReviveArchiveQueue queue, ReviveArchiveSender.Record record,
                                      File target) throws IOException {
        File dir = queue.dir(record);
        File tmp = new File(dir, "archive.wynd.tmp");
        if (tmp.exists() && !tmp.delete()) throw new IOException("cannot clear tmp archive");
        ContentResolver resolver = getApplicationContext().getContentResolver();
        long written = 0;
        try (InputStream in = resolver.openInputStream(Uri.parse(record.archiveUri));
             OutputStream out = new FileOutputStream(tmp)) {
            if (in == null) throw new IOException("no input stream for archive uri");
            byte[] buffer = new byte[1024 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) {
                if (isStopped()) throw new StoppedException();
                out.write(buffer, 0, read);
                written += read;
            }
        } catch (StoppedException stopped) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw stopped;
        } catch (IOException error) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw error;
        }
        if (written == 0) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw new IOException("empty archive");
        }
        if (target.exists() && !target.delete()) throw new IOException("cannot replace archive");
        if (!tmp.renameTo(target)) {
            // Запасной вариант — обычное копирование.
            try (InputStream in = new java.io.FileInputStream(tmp);
                 OutputStream out = new FileOutputStream(target)) {
                byte[] buffer = new byte[65536];
                int read;
                while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            }
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    /** Поставлено страницей: заменяем текущую уникальную задачу, воркер возьмёт и старое, и новое. */
    static void schedule(Context context) {
        enqueue(context, ExistingWorkPolicy.REPLACE);
    }

    /** При старте приложения: поднять незаконченное, но не гасить уже идущий воркер. */
    static void resume(Context context) {
        enqueue(context, ExistingWorkPolicy.KEEP);
    }

    private static void enqueue(Context context, ExistingWorkPolicy policy) {
        ReviveArchiveQueue queue = ReviveArchiveQueue.get(context.getApplicationContext());
        if (queue.uploadable().isEmpty()) return;
        Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(ReviveArchiveWorker.class)
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build();
        WorkManager.getInstance(context.getApplicationContext())
                .enqueueUniqueWork(UNIQUE, policy, request);
    }
}
