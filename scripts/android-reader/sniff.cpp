// Offline harness. extracted.inc is created from SHA-256 pinned AOSP inputs.
// No Binder, decoder, Android framework, player or actual media service.
#include <algorithm>
#include <arpa/inet.h>
#include <cassert>
#include <cinttypes>
#include <cstdio>
#include <cstdlib>
#include <cstring>

#define CHECK(x) assert(x)
#define ALOGV(...)
#define ALOGE(...)
constexpr int ERROR_OUT_OF_RANGE = -1;
constexpr uint32_t FOURCC(const char* s) {
    return (uint32_t(s[0]) << 24) | (s[1] << 16) | (s[2] << 8) | s[3];
}
static uint32_t U32_AT(const uint8_t* p) {
    return (uint32_t(p[0]) << 24) | (p[1] << 16) | (p[2] << 8) | p[3];
}
static uint64_t ntoh64(uint64_t n) { return be64toh(n); }
static void MakeFourCCString(uint32_t, char*) {}

// Model the short-read loop in CallbackDataSource. The Kotlin side supplies
// count (big-endian int32) and exactly that many bytes on each successful read.
class Callback {
public:
    ssize_t readAt(off64_t pos, void* data, size_t size) {
        size_t got = 0;
        while (got < size) {
            printf("%lld %zu\n", static_cast<long long>(pos + got), size - got);
            fflush(stdout);
            uint32_t result;
            if (fread(&result, 4, 1, stdin) != 1) abort();
            int32_t n = ntohl(result);
            if (n <= 0) return got ? ssize_t(got) : n;
            if (size_t(n) > size - got || fread(static_cast<uint8_t*>(data) + got, 1, n, stdin) != size_t(n)) abort();
            got += n;
        }
        return got;
    }
};

class TinyCacheSource {
    Callback backend;
    Callback* mSource = &backend;
    enum { kCacheSize = 2048 };
    uint8_t mCache[kCacheSize];
    off64_t mCachedOffset = 0;
    size_t mCachedSize = 0;
public:
    ssize_t readAt(off64_t offset, void* data, size_t size);
};
using DataSourceHelper = TinyCacheSource;
bool GetMPEGAudioFrameSize(uint32_t, size_t*, int* = nullptr, int* = nullptr, int* = nullptr, int* = nullptr);
#include "extracted.inc"

int main(int argc, char** argv) {
    if (argc != 2) return 1;
    DataSourceHelper reader;
    if (strcmp(argv[1], "Control") != 0) {
        uint8_t header[5];
        off64_t pos = 0, postId3 = 0;
        uint32_t found;
        if (reader.readAt(0, header, 5) != 5 || Resync(&reader, 0, &pos, &postId3, &found)) return 2;
    }
    puts("identify");
    float confidence = 0;
    const bool mp4 = BetterSniffMPEG4(&reader, &confidence) || LegacySniffMPEG4(&reader, &confidence);
    uint8_t first[8];
    const bool readable = reader.readAt(0, first, sizeof(first)) == sizeof(first);
    // Check WebM header availability only. This does not run libwebm.
    const bool ebml = readable && U32_AT(first) == 0x1a45dfa3;
    printf("result %d %d %d\n", readable, mp4, ebml);
}
