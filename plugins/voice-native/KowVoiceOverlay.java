package vn.kow.voice;

import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.*;

/** Small, non-focusable controls. Audio remains owned by the existing voice session. */
final class KowVoiceOverlay {
    private final KowVoiceService service;
    private final WindowManager window;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private LinearLayout root, menu;
    private TextView mic;
    private WindowManager.LayoutParams params;
    private boolean enabled, ready, pending;
    private long updated;
    private final Runnable watchdog = new Runnable() {
        public void run() {
            if (root == null) return;
            if (!Settings.canDrawOverlays(service)) { hide(); return; }
            paint(); reposition(); handler.postDelayed(this, 1000);
        }
    };
    KowVoiceOverlay(KowVoiceService service) {
        this.service = service;
        window = (WindowManager) service.getSystemService(android.content.Context.WINDOW_SERVICE);
    }
    private int dp(int value) { return Math.round(value * service.getResources().getDisplayMetrics().density); }
    private TextView button(String text, int width) {
        TextView view = new TextView(service);
        view.setText(text); view.setTextSize(12); view.setTextColor(Color.WHITE);
        view.setGravity(Gravity.CENTER); view.setContentDescription(text);
        view.setLayoutParams(new LinearLayout.LayoutParams(dp(width), dp(52)));
        return view;
    }
    // Physical drag coordinates intentionally use LEFT. Touch UP calls performClick;
    // accessibility clicks use the same OnClickListener without the drag gesture.
    @android.annotation.SuppressLint({"RtlHardcoded", "ClickableViewAccessibility"})
    void show() {
        if (root != null) return;
        if (!Settings.canDrawOverlays(service)) throw new SecurityException("overlay_permission_required");
        root = new LinearLayout(service); root.setOrientation(LinearLayout.VERTICAL);
        LinearLayout row = new LinearLayout(service);
        mic = button("CHỜ", 56); row.addView(mic);
        TextView expand = button("+", 36); expand.setBackgroundColor(0xff253345); row.addView(expand);
        root.addView(row);
        menu = new LinearLayout(service); menu.setOrientation(LinearLayout.VERTICAL);
        TextView hide = button("Ẩn bóng", 92), stop = button("Ngắt voice", 92);
        menu.setBackgroundColor(0xff253345); menu.addView(hide); menu.addView(stop);
        menu.setVisibility(View.GONE); root.addView(menu);
        expand.setOnClickListener(v -> { boolean open = menu.getVisibility() == View.GONE;
            menu.setVisibility(open ? View.VISIBLE : View.GONE); expand.setText(open ? "−" : "+"); root.post(this::reposition); });
        hide.setOnClickListener(v -> hide());
        stop.setOnClickListener(v -> service.stopSelf());
        mic.setOnClickListener(v -> {
            if (pending || SystemClock.elapsedRealtime() - updated > 3500 || (!ready && !enabled)) return;
            pending = true; paint(); KowVoiceModule.overlayAction(service.lease, !enabled);
        });
        mic.setOnTouchListener(new View.OnTouchListener() {
            float startX, startY; int x, y; boolean dragged;
            public boolean onTouch(View view, android.view.MotionEvent event) {
                switch(event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        startX=event.getRawX(); startY=event.getRawY(); x=params.x; y=params.y; dragged=false; return true;
                    case MotionEvent.ACTION_MOVE:
                        float dx=event.getRawX()-startX, dy=event.getRawY()-startY;
                        if (Math.hypot(dx,dy)>ViewConfiguration.get(service).getScaledTouchSlop()) dragged=true;
                        if (dragged) { params.x=x+(int)dx; params.y=y+(int)dy; reposition(); } return true;
                    case MotionEvent.ACTION_UP: if (!dragged) view.performClick(); return true;
                    case MotionEvent.ACTION_CANCEL: return true;
                    default: return false;
                }
            }
        });
        params = new WindowManager.LayoutParams(WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
            Build.VERSION.SDK_INT >= 26 ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY : WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.LEFT; params.x=dp(12); params.y=dp(100);
        try { window.addView(root, params); handler.post(watchdog); }
        catch (RuntimeException e) { root=null; throw e; }
    }
    void state(boolean enabled, boolean ready, boolean acknowledge) {
        this.enabled=enabled; this.ready=ready; updated=SystemClock.elapsedRealtime();
        if (acknowledge) pending=false;
        paint();
    }
    private void paint() {
        if (root==null) return;
        boolean stale=SystemClock.elapsedRealtime()-updated>3500;
        String text=pending ? "…" : stale || !ready ? "CHỜ" : enabled ? "MIC ON" : "MIC OFF";
        mic.setText(text); mic.setContentDescription("KOW Voice " + text);
        GradientDrawable shape=new GradientDrawable(); shape.setCornerRadius(dp(26));
        shape.setColor(stale || !ready ? 0xffa66d00 : enabled ? 0xff087f54 : 0xff526071); mic.setBackground(shape);
    }
    private void reposition() {
        if (root==null || params==null) return;
        Point size=new Point(); window.getDefaultDisplay().getSize(size);
        params.x=Math.max(0,Math.min(params.x,size.x-Math.max(root.getWidth(),dp(92))));
        params.y=Math.max(0,Math.min(params.y,size.y-Math.max(root.getHeight(),dp(52))-dp(32)));
        try { window.updateViewLayout(root,params); } catch (RuntimeException e) { hide(); }
    }
    void hide() {
        handler.removeCallbacks(watchdog);
        if (root!=null) { try { window.removeView(root); } catch (RuntimeException ignored) {} root=null; }
        pending=false;
    }
}
