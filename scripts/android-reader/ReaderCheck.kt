// Offline JVM test. The reader and the duration predicate come from the
// read-only checkout. No Android framework, MediaExtractor or device here.
package org.feoearth.coda

import java.io.File
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URI

fun main(args: Array<String>) {
    if (args[0] == "duration") {
        generateSequence(::readLine).forEach { line ->
            val (expected, actual, predicted) = line.split(' ')
            check(PlaybackDuration.matches(expected.toLong(), actual.toLong()) == predicted.toBooleanStrict())
        }
        return
    }
    val bytes = File(args[0]).readBytes()
    val endpoint = URI("http://127.0.0.1:${args[1].toInt()}/audio").toURL()
    val expected = args[2].toLong()
    val declared = args[3].toLong()
    val probed = args[4].toLong()
    check(PlaybackDuration.matches(expected, declared))
    check(PlaybackDuration.matches(expected, probed))
    check(!PlaybackDuration.matches(expected, probed + 10_000))

    fun read(start: Long, end: Long): ByteArray? {
        val http = endpoint.openConnection(Proxy.NO_PROXY) as HttpURLConnection
        http.connectTimeout = 2_000
        http.readTimeout = 2_000
        http.instanceFollowRedirects = false
        http.setRequestProperty("User-Agent", "Coda Android")
        http.setRequestProperty("Accept-Encoding", "identity")
        http.setRequestProperty("Range", "bytes=$start-$end")
        try {
            if (http.responseCode == 403) return null
            check(http.responseCode == 206)
            check(http.getHeaderField("Content-Range") == "bytes $start-$end/${bytes.size}")
            return http.inputStream.use { it.readBytes() }.also { check(it.size.toLong() == end - start + 1) }
        } finally {
            http.disconnect()
        }
    }

    val prefix = read(0, 4095)
    check((prefix == null) == (args[5] == "denied"))
    if (prefix == null) return
    val reader = BoundedAudioRangeReader(prefix, bytes.size.toLong(), System.nanoTime() + 6_000_000_000L, ::read)
    val block = ByteArray(256)
    fun verify(position: Int) {
        check(reader.readAt(position.toLong(), block, 0, block.size) == block.size)
        check(block.contentEquals(bytes.copyOfRange(position, position + block.size)))
    }
    verify(0)
    check(reader.rangeRequests == 0)
    verify(prefix.size)
    verify(prefix.size + block.size)
    check(reader.rangeRequests == 1)
    verify(bytes.size * 7 / 10)
    verify(bytes.size * 3 / 10)
    verify(bytes.size - block.size)
    check(reader.rangeRequests == 4 && reader.fetchedBytes <= 128 * 1024 && !reader.budgetExhausted)
    check(reader.readAt(bytes.size / 2L, block, 0, block.size) == -1 && reader.budgetExhausted)
}
