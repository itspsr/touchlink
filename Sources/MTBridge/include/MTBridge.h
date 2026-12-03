#ifndef TL_MT_BRIDGE_H
#define TL_MT_BRIDGE_H
#include <stdbool.h>
#include <stdint.h>

typedef struct {
    float x, y, pressure;
    int32_t fingers;
    uint64_t revision;
} TLFrame;

const char *TLStart(void);
void TLStop(void);
TLFrame TLRead(void);
#endif
