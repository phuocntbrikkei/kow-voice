#include <assert.h>
#include <stdio.h>
#include "../../plugins/ios-voice-safety/KowSafetyLease.h"

int main(void) {
    KowSafetyLease lease = {0};
    assert(!KowLeaseAllowsPeer(&lease, 100));
    assert(!KowLeaseAllowsPlayout(&lease, 100));
    assert(!KowLeaseAllowsCapture(&lease, 100));
    assert(!KowLeaseStart(&lease, 100));
    assert(!KowLeaseRenew(&lease, 100, 1, true));

    assert(KowLeasePrepare(&lease, 100));
    assert(lease.deadline == 120 && !lease.ready && !lease.capture);
    assert(KowLeaseAllowsPeer(&lease, 101));
    assert(KowLeaseAllowsPlayout(&lease, 101)); /* No subscriptions during handshake. */
    assert(!KowLeaseAllowsCapture(&lease, 101));
    assert(!KowLeasePrepare(&lease, 102)); /* Cannot extend handshake indefinitely. */
    assert(!KowLeaseRenew(&lease, 102, 1, true));
    assert(!KowLeaseSetCapture(&lease, 102, true));

    assert(KowLeaseStart(&lease, 110));
    assert(lease.deadline == 113 && lease.phase == KowLeaseActive);
    assert(!KowLeaseStart(&lease, 111));
    assert(!KowLeaseAllowsPlayout(&lease, 111));
    assert(!KowLeaseAllowsCapture(&lease, 111));
    assert(KowLeaseRenew(&lease, 111, 1, false));
    assert(lease.ready && lease.deadline == 114 && lease.sequence == 1);
    assert(KowLeaseAllowsPlayout(&lease, 111));
    assert(!KowLeaseAllowsCapture(&lease, 111));
    assert(KowLeaseSetCapture(&lease, 112, true));
    assert(lease.deadline == 114); /* Mic clicks do not refresh location. */
    assert(KowLeaseAllowsCapture(&lease, 112));
    assert(KowLeaseSetCapture(&lease, 112.5, false));
    assert(!KowLeaseAllowsCapture(&lease, 112.5));
    assert(KowLeaseAllowsPlayout(&lease, 112.5)); /* TX off preserves RX. */

    assert(!KowLeaseRenew(&lease, 112.5, 1, true)); /* Replay rejected. */
    assert(!KowLeaseRenew(&lease, 112.5, 0, true));
    assert(!KowLeaseRenew(&lease, 112.5, KOW_MAX_JS_SEQUENCE + 1, true));
    assert(lease.deadline == 114 && lease.sequence == 1 && !lease.capture);
    assert(!KowLeaseAllowsPeer(&lease, 114)); /* Exact deadline is expired. */
    assert(!KowLeaseRenew(&lease, 114, 2, true));
    assert(!KowLeaseSetCapture(&lease, 114, true));
    assert(KowLeaseTick(&lease, 114));
    assert(lease.phase == KowLeaseLatched);
    assert(!KowLeaseStart(&lease, 115));
    assert(!KowLeaseRenew(&lease, 115, 2, true));
    assert(!KowLeaseSetCapture(&lease, 115, true));
    assert(!KowLeaseTick(&lease, 116));

    assert(KowLeasePrepare(&lease, 200)); /* ObjC additionally rejects used/stale epochs. */
    assert(lease.sequence == 0 && !lease.ready && !lease.capture);
    assert(!KowLeaseStart(&lease, 220)); /* Handshake timeout is fail closed. */
    assert(KowLeaseTick(&lease, 220));
    assert(lease.phase == KowLeaseLatched);
    KowLeaseStop(&lease);
    assert(lease.phase == KowLeaseStopped && !lease.ready && !lease.capture);
    assert(!KowLeaseRenew(&lease, 221, 10, true));
    assert(!KowLeaseStart(&lease, 221));

    for (uint64_t attempt = 0; attempt < 10000; ++attempt) {
        double now = 1000 + (double)attempt * 30;
        assert(KowLeasePrepare(&lease, now));
        assert(KowLeaseStart(&lease, now + 1));
        assert(KowLeaseRenew(&lease, now + 1.5, 1, true));
        assert(KowLeaseAllowsCapture(&lease, now + 2));
        assert(!KowLeaseAllowsCapture(&lease, now + 4.5));
        assert(KowLeaseTick(&lease, now + 5));
        assert(!KowLeaseRenew(&lease, now + 5.1, 2, true));
        KowLeaseStop(&lease);
        assert(!KowLeaseAllowsPeer(&lease, now + 6));
    }
    puts("PASS: native C lease state machine (10,000 cycles); Objective-C/iPhone runtime not tested.");
    return 0;
}
