// KOW voice safety, API 1. No AVAudioSession ownership, keepalive, or background task.
#import "WebRTCModule+KowVoiceSafety.h"
#import "KowSafetyLease.h"
#import <AVFoundation/AVFoundation.h>
#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>
#import <mach/mach_time.h>
#import <math.h>
#import <objc/runtime.h>
#import <stdatomic.h>
#import <sys/sysctl.h>

static void *KowGuardKey = &KowGuardKey;
static const unsigned KowPermissionPeer = 1;
static const unsigned KowPermissionPlayout = 2;
static const unsigned KowPermissionCapture = 4;

static double KowMonotonicSeconds(void) {
    static mach_timebase_info_data_t timebase;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{ mach_timebase_info(&timebase); });
    // Includes device sleep. Never return this raw clock or a boot timestamp to JS.
    return ((double)mach_continuous_time() * (double)timebase.numer / (double)timebase.denom) / 1e9;
}

static NSString *KowPhaseName(KowLeasePhase phase) {
    switch (phase) {
        case KowLeasePrepared: return @"prepared";
        case KowLeaseActive: return @"active";
        case KowLeaseLatched: return @"latched";
        case KowLeaseStopped: return @"stopped";
        default: return @"idle";
    }
}

@interface KowVoiceSafetyGuard : NSObject {
    KowSafetyLease _lease;
    atomic_uint _permissions;
    _Atomic(double) _deadline;
    atomic_uint_fast64_t _snapshotVersion;
    atomic_uint_fast64_t _generation;
    BOOL _captureRequested;
}
@property(nonatomic, weak) WebRTCModule *owner;
@property(nonatomic, strong) dispatch_source_t timer;
@property(nonatomic, strong) NSMutableArray<id> *notificationTokens;
@property(nonatomic, strong) NSMutableSet<NSString *> *usedEpochs;
@property(nonatomic, copy) NSString *epoch;
@property(nonatomic, copy) NSString *lastReason;
- (instancetype)initWithOwner:(WebRTCModule *)owner;
- (void)invalidate;
- (BOOL)allows:(unsigned)permission;
- (NSDictionary *)status:(BOOL)accepted reason:(NSString *)reason;
- (NSDictionary *)prepare:(NSString *)epoch;
- (NSDictionary *)start:(NSString *)epoch;
- (NSDictionary *)renew:(NSString *)epoch sequence:(NSNumber *)sequence capture:(BOOL)capture;
- (NSDictionary *)setCapture:(NSString *)epoch capture:(BOOL)capture;
- (NSDictionary *)stop:(NSString *)epoch;
- (void)expireIfNeeded;
- (void)handleNotification:(NSNotification *)notification;
- (void)publishPermissions;
- (void)stopCapture;
- (void)stopAllMedia;
- (void)latch:(NSString *)reason;
- (void)emit:(NSString *)event reason:(NSString *)reason;
@end

@implementation KowVoiceSafetyGuard

- (instancetype)initWithOwner:(WebRTCModule *)owner {
    self = [super init];
    if (!self) return nil;
    _owner = owner;
    _lease = (KowSafetyLease){0};
    _captureRequested = NO;
    atomic_init(&_permissions, 0);
    atomic_init(&_deadline, 0);
    atomic_init(&_snapshotVersion, 0);
    atomic_init(&_generation, 0);
    _epoch = @"";
    _lastReason = @"idle";
    _usedEpochs = [NSMutableSet new];
    _notificationTokens = [NSMutableArray new];

    __weak KowVoiceSafetyGuard *weakSelf = self;
    _timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, owner.workerQueue);
    dispatch_source_set_timer(_timer, dispatch_time(DISPATCH_TIME_NOW, 250 * NSEC_PER_MSEC),
                             250 * NSEC_PER_MSEC, 25 * NSEC_PER_MSEC);
    dispatch_source_set_event_handler(_timer, ^{ [weakSelf expireIfNeeded]; });
    dispatch_resume(_timer);

    NSArray<NSNotificationName> *names = @[
        AVAudioSessionInterruptionNotification,
        AVAudioSessionRouteChangeNotification,
        AVAudioSessionMediaServicesWereLostNotification,
        AVAudioSessionMediaServicesWereResetNotification
    ];
    for (NSNotificationName name in names) {
        id token = [[NSNotificationCenter defaultCenter] addObserverForName:name object:nil queue:nil
                                                               usingBlock:^(NSNotification *notification) {
            KowVoiceSafetyGuard *guard = weakSelf;
            WebRTCModule *module = guard.owner;
            if (!guard || !module) return;
            // A queued notification from an old room must not close a new explicit connection.
            uint64_t generation = atomic_load_explicit(&guard->_generation, memory_order_acquire);
            dispatch_async(module.workerQueue, ^{
                KowVoiceSafetyGuard *current = weakSelf;
                if (!current || generation != atomic_load_explicit(&current->_generation, memory_order_acquire)) return;
                [current handleNotification:notification];
            });
        }];
        [_notificationTokens addObject:token];
    }
    return self;
}

