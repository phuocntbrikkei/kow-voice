package vn.kow.voice;

import android.content.*;
import android.media.*;
import android.os.*;
import com.facebook.react.bridge.*;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import java.lang.ref.WeakReference;

public final class KowVoiceModule extends ReactContextBaseJavaModule {
    private static WeakReference<ReactApplicationContext> events = new WeakReference<>(null);
    private final Handler handler = new Handler(Looper.getMainLooper());
    KowVoiceModule(ReactApplicationContext context) { super(context); events = new WeakReference<>(context); }
    @Override public String getName() { return "KowVoiceBackground"; }
    @ReactMethod public void addListener(String name) {}
    @ReactMethod public void removeListeners(double count) {}

    static void overlayAction(String lease, boolean on) {
        ReactApplicationContext context = events.get();
        if (context == null || !context.hasActiveReactInstance()) return;
        WritableMap event = Arguments.createMap(); event.putString("lease", lease); event.putBoolean("on", on);
        context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit("KowVoiceOverlay", event);
    }
    @ReactMethod public void overlayPermission(Promise promise) {
        promise.resolve(android.provider.Settings.canDrawOverlays(getReactApplicationContext()));
    }
    @ReactMethod public void openOverlayPermission(Promise promise) {
        try {
            Intent intent = new Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                android.net.Uri.parse("package:" + getReactApplicationContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); getReactApplicationContext().startActivity(intent);
            promise.resolve(true);
        } catch (Exception e) { promise.reject("overlay_settings", e); }
    }
    @ReactMethod public void overlayShow(String lease, boolean show, Promise promise) {
        handler.post(() -> {
            try {
                KowVoiceService service = KowVoiceService.instance;
                if (service == null || !service.lease.equals(lease)) throw new IllegalStateException("Kết nối voice trước.");
                if (show) service.overlay.show(); else service.overlay.hide();
                promise.resolve(true);
            } catch (Exception e) { promise.reject("overlay_failed", e); }
        });
    }
    @ReactMethod public void overlayState(String lease, boolean mic, boolean ready, boolean ack) {
        handler.post(() -> {
            KowVoiceService service = KowVoiceService.instance;
            if (service != null && service.lease.equals(lease)) service.overlay.state(mic, ready, ack);
        });
    }

    static void stopped(String lease) {
        ReactApplicationContext context = events.get();
        if (context != null && context.hasActiveReactInstance()) {
            WritableMap event = Arguments.createMap(); event.putString("lease", lease);
            context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class).emit("KowVoiceStopped", event);
        }
    }
    @ReactMethod public void start(String lease, Promise promise) {
        handler.post(() -> {
            try {
                if (getReactApplicationContext().getCurrentActivity() == null)
                    throw new IllegalStateException("open_app_before_connecting");
                if (KowVoiceService.instance != null) {
                    if (lease.equals(KowVoiceService.instance.lease)) promise.resolve(true);
                    else promise.reject("voice_busy", "Previous voice service has not stopped");
                    return;
                }
                KowVoiceService.failure = "";
                Intent intent = new Intent(getReactApplicationContext(), KowVoiceService.class).putExtra("lease", lease);
                if (Build.VERSION.SDK_INT >= 26) getReactApplicationContext().startForegroundService(intent);
                else getReactApplicationContext().startService(intent);
                waitForStart(lease, promise, 60);
            } catch (Exception e) { promise.reject("voice_start_failed", e); }
        });
    }
    private void waitForStart(String lease, Promise promise, int remaining) {
        KowVoiceService active = KowVoiceService.instance;
        if (active != null && lease.equals(active.lease)) { promise.resolve(true); return; }
        if (remaining <= 0 || !KowVoiceService.failure.isEmpty()) {
            getReactApplicationContext().stopService(new Intent(getReactApplicationContext(), KowVoiceService.class));
            promise.reject("voice_start_failed", "Native foreground service failed: " + KowVoiceService.failure);
            return;
        }
        handler.postDelayed(() -> waitForStart(lease, promise, remaining - 1), 50);
    }
    @ReactMethod public void stop(Promise promise) {
        handler.post(() -> {
            getReactApplicationContext().stopService(new Intent(getReactApplicationContext(), KowVoiceService.class));
            waitForStop(promise, 60);
        });
    }
    private void waitForStop(Promise promise, int remaining) {
        if (KowVoiceService.instance == null) { promise.resolve(true); return; }
        if (remaining <= 0) { promise.reject("voice_stop_failed", "Native service did not stop"); return; }
        handler.postDelayed(() -> waitForStop(promise, remaining - 1), 50);
    }
    @ReactMethod public void status(Promise promise) {
        try {
            WritableMap result = Arguments.createMap();
            result.putBoolean("running", KowVoiceService.instance != null);
            result.putString("failure", KowVoiceService.failure);
            result.putInt("androidApi", Build.VERSION.SDK_INT);
            result.putString("model", Build.MANUFACTURER + " " + Build.MODEL);
            AudioManager audio = (AudioManager) getReactApplicationContext().getSystemService(Context.AUDIO_SERVICE);
            result.putBoolean("systemMicMuted", audio.isMicrophoneMute());
            result.putInt("audioMode", audio.getMode());
            WritableArray recordings = Arguments.createArray();
            if (Build.VERSION.SDK_INT >= 24) for (AudioRecordingConfiguration config : audio.getActiveRecordingConfigurations()) {
                WritableMap recording = Arguments.createMap();
                recording.putInt("source", config.getClientAudioSource());
                if (Build.VERSION.SDK_INT >= 29) recording.putBoolean("silenced", config.isClientSilenced());
                recordings.pushMap(recording);
            }
            result.putArray("recordings", recordings);
            PowerManager power = (PowerManager) getReactApplicationContext().getSystemService(Context.POWER_SERVICE);
            result.putBoolean("batteryExempt", power.isIgnoringBatteryOptimizations(getReactApplicationContext().getPackageName()));
            result.putBoolean("powerSave", power.isPowerSaveMode());
            promise.resolve(result);
        } catch (Exception e) { promise.reject("voice_status_failed", e); }
    }
}
