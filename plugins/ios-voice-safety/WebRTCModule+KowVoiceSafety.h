// KOW voice safety, API 1. Compiled into the already-registered WebRTCModule pod.
#import "WebRTCModule.h"

@interface WebRTCModule (KowVoiceSafety)
- (void)kowSafetyInitialize;
- (void)kowSafetyInvalidate;
- (BOOL)kowSafetyAllowsPeerConnection;
- (BOOL)kowSafetyAllowsPlayout;
- (BOOL)kowSafetyAllowsCapture;
@end