- (void)invalidate {
    // dealloc may run outside workerQueue: invalidate gates without touching its mutable lease.
    atomic_store_explicit(&_permissions, 0, memory_order_release);
    atomic_store_explicit(&_deadline, 0, memory_order_release);
    atomic_fetch_add_explicit(&_generation, 1, memory_order_acq_rel);
    if (self.timer) {
        dispatch_source_cancel(self.timer);
        self.timer = nil;
    }
    for (id token in self.notificationTokens) [[NSNotificationCenter defaultCenter] removeObserver:token];
    [self.notificationTokens removeAllObjects];
}

- (void)dealloc { [self invalidate]; }

- (void)publishPermissions {
    double now = KowMonotonicSeconds();
    unsigned mask = 0;
    if (KowLeaseAllowsPeer(&_lease, now)) mask |= KowPermissionPeer;
    if (KowLeaseAllowsPlayout(&_lease, now)) mask |= KowPermissionPlayout;
    if (KowLeaseAllowsCapture(&_lease, now)) mask |= KowPermissionCapture;
    atomic_fetch_add_explicit(&_snapshotVersion, 1, memory_order_acq_rel); // odd: updating
    atomic_store_explicit(&_permissions, mask, memory_order_release);
    atomic_store_explicit(&_deadline, _lease.deadline, memory_order_release);
    atomic_fetch_add_explicit(&_snapshotVersion, 1, memory_order_release); // even: coherent
}

- (BOOL)allows:(unsigned)permission {
    // Called on the RTC engine thread: no queue hop, locks, bridge, or JS callbacks.
    uint64_t version = atomic_load_explicit(&_snapshotVersion, memory_order_acquire);
    if (version & 1) return NO;
    unsigned mask = atomic_load_explicit(&_permissions, memory_order_acquire);
    double deadline = atomic_load_explicit(&_deadline, memory_order_acquire);
    if (version != atomic_load_explicit(&_snapshotVersion, memory_order_acquire)) return NO;
    return (mask & permission) != 0 && KowMonotonicSeconds() < deadline;
}

- (void)stopCapture {
    WebRTCModule *module = self.owner;
    for (LKRTCMediaStreamTrack *track in module.localTracks.allValues) {
        if ([track.kind isEqualToString:@"audio"]) track.isEnabled = NO;
    }
    if (module.audioDeviceModule.isRecording) [module.audioDeviceModule stopRecording];
}

- (void)stopAllMedia {
    WebRTCModule *module = self.owner;
    // Clear requested playout before capture: the pinned engine otherwise recreates a
    // duplex engine as receive-only during stopRecording, which our closed gate rejects.
    // Stopping output first keeps its capture-coupled output until stopCapture disables
    // both paths together, so full shutdown never needs a forbidden engine restart.
    [module.audioDeviceModule stopPlayout];
    [self stopCapture];
    // Close native transports; disabling local tracks alone does not stop receive audio.
    for (LKRTCPeerConnection *peer in module.peerConnections.allValues) [peer close];
}

- (void)emit:(NSString *)event reason:(NSString *)reason {
    NSMutableDictionary *body = [[self status:NO reason:reason] mutableCopy];
    body[@"event"] = event;
    [self.owner sendEventWithName:@"KowVoiceSafety" body:body];
}

