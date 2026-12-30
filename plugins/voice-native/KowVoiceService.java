package vn.kow.voice;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import com.facebook.react.HeadlessJsTaskService;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.jstasks.HeadlessJsTaskConfig;

/** One foreground/headless lifetime, not a succession of short, empty tasks. */
public final class KowVoiceService extends HeadlessJsTaskService {
    static volatile KowVoiceService instance;
    static volatile String failure = "";
    String lease = "";
    KowVoiceOverlay overlay;
    @Override public void onCreate() { super.onCreate(); overlay = new KowVoiceOverlay(this); }
    private static final String CHANNEL = "kow_voice_session";

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || "STOP".equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (instance == this) return START_NOT_STICKY;
        try {
            lease = intent.getStringExtra("lease");
            if (lease == null || lease.isEmpty()) throw new IllegalArgumentException("missing_lease");
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel channel = new NotificationChannel(CHANNEL, "KOW Voice", NotificationManager.IMPORTANCE_LOW);
                channel.setSound(null, null);
                nm.createNotificationChannel(channel);
            }
            Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
            PendingIntent content = PendingIntent.getActivity(this, 7811, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Intent stop = new Intent(this, KowVoiceService.class).setAction("STOP");
            PendingIntent stopAction = PendingIntent.getService(this, 7812, stop,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification notification = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.mipmap.ic_launcher).setContentTitle("KOW Voice đang kết nối")
                .setContentText("Giữ voice khi vào game • Bật/tắt mic trong ứng dụng")
                .setContentIntent(content).setOngoing(true).setSilent(true)
                .addAction(0, "Ngắt voice", stopAction).build();
            if (Build.VERSION.SDK_INT >= 30) {
                startForeground(7811, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE |
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else if (Build.VERSION.SDK_INT >= 29) {
                startForeground(7811, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else startForeground(7811, notification);
            failure = "";
            instance = this;
            WritableMap data = Arguments.createMap();
            data.putString("lease", lease);
            // Timeout zero: the task lives until JS resolves it on disconnect.
            startTask(new HeadlessJsTaskConfig("KowVoiceSession", data, 0, true));
        } catch (Exception e) {
            failure = e.getClass().getSimpleName();
            instance = null;
            stopSelf();
        }
        // Never silently reopen the microphone after Android kills the process.
        return START_NOT_STICKY;
    }

    @Override public void onDestroy() {
        overlay.hide();
        if (instance == this) instance = null;
        KowVoiceModule.stopped(lease);
        stopForeground(true);
        super.onDestroy();
    }
}
