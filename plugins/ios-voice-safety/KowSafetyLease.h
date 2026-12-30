// KOW voice safety, API 1. Pure C state machine; all mutations use WebRTC's worker queue.
#ifndef KOW_SAFETY_LEASE_H
#define KOW_SAFETY_LEASE_H

#include <stdbool.h>
#include <stdint.h>

#define KOW_LEASE_SECONDS 3.0
#define KOW_PREPARE_SECONDS 20.0
#define KOW_MAX_JS_SEQUENCE UINT64_C(9007199254740991)

typedef enum {
    KowLeaseIdle = 0,
    KowLeasePrepared,
    KowLeaseActive,
    KowLeaseLatched,
    KowLeaseStopped
} KowLeasePhase;

typedef struct {
    KowLeasePhase phase;
    bool ready;
    bool capture;
    uint64_t sequence;
    double deadline;
} KowSafetyLease;

static inline void KowLeaseLatch(KowSafetyLease *state) {
    state->phase = KowLeaseLatched;
    state->ready = false;
    state->capture = false;
    state->deadline = 0;
}

static inline bool KowLeaseTick(KowSafetyLease *state, double now) {
    if ((state->phase == KowLeasePrepared || state->phase == KowLeaseActive) && now >= state->deadline) {
        KowLeaseLatch(state);
        return true;
    }
    return false;
}

// Epoch identity/reuse checks are performed by the Objective-C owner before these transitions.
static inline bool KowLeasePrepare(KowSafetyLease *state, double now) {
    if (state->phase == KowLeasePrepared || state->phase == KowLeaseActive) return false;
    state->phase = KowLeasePrepared;
    state->ready = false;
    state->capture = false;
    state->sequence = 0;
    state->deadline = now + KOW_PREPARE_SECONDS;
    return true;
}

static inline bool KowLeaseStart(KowSafetyLease *state, double now) {
    if (state->phase != KowLeasePrepared || now >= state->deadline) return false;
    state->phase = KowLeaseActive;
    state->deadline = now + KOW_LEASE_SECONDS;
    return true;
}

static inline bool KowLeaseRenew(KowSafetyLease *state, double now, uint64_t sequence, bool capture) {
    if (state->phase != KowLeaseActive || now >= state->deadline ||
        sequence <= state->sequence || sequence > KOW_MAX_JS_SEQUENCE) return false;
    state->ready = true;
    state->capture = capture;
    state->sequence = sequence;
    state->deadline = now + KOW_LEASE_SECONDS;
    return true;
}

// A mic-button action MUST NOT extend the position lease.
static inline bool KowLeaseSetCapture(KowSafetyLease *state, double now, bool capture) {
    if (state->phase != KowLeaseActive || now >= state->deadline || !state->ready) return false;
    state->capture = capture;
    return true;
}

static inline void KowLeaseStop(KowSafetyLease *state) {
    state->phase = KowLeaseStopped;
    state->ready = false;
    state->capture = false;
    state->deadline = 0;
}

static inline bool KowLeaseAllowsPeer(const KowSafetyLease *state, double now) {
    return (state->phase == KowLeasePrepared || state->phase == KowLeaseActive) && now < state->deadline;
}

static inline bool KowLeaseAllowsPlayout(const KowSafetyLease *state, double now) {
    return KowLeaseAllowsPeer(state, now) && (state->phase == KowLeasePrepared || state->ready);
}

static inline bool KowLeaseAllowsCapture(const KowSafetyLease *state, double now) {
    return state->phase == KowLeaseActive && state->ready && state->capture && now < state->deadline;
}

#endif