- (void)latch:(NSString *)reason {
    if (_lease.phase == KowLeaseLatched || _lease.phase == KowLeaseIdle || _lease.phase == KowLeaseStopped) return;
    KowLeaseLatch(&_lease);
    _captureRequested = NO;
    self.lastReason = reason;
    [self publishPermissions]; // close gates before native stop calls
    [self stopAllMedia];
    [self emit:@"fatal" reason:reason];
}

- (void)expireIfNeeded {
    double now = KowMonotonicSeconds();
    if ((_lease.phase == KowLeasePrepared || _lease.phase == KowLeaseActive) && now >= _lease.deadline) {
        [self latch:_lease.phase == KowLeasePrepared ? @"handshake_timeout" : @"position_lease_expired"];
    } else if (_lease.phase == KowLeaseLatched || _lease.phase == KowLeaseStopped) {
        // SDK callbacks already queued at cancellation cannot resurrect this room.
        WebRTCModule *module = self.owner;
        if (module.audioDeviceModule.isRecording || module.audioDeviceModule.isPlaying) [self stopAllMedia];
    }
}

- (BOOL)matchesEpoch:(NSString *)epoch {
    return epoch.length > 0 && [epoch isEqualToString:self.epoch];
}

- (BOOL)validEpoch:(NSString *)epoch {
    if (![epoch isKindOfClass:[NSString class]] || epoch.length == 0 || epoch.length > 96) return NO;
    NSCharacterSet *allowed = [NSCharacterSet characterSetWithCharactersInString:
        @"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:_-"];
    return [epoch rangeOfCharacterFromSet:allowed.invertedSet].location == NSNotFound;
}

- (NSDictionary *)prepare:(NSString *)epoch {
    if (![self validEpoch:epoch] || [self.usedEpochs containsObject:epoch]) return [self status:NO reason:@"invalid_or_reused_epoch"];
    [self expireIfNeeded];
    if (_lease.phase == KowLeasePrepared || _lease.phase == KowLeaseActive) return [self status:NO reason:@"previous_room_not_stopped"];
    // Every fresh explicit attempt starts with old transports/capture closed and unreachable.
    [self stopAllMedia];
    [self.owner.localTracks removeAllObjects];
    [self.owner.localStreams removeAllObjects];
    [self.owner.peerConnections removeAllObjects];
    self.epoch = epoch;
    _captureRequested = NO;
    [self.usedEpochs addObject:epoch];
    atomic_fetch_add_explicit(&_generation, 1, memory_order_acq_rel);
    KowLeasePrepare(&_lease, KowMonotonicSeconds());
    self.lastReason = @"prepared";
    [self publishPermissions];
    return [self status:YES reason:@"prepared"];
}

- (NSDictionary *)start:(NSString *)epoch {
    if (![self matchesEpoch:epoch]) return [self status:NO reason:@"stale_epoch"];
    [self expireIfNeeded];
    BOOL accepted = KowLeaseStart(&_lease, KowMonotonicSeconds());
    [self expireIfNeeded];
    [self publishPermissions];
    return [self status:accepted && _lease.phase == KowLeaseActive reason:accepted ? @"started" : @"start_rejected"];
}

- (NSDictionary *)renew:(NSString *)epoch sequence:(NSNumber *)sequence capture:(BOOL)capture {
    if (![self matchesEpoch:epoch]) return [self status:NO reason:@"stale_epoch"];
    [self expireIfNeeded];
    double numeric = sequence.doubleValue;
    if (!isfinite(numeric) || numeric < 1 || numeric > (double)KOW_MAX_JS_SEQUENCE || floor(numeric) != numeric) {
        return [self status:NO reason:@"invalid_sequence"];
    }
    // Renewals may preserve, but never reopen, a mic intent cleared by an off/route/forced-mute event.
    BOOL effectiveCapture = capture && _captureRequested;
    BOOL accepted = KowLeaseRenew(&_lease, KowMonotonicSeconds(), sequence.unsignedLongLongValue, effectiveCapture);
    if (accepted && !capture) _captureRequested = NO;
    [self expireIfNeeded];
    [self publishPermissions];
    if (accepted && !effectiveCapture) [self stopCapture]; // never stops allowed receive-only audio
    if (accepted && !effectiveCapture && self.owner.audioDeviceModule.isRecording) [self latch:@"capture_stop_failed"];
    return [self status:accepted && _lease.phase == KowLeaseActive reason:accepted ? @"renewed" : @"renew_rejected"];
}

