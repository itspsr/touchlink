#include "MTBridge.h"
#include <CoreFoundation/CoreFoundation.h>
#include <dlfcn.h>
#include <math.h>
#include <stddef.h>
#include <pthread.h>

// Reverse-engineered LP64 layout. Keep all private types inside this file.
typedef struct { float x, y; } TLContactPoint;
typedef struct { TLContactPoint position, velocity; } TLContactVector;
typedef struct {
    int32_t frame;
    double timestamp;
    int32_t path, state, finger, hand;
    TLContactVector normalized;
    float total;
    int32_t reserved;
    float angle, major, minor;
    TLContactVector absolute;
    int32_t reserved2, reserved3;
    float density;
} TLPrivateContact;
_Static_assert(sizeof(TLPrivateContact) == 96, "Unexpected contact stride");
_Static_assert(offsetof(TLPrivateContact, normalized) == 32, "Unexpected position offset");
_Static_assert(offsetof(TLPrivateContact, density) == 88, "Unexpected density offset");

typedef void (*TLContactCallback)(CFTypeRef, const TLPrivateContact *, size_t, double, size_t);
static void *framework;
static CFTypeRef device;
static CFArrayRef devices;
static CFArrayRef (*createList)(void);
static bool (*isBuiltIn)(CFTypeRef);
static int32_t (*startDevice)(CFTypeRef, int);
static int32_t (*stopDevice)(CFTypeRef);
static void (*registerFrame)(CFTypeRef, TLContactCallback);
static void (*unregisterFrame)(CFTypeRef, TLContactCallback);
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static TLFrame latest;
static bool accepting;

static float unit(float v) { return fminf(1, fmaxf(0, v)); }

static void receiveFrame(CFTypeRef sender, const TLPrivateContact *contacts,
                         size_t count, double timestamp, size_t frame) {
    (void)sender;
    (void)timestamp;
    (void)frame;
    if (count > 32 || (count && !contacts)) return;
    TLFrame next = {0};
    for (size_t i = 0; i < count; ++i) {
        const TLPrivateContact *contact = &contacts[i];
        if (contact->state != 3 && contact->state != 4) continue;
        TLContactPoint p = contact->normalized.position;
        if (!isfinite(p.x) || !isfinite(p.y) ||
            p.x < -0.1f || p.x > 1.1f || p.y < -0.1f || p.y > 1.1f) continue;
        next.x += unit(p.x);
        next.y += unit(p.y);
        next.fingers++;
        float density = isfinite(contact->density) ? unit(contact->density) : 0;
        float total = isfinite(contact->total) ? unit(contact->total) : 0;
        next.pressure = fmaxf(next.pressure, density > 0 ? density : total);
    }
    if (next.fingers) {
        next.x /= next.fingers;
        next.y /= next.fingers;
    }
    pthread_mutex_lock(&lock);
    if (accepting) {
        next.revision = latest.revision + 1;
        latest = next;
    }
    pthread_mutex_unlock(&lock);
}

const char *TLStart(void) {
    if (device) return NULL;
    if (!framework) framework = dlopen(
        "/System/Library/PrivateFrameworks/MultitouchSupport.framework/MultitouchSupport",
        RTLD_LOCAL | RTLD_NOW);
    if (!framework) return "MultitouchSupport is unavailable.";
    createList = dlsym(framework, "MTDeviceCreateList");
    isBuiltIn = dlsym(framework, "MTDeviceIsBuiltIn");
    startDevice = dlsym(framework, "MTDeviceStart");
    stopDevice = dlsym(framework, "MTDeviceStop");
    registerFrame = dlsym(framework, "MTRegisterContactFrameCallback");
    unregisterFrame = dlsym(framework, "MTUnregisterContactFrameCallback");
    if (!createList || !isBuiltIn || !startDevice || !stopDevice ||
        !registerFrame || !unregisterFrame) return "Unsupported multitouch symbols.";
    devices = createList();
    if (!devices) return "Could not enumerate touch devices.";
    for (CFIndex i = 0; i < CFArrayGetCount(devices); ++i) {
        CFTypeRef candidate = CFArrayGetValueAtIndex(devices, i);
        if (isBuiltIn(candidate)) {
            device = candidate;
            break;
        }
    }
    if (!device) {
        CFRelease(devices);
        devices = NULL;
        return "No built-in trackpad found.";
    }
    pthread_mutex_lock(&lock);
    accepting = true;
    pthread_mutex_unlock(&lock);
    registerFrame(device, receiveFrame);
    if (startDevice(device, 0) != 0) {
        TLStop();
        return "Could not start trackpad capture.";
    }
    return NULL;
}

void TLStop(void) {
    pthread_mutex_lock(&lock);
    accepting = false;
    latest = (TLFrame){ .revision = latest.revision + 1 };
    pthread_mutex_unlock(&lock);
    if (!device) return;
    unregisterFrame(device, receiveFrame);
    stopDevice(device);
    device = NULL;
    CFRelease(devices);
    devices = NULL;
    // Keep the framework loaded for the process lifetime.
}

TLFrame TLRead(void) {
    pthread_mutex_lock(&lock);
    TLFrame snapshot = latest;
    pthread_mutex_unlock(&lock);
    return snapshot;
}