- (NSDictionary *)setCapture:(NSString *)epoch capture:(BOOL)capture {
    if (![self matchesEpoch:epoch]) return [self status:NO reason:@"stale_epoch"];
    [self expireIfNeeded];
    BOOL accepted = KowLeaseSetCapture(&_lease, KowMonotonicSeconds(), capture);
    if (accepted) _captureRequested = capture;
    [self expireIfNeeded];
    [self publishPermissions];
    if (accepted && !capture) [self stopCapture];
    if (accepted && !capture && self.owner.audioDeviceModule.isRecording) [self latch:@"capture_stop_failed"];
    // TRUE only grants permission. It never creates/enables a track or starts the microphone.
    return [self status:accepted && _lease.phase == KowLeaseActive reason:accepted ? @"capture_changed" : @"capture_rejected"];
}

- (NSDictionary *)stop:(NSString *)epoch {
    if (![self matchesEpoch:epoch]) return [self status:NO reason:@"stale_epoch"];
    KowLeaseStop(&_lease);
    _captureRequested = NO;
    self.lastReason = @"stopped";
    [self publishPermissions];
    [self stopAllMedia];
    return [self status:YES reason:@"stopped"];
}

- (void)handleNotification:(NSNotification *)notification {
    if ([notification.name isEqualToString:AVAudioSessionInterruptionNotification]) {
        if ([notification.userInfo[AVAudioSessionInterruptionTypeKey] unsignedIntegerValue] == AVAudioSessionInterruptionTypeBegan) {
            [self latch:@"audio_interruption"];
        } else {
            NSUInteger flags = [notification.userInfo[AVAudioSessionInterruptionOptionKey] unsignedIntegerValue];
            // Notification only. A fresh signed session + position + a fresh native lease are still required.
            [self emit:((flags & AVAudioSessionInterruptionOptionShouldResume) ? @"resume_allowed" : @"resume_denied")
                 reason:@"audio_interruption_ended"];
        }
    } else if ([notification.name isEqualToString:AVAudioSessionMediaServicesWereLostNotification]) {
        [self latch:@"media_services_lost"];
    } else if ([notification.name isEqualToString:AVAudioSessionMediaServicesWereResetNotification]) {
        [self latch:@"media_services_reset"];
    } else if ([notification.name isEqualToString:AVAudioSessionRouteChangeNotification]) {
        NSUInteger reason = [notification.userInfo[AVAudioSessionRouteChangeReasonKey] unsignedIntegerValue];
        if (reason == AVAudioSessionRouteChangeReasonOldDeviceUnavailable && _lease.phase != KowLeaseActive) {
            [self emit:@"cancel_resume" reason:@"audio_input_removed"];
        } else if (reason == AVAudioSessionRouteChangeReasonOldDeviceUnavailable && _lease.phase == KowLeaseActive) {
            _lease.capture = false;
            _captureRequested = NO;
            [self publishPermissions];
            [self stopCapture];
            if (self.owner.audioDeviceModule.isRecording) [self latch:@"capture_stop_failed"];
            else [self emit:@"capture_blocked" reason:@"audio_input_removed"];
        } else {
            [self emit:@"diagnostic" reason:@"audio_route_changed"];
        }
    }
}

- (NSDictionary *)status:(BOOL)accepted reason:(NSString *)reason {
    AVAudioSession *session = [AVAudioSession sharedInstance];
    NSMutableArray *inputs = [NSMutableArray new];
    NSMutableArray *outputs = [NSMutableArray new];
    for (AVAudioSessionPortDescription *port in session.currentRoute.inputs) [inputs addObject:port.portType];
    for (AVAudioSessionPortDescription *port in session.currentRoute.outputs) [outputs addObject:port.portType];
    double remaining = MAX(0, _lease.deadline - KowMonotonicSeconds());
    char osBuildBuffer[128] = {0};
    size_t osBuildLength = sizeof(osBuildBuffer);
    NSString *osBuild = @"unavailable";
    if (sysctlbyname("kern.osversion", osBuildBuffer, &osBuildLength, NULL, 0) == 0) {
        osBuildBuffer[sizeof(osBuildBuffer) - 1] = '\0';
        osBuild = [NSString stringWithUTF8String:osBuildBuffer] ?: @"unavailable";
    }
    NSDictionary *appInfo = NSBundle.mainBundle.infoDictionary;
    return @{
        @"apiVersion": @1,
        @"accepted": @(accepted),
        @"epoch": self.epoch ?: @"",
        @"phase": KowPhaseName(_lease.phase),
        @"latched": @(_lease.phase == KowLeaseLatched),
        @"ready": @(_lease.ready),
        @"captureAllowed": @([self allows:KowPermissionCapture]),
        @"captureRequested": @(_captureRequested),
        @"sequence": @(_lease.sequence),
        @"reason": _lease.phase == KowLeaseLatched ? (self.lastReason ?: reason) : reason,
        @"leaseRemainingMs": @(floor(remaining * 1000)),
        @"isRecording": @(self.owner.audioDeviceModule.isRecording),
        @"isPlaying": @(self.owner.audioDeviceModule.isPlaying),
        @"audioCategory": session.category ?: @"",
        @"audioMode": session.mode ?: @"",
        @"inputTypes": inputs,
        @"outputTypes": outputs,
        @"osVersion": UIDevice.currentDevice.systemVersion ?: @"",
        @"osBuild": osBuild,
        @"deviceModel": UIDevice.currentDevice.model ?: @"",
        @"appVersion": appInfo[@"CFBundleShortVersionString"] ?: @"",
        @"appBuild": appInfo[@"CFBundleVersion"] ?: @""
    };
}
@end

@implementation WebRTCModule (KowVoiceSafety)
- (KowVoiceSafetyGuard *)kowSafetyGuard { return objc_getAssociatedObject(self, KowGuardKey); }
- (void)kowSafetyInitialize {
    if (![self kowSafetyGuard]) objc_setAssociatedObject(self, KowGuardKey,
        [[KowVoiceSafetyGuard alloc] initWithOwner:self], OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}
- (void)kowSafetyInvalidate { [[self kowSafetyGuard] invalidate]; }
- (BOOL)kowSafetyAllowsPeerConnection { return [[self kowSafetyGuard] allows:KowPermissionPeer]; }
- (BOOL)kowSafetyAllowsPlayout { return [[self kowSafetyGuard] allows:KowPermissionPlayout]; }
- (BOOL)kowSafetyAllowsCapture { return [[self kowSafetyGuard] allows:KowPermissionCapture]; }

RCT_REMAP_METHOD(kowSafetyPrepare, kowSafetyPrepare:(NSString *)epoch resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
    resolve([[self kowSafetyGuard] prepare:epoch]);
}
RCT_REMAP_METHOD(kowSafetyStart, kowSafetyStart:(NSString *)epoch resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
    resolve([[self kowSafetyGuard] start:epoch]);
}
RCT_REMAP_METHOD(kowSafetyRenew, kowSafetyRenew:(NSString *)epoch sequence:(nonnull NSNumber *)sequence captureAllowed:(BOOL)captureAllowed
                  resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
    resolve([[self kowSafetyGuard] renew:epoch sequence:sequence capture:captureAllowed]);
}
RCT_REMAP_METHOD(kowSafetySetCapture, kowSafetySetCapture:(NSString *)epoch captureAllowed:(BOOL)captureAllowed
                  resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
    resolve([[self kowSafetyGuard] setCapture:epoch capture:captureAllowed]);
}
RCT_REMAP_METHOD(kowSafetyStop, kowSafetyStop:(NSString *)epoch resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
    resolve([[self kowSafetyGuard] stop:epoch]);
}
RCT_REMAP_METHOD(kowSafetyStatus, kowSafetyStatus:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject) {
    KowVoiceSafetyGuard *guard = [self kowSafetyGuard];
    [guard expireIfNeeded];
    resolve([guard status:YES reason:@"status"]);
}
@end
